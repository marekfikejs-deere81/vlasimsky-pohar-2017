// Časomíra: jeden odkaz, jedno zařízení. Zařízení zapisuje jen aktuální zápas, uložené mění jen správce.
import { ApiError } from './errors.js';
import { tx, log, bump } from './actions.js';
import { newToken, sha256 } from './lunch.js';
import { applyOp, currentMatch, upcomingMatch } from '../../shared/scorer.js';

const bad = (m, s = 422, data) => { throw Object.assign(new ApiError(s, m), { data }); };
const ACTOR = 'časomíra', UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const isDevice = (d) => typeof d === 'string' && /^[a-z0-9]{32,64}$/.test(d);

async function matches(q) {
  const [B, P, D] = [await q(`SELECT match_id AS id, to_char(day, 'YYYY-MM-DD') AS day, start_min AS "from", end_min AS "to", home_team AS home, away_team AS away FROM block WHERE match_id IS NOT NULL ORDER BY day, start_min`),
    await q('SELECT match_id, home_goals, away_goals, shootout, live FROM period ORDER BY match_id, no'), await q('SELECT match_id FROM scorer_done')];
  return B.map((b) => ({ ...b, done: D.some((d) => d.match_id === b.id), periods: P.filter((p) => p.match_id === b.id).map((p) => ({ home: p.home_goals, away: p.away_goals, shootout: p.shootout, ...(p.live ? { live: true } : {}) })) }));
}
async function view(q, now) {
  const T = await q(`SELECT t.id, t.code, t.name, t.short, l.version FROM team t LEFT JOIN team_logo l ON l.team_id = t.id AND l.variant = 'web'`), L = await matches(q);
  const team = (id) => { const { version, ...t } = T.find((x) => x.id === id); return { ...t, upload: version ? `/api/logo/${id}/web?v=${version}` : null }; };
  const full = (m) => m && { ...m, home: team(m.home), away: team(m.away) };
  return { now, match: full(currentMatch(L, now)), next: full(upcomingMatch(L, now)) };
}
async function requireDevice(q, device) {
  const [r] = isDevice(device) ? await q('SELECT id FROM scorer_link WHERE device_hash = $1 AND revoked_at IS NULL', [await sha256(device)]) : [];
  if (!r) bad('Tohle zařízení už nemá přístup. Požádej pořadatele o nový odkaz.', 403);
  await q(`UPDATE scorer_link SET seen_at = now() WHERE id = $1 AND (seen_at IS NULL OR seen_at < now() - interval '30 seconds')`, [r.id]);
}

/** První zařízení, které odkaz spustí, si ho nechá. Stejné zařízení smí párování zopakovat (třeba po výpadku). */
export const pair = (q, b, now) => tx(q, async () => {
  const t = String(b?.token || '').trim().toLowerCase();
  if (!isDevice(b?.device)) bad('Zařízení se nepodařilo spárovat. Obnov stránku.');
  const [r] = /^[a-hjkmnp-z2-9]{12}$/.test(t) ? await q('SELECT id::int AS id, device_hash FROM scorer_link WHERE token_hash = $1 AND revoked_at IS NULL', [await sha256(t)]) : [];
  if (!r) bad('Odkaz pro časomíru neplatí. Požádej pořadatele o nový.', 404);
  const h = await sha256(b.device);
  if (r.device_hash && r.device_hash !== h) bad('Odkaz už používá jiné zařízení. Požádej pořadatele o nový.', 409);
  if (!r.device_hash) {
    const name = String(b.name || '').slice(0, 40);
    await q('UPDATE scorer_link SET device_hash = $2, device_name = $3, paired_at = now(), seen_at = now() WHERE id = $1', [r.id, h, name]);
    await log(q, ACTOR, 'scorer.pair', null, { title: name });
  }
  return view(q, now);
});
export async function state(q, device, now) { await requireDevice(q, device); return view(q, now); }

/** o.age = kolik sekund zápis čekal v zařízení bez internetu. Platí čas klepnutí, ne odeslání. */
export const op = (q, device, o, now) => tx(q, async () => {
  await requireDevice(q, device);
  if (!UUID.test(String(o?.id))) bad('Neplatný zápis.');
  if (!(await q('INSERT INTO scorer_op (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id', [o.id])).length) return view(q, now);
  const age = Number.isFinite(o.age) ? Math.min(Math.max(o.age, 0), 21600) / 60 : 0;
  const m = currentMatch(await matches(q), { day: now.day, minute: Math.max(0, now.minute - age) });
  if (!m || m.id !== o.match) bad('Zápas je uzavřený, nebo se podle rozpisu teď nehraje. Změnit ho může jen pořadatel v Adminu.', 409);
  let n; try { n = applyOp(m, o); } catch (e) { bad(e.message, 409); }
  const p = n.periods[o.no - 1], before = m.periods[o.no - 1] || null;
  await q(`INSERT INTO period (match_id, no, home_goals, away_goals, shootout, live) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (match_id, no) DO UPDATE SET home_goals = $3, away_goals = $4, shootout = $5, live = $6`, [m.id, o.no, p.home, p.away, p.shootout, Boolean(p.live)]);
  if (n.done) await q('INSERT INTO scorer_done (match_id) VALUES ($1) ON CONFLICT DO NOTHING', [m.id]);
  const row = (x) => x && { match: m.id, no: o.no, home: x.home, away: x.away, shootout: x.shootout };
  await log(q, ACTOR, o.type === 'goal' && o.delta < 0 ? 'period.live.undo' : `period.live.${o.type}`, row(before), row(p));
  await bump(q);
  return view(q, now);
});

// ---------- správce ----------
export async function adminInfo(q) {
  const [link] = await q('SELECT created_at, paired_at, device_name, seen_at FROM scorer_link WHERE revoked_at IS NULL');
  return { link: link || null, done: (await q('SELECT match_id FROM scorer_done')).map((r) => r.match_id) };
}
/** Nový odkaz okamžitě vypne předchozí i s jeho zařízením. Kód se ukáže jen jednou, v databázi je jen jeho otisk. */
export const newLink = (q, who) => tx(q, async () => {
  const token = newToken(12);
  await q('UPDATE scorer_link SET revoked_at = now() WHERE revoked_at IS NULL');
  await q('INSERT INTO scorer_link (token_hash) VALUES ($1)', [await sha256(token)]);
  await log(q, who, 'scorer.link', null, null);
  return { token };
});
export const revoke = (q, who) => tx(q, async () => {
  if (!(await q('UPDATE scorer_link SET revoked_at = now() WHERE revoked_at IS NULL RETURNING id')).length) bad('Žádný odkaz teď neplatí.', 404);
  await log(q, who, 'scorer.off', null, null); return { ok: true };
});
/** Omylem ukončený zápas: správce ho vrátí časomíře. Uložené poločasy zůstanou zamčené, dokud je v Adminu nesmaže. */
export const giveBack = (q, id, who, now) => tx(q, async () => {
  if (!(await q('DELETE FROM scorer_done WHERE match_id = $1 RETURNING match_id', [id])).length) bad('Zápas časomíra neukončila.', 404);
  const c = currentMatch(await matches(q), now);
  if (c?.id !== id) bad('Zápas už časomíře vrátit nejde: je kompletní, nebo už skončil jeho čas v rozpisu. Oprav ho tady v Adminu.', 409);
  await log(q, who, 'scorer.return', null, { title: `zápas č. ${id}` }); return { ok: true };
});
