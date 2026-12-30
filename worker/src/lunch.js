// Objednávky obědů: týmový odkaz, jedno odeslání, změny jen správce.
import { ApiError } from './errors.js';
import { tx, log, bump, one, text } from './actions.js';
import { loadRaw, modelFromDb } from '../../shared/db-model.js';
import { lunchWarnings } from '../../shared/shift.js';
import { FIELDS, validateOrder, orderState, orderMail, summaryMail, stamp, deadlineText, dateText, EMAIL_RE } from '../../shared/orders.js';
import { toMinutes } from '../../shared/schedule.js';

const bad = (m, s = 422, data) => { throw Object.assign(new ApiError(s, m), { data }); };
const COLS = [...FIELDS.map(([k]) => k), 'email', 'version'].join(', ');
const publicOrder = (o) => o && Object.fromEntries([...FIELDS.map(([k]) => k), 'email', 'version'].map((k) => [k, o[k]]));

export async function sha256(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
/** Náhodný kód bez zaměnitelných znaků (0/o, 1/l/i), bez zkreslení. */
export function newToken(len) {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789', out = [];
  while (out.length < len) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < len) out.push(A[b % 31]);
  return out.join('');
}
export const model = async (q, statics) => modelFromDb(await loadRaw(q), statics);
export const enqueue = (q, kind, key, to, cc, mail) => q('INSERT INTO mail_outbox (kind, dedupe_key, to_addr, cc_addr, subject, body_text) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING', [kind, key, to, cc || null, mail.subject, mail.body]);
const summaryTo = async (q) => (await q('SELECT summary_to FROM lunch_setting WHERE id = 1'))[0].summary_to;

/** Tým podle kódu z odkazu. */
async function teamByToken(q, token) {
  const t = String(token || '').trim().toLowerCase();
  const [r] = /^[a-hjkmnp-z2-9]{8}$/.test(t) ? await q('SELECT team_id FROM order_link WHERE token_hash = $1 AND revoked_at IS NULL', [await sha256(t)]) : [];
  return r?.team_id ?? bad('Odkaz pro objednávku neplatí. Požádej pořadatele o nový.', 404);
}
const mine = (M, id) => M.lunches.filter((l) => l.teams.includes(id));

export async function orderView(q, token, now, statics) {
  const id = await teamByToken(q, token), M = await model(q, statics), t = M.teams.find((x) => x.id === id);
  const [o] = await q(`SELECT ${COLS} FROM lunch_order WHERE team_id = $1`, [id]);
  return { team: { name: t.name, logo: t.logo.web, logoUpload: t.logoUpload.web || null }, state: orderState(M.tournament.lunch, stamp(now)), days: M.tournament.days, lunch: M.tournament.lunch, lunches: mine(M, id), order: publicOrder(o) || null };
}
export const submitOrder = (q, token, body, now, statics) => tx(q, async () => {
  const id = await teamByToken(q, token), M = await model(q, statics), L = M.tournament.lunch, st = orderState(L, stamp(now));
  const rid = /^[\w-]{8,80}$/.test(body?.requestId || '') ? body.requestId : bad('Chybí identifikátor požadavku. Obnov stránku.', 400);
  const [cur] = await q(`SELECT ${COLS}, request_id FROM lunch_order WHERE team_id = $1`, [id]);
  if (cur) { if (cur.request_id === rid) return { order: publicOrder(cur) }; bad('Objednávka tohoto týmu už je odeslaná. Změnu domluv s pořadatelem.', 409); }
  if (st === 'before') bad(`Objednávky spustíme ${dateText(L.opensAt.slice(0, 10))}.`, 403);
  if (st === 'closed') bad(`Objednávky jsou uzavřené (uzávěrka ${deadlineText(L.closesAt)}). Domluv se s pořadatelem.`, 403);
  const { value: v, errors } = validateOrder(body);
  if (Object.keys(errors).length) bad('Zkontroluj označená pole.', 422, { fields: errors });
  const [o] = await q(`INSERT INTO lunch_order (team_id, sat_players, sat_staff, sun_players, sun_staff, email, request_id, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'tým') RETURNING ${COLS}`, [id, v.sat_players, v.sat_staff, v.sun_players, v.sun_staff, v.email, rid]);
  const name = M.teams.find((t) => t.id === id).name;
  await enqueue(q, 'order', `order:${id}:1`, v.email, await summaryTo(q), orderMail({ order: o, teamName: name, tournament: M.tournament, lunches: mine(M, id), url: statics.url }));
  await log(q, `tým ${name}`, 'lunch.order', null, { team: id, ...Object.fromEntries(FIELDS.map(([k]) => [k, o[k]])) }); await bump(q);
  return { order: publicOrder(o) };
});

