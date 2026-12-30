// Žádost týmu o změnu počtu osob: web → potvrzení e-mailem → pořadatel → e-mail týmu.
import { ApiError } from './errors.js';
import { tx, log, bump, one, text } from './actions.js';
import { enqueue, newToken, sha256 } from './lunch.js';
import { peopleMail, stamp } from '../../shared/orders.js';

const bad = (m, s = 422) => { throw new ApiError(s, m); };
const num = (v, n) => (Number.isInteger(v) && v >= 0 && v <= 200 ? v : bad(`${n}: zadej číslo 0–200.`));
const nums = (b) => ({ players: num(b?.players, 'Hráči'), coaches: num(b?.coaches, 'Trenéři'), parents: num(b?.parents, 'Rodiče') });
const same = (a, b) => ['players', 'coaches', 'parents'].every((k) => a[k] === b[k]);
const stay = (q, id) => one(q, 'SELECT s.players, s.coaches, s.parents, s.contact_email, t.name FROM stay s JOIN team t ON t.id = s.team_id WHERE s.team_id = $1', [id], 'Tento tým ubytování nemá.');
const DAYS3 = `created_at > now() - interval '3 days'`;

export const requestChange = (q, id, b, now, { tournament, link }) => tx(q, async () => {
  if (stamp(now) >= tournament.peopleChangesUntil) bad('O změnu počtu osob šlo žádat do 12. 3. 2027. Domluv se s pořadatelem.', 403);
  const s = await stay(q, id), v = nums(b);
  if (!s.contact_email) bad('U týmu zatím není kontaktní osoba. Domluv se s pořadatelem.', 409);
  if (same(v, s)) bad('Počty jsou stejné jako teď.');
  const [{ n }] = await q(`SELECT count(*)::int AS n FROM people_request WHERE team_id = $1 AND status IN ('new', 'replaced') AND confirmed_at IS NULL AND created_at > now() - interval '1 day'`, [id]);
  if (n >= 3) bad('Dnes už odešly tři žádosti bez potvrzení. Zkontrolujte e-mail kontaktní osoby (i spam), nebo to zkuste zítra.', 429);
  const token = newToken(32), old = { players: s.players, coaches: s.coaches, parents: s.parents };
  const [r] = await q('INSERT INTO people_request (team_id, players, coaches, parents, old, token_hash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::int AS id', [id, v.players, v.coaches, v.parents, JSON.stringify(old), await sha256(token)]);
  await enqueue(q, 'people', `people:${r.id}:confirm`, s.contact_email, null, peopleMail.confirm({ ...v, old }, s.name, tournament, link(token)));
  return { ok: true };
});
const byToken = async (q, token) => {
  const [r] = /^[a-z2-9]{32}$/.test(token || '') ? await q(`SELECT r.id::int AS id, r.team_id, r.players, r.coaches, r.parents, r.old, r.status, t.name, (${DAYS3.replace('created_at', 'r.created_at')}) AS fresh FROM people_request r JOIN team t ON t.id = r.team_id WHERE token_hash = $1`, [await sha256(token)]) : [];
  return r || bad('Odkaz neplatí. Pošlete žádost z webu znovu.', 404);
};
export async function requestView(q, token) { const { name, players, coaches, parents, old, status, fresh } = await byToken(q, token); return { name, players, coaches, parents, old, status: status === 'new' && !fresh ? 'expired' : status }; }
export const confirmRequest = (q, token, { tournament, adminUrl, notify }) => tx(q, async () => {
  const r = await byToken(q, token);
  if (r.status === 'new') {
    if (!r.fresh) bad('Platnost odkazu vypršela. Pošlete žádost z webu znovu.', 410);
    await q(`UPDATE people_request SET status = 'replaced' WHERE team_id = $1 AND status IN ('new', 'confirmed') AND id <> $2`, [r.team_id, r.id]); // platí jen poslední potvrzená
    await q(`UPDATE people_request SET status = 'confirmed', confirmed_at = now() WHERE id = $1`, [r.id]);
    await enqueue(q, 'people', `people:${r.id}:info`, notify, null, peopleMail.info(r, r.name, tournament, adminUrl));
    await log(q, `kontakt ${r.name}`, 'people.confirm', { team: r.team_id, ...r.old }, { team: r.team_id, players: r.players, coaches: r.coaches, parents: r.parents });
  } else if (r.status === 'replaced') bad('Tuhle žádost nahradila novější.', 409);
  return { ok: true };
});
export const adminRequests = (q) => q(`SELECT id::int AS id, team_id, players, coaches, parents, old, confirmed_at FROM people_request WHERE status = 'confirmed' ORDER BY confirmed_at`);
/** Schválení (správce může čísla ještě upravit) nebo zamítnutí s důvodem. Tým dostane e-mail vždy. */
export const decide = (q, id, b, actor, { tournament }) => tx(q, async () => {
  const r = await one(q, `SELECT id::int AS id, team_id, players, coaches, parents, old FROM people_request WHERE id = $1 AND status = 'confirmed'`, [id], 'Žádost už je vyřízená.'), s = await stay(q, r.team_id);
  const cur = { players: s.players, coaches: s.coaches, parents: s.parents };
  if (b?.approve === true) {
    const v = nums(b);
    await q('UPDATE stay SET players = $2, coaches = $3, parents = $4 WHERE team_id = $1', [r.team_id, v.players, v.coaches, v.parents]);
    await q(`UPDATE people_request SET status = 'approved', decided_at = now() WHERE id = $1`, [id]);
    if (s.contact_email) await enqueue(q, 'people', `people:${id}:done`, s.contact_email, null, peopleMail.approved(v, s.name, tournament));
    await log(q, actor, 'people.approve', { team: r.team_id, ...cur }, { team: r.team_id, ...v }); await bump(q);
  } else {
    const reason = text(b?.reason, 300, 'Důvod', true);
    await q(`UPDATE people_request SET status = 'rejected', reason = $2, decided_at = now() WHERE id = $1`, [id, reason]);
    if (s.contact_email) await enqueue(q, 'people', `people:${id}:done`, s.contact_email, null, peopleMail.rejected({ reason, old: cur }, s.name, tournament));
    await log(q, actor, 'people.reject', null, { team: r.team_id, reason });
  }
  return { ok: true };
});
