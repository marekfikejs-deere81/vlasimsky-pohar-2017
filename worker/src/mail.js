// Fronta pošty. Zpráva vznikne ve stejné transakci jako zápis, odešle se potom. send() je Gmail, v testech náhrada.
import { MailError } from './gmail.js';
import { ApiError } from './errors.js';
export const FROM = { from: 'marek.fikejs@gmail.com', fromName: 'HC Rytíři Vlašim – Turnaj 4. tříd' };
const WAIT = [1, 2, 5, 10, 30, 60], MAX = 8;

/** Dokud není MAIL_MODE = live, jde všechno jen Markovi a v textu je, komu by to šlo. */
export const route = (env, m) => (env.MAIL_MODE === 'live' ? { to: m.to_addr, cc: m.cc_addr, subject: m.subject, body: m.body_text }
  : { to: env.OWNER_EMAIL, cc: null, subject: `[TEST] ${m.subject}`, body: `ZKOUŠKA. Ve skutečnosti by šlo na: ${m.to_addr}${m.cc_addr ? `, kopie ${m.cc_addr}` : ''}\n\n${m.body_text}` });

export async function processOutbox(q, env, send, attach) {
  await q(`UPDATE mail_outbox SET status = 'unknown', last_error = 'Odesílání se přerušilo. Zkontroluj Odeslané v Gmailu.' WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes'`);
  const rows = await q(`UPDATE mail_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = now() WHERE id IN (SELECT id FROM mail_outbox WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING id, kind, to_addr, cc_addr, subject, body_text, attempts`);
  let stop = false;
  for (const m of rows.sort((a, b) => Number(a.id) - Number(b.id))) {
    if (stop) { await q(`UPDATE mail_outbox SET status = 'pending', attempts = attempts - 1 WHERE id = $1`, [m.id]); continue; }
    let msg;
    try { msg = { ...FROM, ...route(env, m) }; if (m.kind === 'summary') msg.attachments = await attach(); }
    catch (e) { await q(`UPDATE mail_outbox SET status = 'failed', last_error = $2 WHERE id = $1`, [m.id, `Příprava zprávy: ${e.message}`.slice(0, 300)]); continue; }
    try {
      const id = await send(msg);
      await q(`UPDATE mail_outbox SET status = 'sent', sent_at = now(), gmail_message_id = $2, last_error = NULL WHERE id = $1`, [m.id, id]);
    } catch (e) {
      const kind = e instanceof MailError ? e.kind : 'unknown', err = String(e.message).slice(0, 300);
      if ((kind === 'retry' || kind === 'auth') && m.attempts < MAX) await q(`UPDATE mail_outbox SET status = 'pending', last_error = $2, next_attempt_at = now() + make_interval(mins => $3) WHERE id = $1`, [m.id, err, WAIT[Math.min(m.attempts - 1, WAIT.length - 1)]]);
      else await q(`UPDATE mail_outbox SET status = $2, last_error = $3 WHERE id = $1`, [m.id, kind === 'unknown' ? 'unknown' : 'failed', err]);
      stop = kind === 'auth';
    }
  }
  return rows.length;
}
export async function mailStatus(q, env) {
  const [acc] = await q(`SELECT account_email, updated_at FROM oauth_account WHERE provider = 'google'`);
  // Text zprávy vidí správce jen v testu, protože potvrzovací odkaz patří kontaktní osobě.
  const rows = await q(`SELECT id::int AS id, kind, to_addr, cc_addr, subject, status, last_error, created_at, sent_at${env.ENVIRONMENT === 'test' ? ', body_text' : ''} FROM mail_outbox ORDER BY id DESC LIMIT 60`);
  return { gmail: acc || null, ready: Boolean(env.GOOGLE_CLIENT_ID && env.TOKEN_ENCRYPTION_KEY), live: env.MAIL_MODE === 'live', rows };
}
export async function retryMail(q, id) {
  const r = await q(`UPDATE mail_outbox SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = $1 AND status IN ('failed', 'unknown', 'pending') AND to_addr <> 'smazáno' RETURNING id`, [id]);
  if (!r.length) throw new ApiError(409, 'Tuhle zprávu poslat znovu nejde.');
  return { ok: true };
}