// ---------- správce ----------
export const adminOrders = async (q) => ({
  settings: (await q('SELECT price, menu_sat, menu_sun, opens_at, closes_at, summary_to FROM lunch_setting WHERE id = 1'))[0],
  orders: await q(`SELECT t.id AS team_id, t.name, o.sat_players, o.sat_staff, o.sun_players, o.sun_staff, o.email, o.version, o.updated_at, o.updated_by,
    (SELECT max(created_at) FROM order_link l WHERE l.team_id = t.id AND l.revoked_at IS NULL) AS link_at FROM team t LEFT JOIN lunch_order o ON o.team_id = t.id ORDER BY t.id`),
});
/** Správce může objednávku zadat nebo změnit kdykoliv, i před otevřením a po uzávěrce. */
export const adminSaveOrder = (q, id, body, actor, statics) => tx(q, async () => {
  const M = await model(q, statics), t = M.teams.find((x) => x.id === id) || bad('Tým neexistuje.', 404);
  const { value: v, errors } = validateOrder(body, { emailOptional: true });
  if (Object.keys(errors).length) bad(Object.values(errors)[0]);
  const [cur] = await q(`SELECT ${COLS} FROM lunch_order WHERE team_id = $1`, [id]);
  if ((body?.version ?? null) !== (cur?.version ?? null)) bad('Objednávku mezitím někdo změnil. Zkontroluj ji a ulož znovu.', 409);
  const [o] = await q(`INSERT INTO lunch_order (team_id, sat_players, sat_staff, sun_players, sun_staff, email, version, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (team_id) DO UPDATE SET sat_players = $2, sat_staff = $3, sun_players = $4, sun_staff = $5, email = $6, version = $7, updated_by = $8, updated_at = now() RETURNING ${COLS}`,
  [id, v.sat_players, v.sat_staff, v.sun_players, v.sun_staff, v.email, (cur?.version || 0) + 1, actor]);
  const nums = (x) => x && Object.fromEntries(FIELDS.map(([k]) => [k, x[k]])), me = await summaryTo(q);
  // Nově zadaný e-mail nesmí tiše odříznout původního objednatele: o změně se dozví oba.
  const to = [...new Set([cur?.email, v.email].filter(Boolean))];
  const mailIt = body?.notify !== false && (!cur || JSON.stringify(nums(cur)) !== JSON.stringify(nums(o)));
  if (mailIt) await enqueue(q, 'order', `order:${id}:${o.version}`, to.join(', ') || me, to.length ? me : null, orderMail({ order: o, before: cur, teamName: t.name, tournament: M.tournament, lunches: mine(M, id), url: statics.url }));
  await log(q, actor, 'lunch.order', cur ? { team: id, ...nums(cur) } : null, { team: id, ...nums(o) }); await bump(q);
  return { ok: true };
});
export const deleteOrder = (q, id, actor) => tx(q, async () => {
  const o = await one(q, 'DELETE FROM lunch_order WHERE team_id = $1 RETURNING sat_players, sat_staff, sun_players, sun_staff', [id], 'Tým nemá objednávku.');
  // Klíč pošty by se po nové objednávce opakoval a potvrzení by neodešlo.
  await q(`UPDATE mail_outbox SET dedupe_key = dedupe_key || ':zrušeno' || id WHERE dedupe_key LIKE $1`, [`order:${id}:%`]);
  await log(q, actor, 'lunch.delete', { team: id, ...o }, null); await bump(q);
  return { ok: true };
});
export const lunchSettings = (q, b, actor) => tx(q, async () => {
  const re = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/, price = Number(b?.price);
  if (!Number.isInteger(price) || price < 1 || price > 2000) bad('Cena musí být celé číslo 1–2000 Kč.');
  if (!re.test(b?.opens_at || '') || !re.test(b?.closes_at || '')) bad('Vyplň začátek i uzávěrku objednávek.');
  if (b.opens_at >= b.closes_at) bad('Uzávěrka musí být po spuštění objednávek.');
  const to = String(b?.summary_to || '').trim(); if (!EMAIL_RE.test(to)) bad('Příjemce souhrnů: neplatný e-mail.');
  const v = { price, menu_sat: text(b?.menu_sat, 300, 'Menu sobota'), menu_sun: text(b?.menu_sun, 300, 'Menu neděle'), opens_at: b.opens_at, closes_at: b.closes_at };
  const [prev] = await q('SELECT price, menu_sat, menu_sun, opens_at, closes_at FROM lunch_setting WHERE id = 1');
  await q('UPDATE lunch_setting SET price = $1, menu_sat = $2, menu_sun = $3, opens_at = $4, closes_at = $5, summary_to = $6 WHERE id = 1', [...Object.values(v), to]);
  await log(q, actor, 'lunch.settings', prev, v); await bump(q);
  return { ok: true };
});
/** Ruční úprava obědového okna. Souběh se zápasem týmu neprojde. */
export const lunchWindow = (q, id, b, actor, statics) => tx(q, async () => {
  let from, to; try { from = toMinutes(b?.from); to = toMinutes(b?.to); } catch { bad('Vyplň začátek a konec oběda.'); }
  if (to - from < 10 || to - from > 120) bad('Oběd musí trvat 10 až 120 minut.');
  const M = await model(q, statics), l = M.lunches.find((x) => x.id === id) || bad('Obědové okno neexistuje.', 404);
  const clash = lunchWarnings(M.blocks, M.matches, [{ ...l, from, to }]).find((w) => w.kind === 'clash');
  if (clash) bad(`${M.teams.find((t) => t.id === clash.team).short}: ${clash.text}.`);
  await q('UPDATE lunch_window SET start_min = $2, end_min = $3 WHERE id = $1', [id, from, to]);
  await log(q, actor, 'lunch.window', { id, from: l.from, to: l.to }, { id, from, to }); await bump(q);
  return { ok: true };
});
/** Nové odkazy. Staré přestanou platit. Kód se vrací jen teď, v databázi je pouze jeho otisk. */
export const makeLinks = (q, b, actor) => tx(q, async () => {
  const ids = (await q('SELECT id FROM team ORDER BY id')).map((r) => r.id).filter((id) => !b?.team || id === b.team), links = [];
  if (!ids.length) bad('Tým neexistuje.', 404);
  for (const id of ids) {
    const token = newToken(8);
    await q('UPDATE order_link SET revoked_at = now() WHERE team_id = $1 AND revoked_at IS NULL', [id]);
    await q('INSERT INTO order_link (team_id, token_hash) VALUES ($1,$2)', [id, await sha256(token)]);
    links.push({ team: id, token });
  }
  await log(q, actor, 'lunch.links', null, { order: ids });
  return { links };
});

