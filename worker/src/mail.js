// Fronta pošty (potvrzení objednávek). Odesílač (`send`) se předává zvenku – ve Workeru Gmail, v testech náhrada.
import { MailError } from './gmail.js';
import { withTx } from './orders.js';

export const SENDER = 'marek.fikejs@gmail.com';
export const SENDER_NAME = 'HC Rytíři Vlašim – Vlašimský pohár';
const BACKOFF_MIN = [1, 2, 5, 10, 30, 60];
const MAX_ATTEMPTS = 8;

/** V testovacím prostředí přesměruje zprávy na testovací příjemce. */
export function applyMailMode(env, row) {
  if ((env.MAIL_MODE || 'test') === 'live') return { to: row.to_addr, cc: row.cc_addr, subject: row.subject, body: row.body_text };
  const test = (env.MAIL_TEST_RECIPIENTS || SENDER).trim();
  return {
    to: test, cc: null, subject: `[TEST] ${row.subject}`,
    body: `TESTOVACÍ PROSTŘEDÍ – ve skutečnosti by šlo na: ${row.to_addr}${row.cc_addr ? `, kopie ${row.cc_addr}` : ''}\n\n${row.body_text}`,
  };
}

export async function processOutbox(q, env, send, { limit = 10, now = new Date() } = {}) {
  const nowIso = now.toISOString();
  await q(`UPDATE mail_outbox SET status = 'unknown', last_error = 'Odesílání přerušeno – zkontroluj ve Gmailu (Odeslané).'
           WHERE status = 'sending' AND next_attempt_at < $1::timestamptz - interval '10 minutes'`, [nowIso]);
  const batch = await withTx(q, async () => {
    const rows = await q(`SELECT id, kind, dedupe_key, to_addr, cc_addr, subject, body_text, attempts FROM mail_outbox
                          WHERE status = 'pending' AND next_attempt_at <= $1 ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED`, [nowIso, limit]);
    if (rows.length) await q(`UPDATE mail_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = $2 WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id), nowIso]);
    return rows;
  });
  const results = [];
  for (const row of batch) {
    try {
      const id = await send({ from: SENDER, fromName: SENDER_NAME, ...applyMailMode(env, row) });
      await q(`UPDATE mail_outbox SET status = 'sent', gmail_message_id = $2, sent_at = $3, last_error = NULL WHERE id = $1`, [row.id, id, nowIso]);
      results.push({ id: row.id, status: 'sent' });
    } catch (e) {
      const kind = e instanceof MailError ? e.kind : 'unknown';
      const attempts = row.attempts + 1;
      if ((kind === 'retry' || kind === 'auth') && attempts < MAX_ATTEMPTS) {
        const wait = BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)];
        await q(`UPDATE mail_outbox SET status = 'pending', last_error = $2, next_attempt_at = $3::timestamptz + make_interval(mins => $4) WHERE id = $1`,
          [row.id, String(e.message).slice(0, 500), nowIso, wait]);
        results.push({ id: row.id, status: 'pending' });
      } else {
        const status = kind === 'unknown' ? 'unknown' : 'failed';
        await q(`UPDATE mail_outbox SET status = $2, last_error = $3 WHERE id = $1`, [row.id, status, String(e.message).slice(0, 500)]);
        results.push({ id: row.id, status });
      }
      if (kind === 'auth') break;
    }
  }
  return results;
}

export async function queueTest(q, to) {
  await q(`INSERT INTO mail_outbox (kind, dedupe_key, to_addr, subject, body_text) VALUES ('test', $1, $2, $3, $4)`,
    [`test:${Date.now()}`, to, '[ZKOUŠKA] Vlašimský pohár – zkušební e-mail', 'Tento e-mail ověřuje, že odesílání z webu turnaje funguje.\n\nHC Rytíři Vlašim']);
}

export async function mailStatus(q) {
  const [acc] = await q(`SELECT account_email, updated_at FROM oauth_account WHERE provider = 'google'`);
  const rows = await q(`SELECT id, kind, to_addr, cc_addr, subject, status, attempts, last_error, created_at, sent_at FROM mail_outbox ORDER BY id DESC LIMIT 60`);
  return { gmail: acc ? { email: acc.account_email, updatedAt: acc.updated_at } : null, messages: rows };
}

export async function adminMailAction(q, id, action, actor) {
  const [m] = await q(`SELECT id, status FROM mail_outbox WHERE id = $1`, [id]);
  if (!m) return { ok: false };
  if (action === 'retry' && ['failed', 'unknown'].includes(m.status)) {
    await q(`UPDATE mail_outbox SET status = 'pending', next_attempt_at = now(), last_error = NULL WHERE id = $1`, [id]);
  } else if (action === 'mark-sent' && m.status === 'unknown') {
    await q(`UPDATE mail_outbox SET status = 'sent', sent_at = now(), last_error = 'Potvrzeno ručně ve Gmailu' WHERE id = $1`, [id]);
  } else return { ok: false };
  await q(`INSERT INTO audit_log (actor, action, after) VALUES ($1, $2, $3)`, [actor, `mail.${action}`, JSON.stringify({ id })]);
  return { ok: true };
}