// ---------- souhrny ----------
export async function summaryData(q, statics) {
  const M = await model(q, statics), orders = await q(`SELECT team_id, ${COLS} FROM lunch_order`);
  return { M, tournament: M.tournament, lunches: M.lunches, rows: M.teams.map((t) => ({ id: t.id, name: t.name, order: orders.find((o) => o.team_id === t.id) || null })) };
}
/** Průběžný souhrn 3 dny před koncem objednávek a konečný v den uzavření, oba v 8:00 pražského času. */
export function summaryTimes(closesAt) {
  const d = closesAt.slice(0, 10), pre = new Date(Date.parse(`${d}T00:00:00Z`) - 3 * 864e5).toISOString().slice(0, 10);
  const final = closesAt.slice(11) <= '08:00' ? d : new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  return [{ stage: 'pre', at: `${pre}T08:00` }, { stage: 'final', at: `${final}T08:00` }];
}
export async function queueDueSummary(q, now, statics) {
  const [s] = await q('SELECT closes_at, summary_to FROM lunch_setting WHERE id = 1'), due = summaryTimes(s.closes_at).filter((x) => stamp(now) >= x.at).at(-1);
  if (!due || now.day > statics.tournament.days[1]) return false; // po výpadku jen poslední splatný, po turnaji už nic
  const key = `summary:${due.stage}:${due.at}`;
  if ((await q('SELECT 1 FROM mail_outbox WHERE dedupe_key = $1', [key])).length) return false;
  await enqueue(q, 'summary', key, s.summary_to, null, summaryMail({ ...(await summaryData(q, statics)), stage: due.stage }));
  return true;
}
export async function queueSummaryNow(q, statics, actor) {
  await enqueue(q, 'summary', `summary:now:${Date.now()}`, await summaryTo(q), null, summaryMail({ ...(await summaryData(q, statics)), stage: 'now' }));
  await log(q, actor, 'lunch.summary', null, null);
  return { ok: true };
}
