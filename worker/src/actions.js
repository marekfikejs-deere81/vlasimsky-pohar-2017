// Zápisy správce. Každá funkce běží v jedné transakci: q(sql, params) vrací pole řádků.
import { ApiError } from './errors.js';
import { rank } from '../../shared/ranking.js';
import { loadRaw } from '../../shared/db-model.js';
import { planShift } from '../../shared/shift.js';

const bad = (m, s = 422) => { throw new ApiError(s, m); };
const int = (v, min, max, m) => (Number.isInteger(v) && v >= min && v <= max ? v : bad(m));
export const text = (v, max, name, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) bad(`Vyplň pole ${name}.`);
  if (s.length > max) bad(`${name}: nejvýš ${max} znaků.`);
  return s;
};
export const url = (v, name) => { const s = text(v, 500, name); if (s && !/^https:\/\/[^\s"<>]+$/.test(s)) bad(`${name}: adresa musí začínat https://`); return s; };
const email = (v, name) => { const s = text(v, 200, name).toLowerCase(); if (s && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) bad(`${name}: neplatný e-mail.`); return s; };

/** Transakce se zámkem turnaje: dva zápisy najednou se seřadí za sebe. */
export async function tx(q, fn) {
  await q('BEGIN');
  try { await q('SELECT 1 FROM tournament WHERE id = 1 FOR UPDATE'); const r = await fn(); await q('COMMIT'); return r; } catch (e) { await q('ROLLBACK'); throw e; }
}
export const log = (q, actor, action, before, after) => q('INSERT INTO audit_log (actor, action, before, after) VALUES ($1,$2,$3,$4)', [actor, action, JSON.stringify(before ?? null), JSON.stringify(after ?? null)]);
export const bump = (q) => q('UPDATE tournament SET revision = revision + 1 WHERE id = 1');
export const one = async (q, sql, p, missing) => (await q(sql, p))[0] || bad(missing, 404);

// ---------- výsledky ----------
export const savePeriod = (q, matchId, no, body, actor) => tx(q, async () => {
  const home = int(body?.home, 0, 99, 'Góly zadej jako číslo 0–99.'), away = int(body?.away, 0, 99, 'Góly zadej jako číslo 0–99.');
  const so = body?.shootout ?? null;
  if (![null, 'home', 'away'].includes(so)) bad('Neplatný vítěz nájezdů.');
  if (so && home !== away) bad('Nájezdy se zapisují jen po remíze.');
  await one(q, 'SELECT id FROM block WHERE match_id = $1', [matchId], 'Zápas neexistuje.');
  const rows = await q('SELECT no, home_goals, away_goals, shootout, live FROM period WHERE match_id = $1', [matchId]);
  if (no === 2 && !rows.some((r) => r.no === 1)) bad('Nejdřív zapiš 1. poločas.', 409);
  const prev = rows.find((r) => r.no === no) || null;
  // Druhý telefon mezitím zapsal něco jiného: nepřepsat potichu.
  const known = body?.known === undefined ? undefined : body.known && [body.known.home, body.known.away, body.known.shootout ?? null].join();
  const current = prev && [prev.home_goals, prev.away_goals, prev.shootout].join();
  if (known !== undefined && (known || null) !== (current || null)) bad('Výsledek mezitím změnil někdo jiný. Zkontroluj ho a ulož znovu.', 409);
  if (no === 2 && rows.some((r) => r.no === 1 && r.live)) bad('Nejdřív ukonči 1. poločas.', 409);
  // Oprava skóre rozehraného poločasu ho neukončí, k tomu slouží finish.
  const live = Boolean(prev?.live && !body.finish);
  if (live && so) bad('Nájezdy zapiš až po ukončení poločasu.', 409);
  await q(`INSERT INTO period (match_id, no, home_goals, away_goals, shootout, live) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (match_id, no) DO UPDATE SET home_goals = $3, away_goals = $4, shootout = $5, live = $6`, [matchId, no, home, away, so, live]);
  await log(q, actor, prev ? 'period.change' : 'period.save', prev && { match: matchId, no, home: prev.home_goals, away: prev.away_goals, shootout: prev.shootout }, { match: matchId, no, home, away, shootout: so });
  await bump(q);
  return { ok: true };
});
export const deletePeriod = (q, matchId, no, actor) => tx(q, async () => {
  const rows = await q('SELECT no, home_goals, away_goals, shootout FROM period WHERE match_id = $1', [matchId]);
  const p = rows.find((r) => r.no === no) || bad('Poločas není zapsaný.', 404);
  if (no === 1 && rows.length === 2) bad('Nejdřív smaž 2. poločas.', 409);
  await q('DELETE FROM period WHERE match_id = $1 AND no = $2', [matchId, no]);
  await log(q, actor, 'period.delete', { match: matchId, no, home: p.home_goals, away: p.away_goals, shootout: p.shootout }, null);
  await bump(q);
  return { ok: true };
});

// ---------- pořadí a los ----------
const allTeams = async (q, order) => {
  const ids = (await q('SELECT id FROM team ORDER BY id')).map((r) => r.id);
  if (!Array.isArray(order) || order.length !== ids.length || new Set(order).size !== ids.length || !order.every((x) => ids.includes(x))) bad('Pořadí musí obsahovat každý tým právě jednou.');
  return order;
};
export const setManualOrder = (q, body, actor) => tx(q, async () => {
  const order = body?.order === null ? null : await allTeams(q, body?.order);
  const [t] = await q('SELECT manual_order FROM tournament WHERE id = 1');
  await q('UPDATE tournament SET manual_order = $1 WHERE id = 1', [order]);
  await log(q, actor, order ? 'order.manual' : 'order.auto', { order: t.manual_order }, { order }); await bump(q);
  return { ok: true };
});
/** Los jen mezi týmy, které jsou teď opravdu nerozhodně. order = jejich pořadí podle losu. */
export const setLots = (q, body, actor) => tx(q, async () => {
  const order = Array.isArray(body?.order) ? body.order : bad('Chybí pořadí losu.');
  const raw = await loadRaw(q), results = {};
  for (const p of raw.periods) (results[p.match_id] ||= []).push({ home: p.home_goals, away: p.away_goals, shootout: p.shootout, live: p.live });
  const matches = raw.blocks.filter((b) => b.match_id != null).map((b) => ({ home: b.home_team, away: b.away_team, periods: results[b.match_id] || [] }));
  const { rows } = rank(raw.teams.map((t) => t.id), matches, {});
  const mine = rows.filter((r) => order.includes(r.id));
  const same = rows.filter((r) => r.tie && r.rank === mine[0]?.rank);
  if (order.length < 2 || new Set(order).size !== order.length || mine.length !== order.length || same.length !== order.length || mine.some((r) => !r.tie || r.rank !== mine[0].rank)) bad('Los jde zapsat jen pro týmy, které jsou úplně nerozhodně.', 409);
  await q('DELETE FROM lot WHERE team_id = ANY($1)', [order]);
  const [{ n }] = await q('SELECT coalesce(max(position), 0)::int AS n FROM lot');
  for (const [i, id] of order.entries()) await q('INSERT INTO lot (team_id, position) VALUES ($1,$2)', [id, n + i + 1]);
  await log(q, actor, 'lot.set', null, { order }); await bump(q);
  return { ok: true };
});
export const clearLots = (q, actor) => tx(q, async () => {
  const before = await q('DELETE FROM lot RETURNING team_id, position');
  if (before.length) { await log(q, actor, 'lot.clear', { lots: before }, null); await bump(q); }
  return { ok: true };
});

// ---------- posuny programu ----------
const scheduleOf = async (q) => {
  const raw = await loadRaw(q);
  return {
    blocks: raw.blocks.map((b) => ({ id: b.id, day: b.day, from: b.start_min, to: b.end_min, title: b.title, match: b.match_id })),
    matches: raw.blocks.filter((b) => b.match_id != null).map((b) => ({ id: b.match_id, home: b.home_team, away: b.away_team })),
    lunches: raw.lunches.map((l) => ({ id: l.id, day: l.day, from: l.start_min, to: l.end_min, teams: l.teams })),
  };
};
const plan = (S, now, action) => { try { return planShift({ ...S, now, action }); } catch (e) { bad(e.message, 409); } };
const writeTimes = async (q, blocks, lunches) => {
  for (const b of blocks) await q('UPDATE block SET start_min = $2, end_min = $3 WHERE id = $1', [b.id, b.from, b.to]);
  for (const l of lunches) await q('UPDATE lunch_window SET start_min = $2, end_min = $3 WHERE id = $1', [l.id, l.from, l.to]);
};
export async function applySchedule(q, body, actor, now) {
  return tx(q, async () => {
    const S = await scheduleOf(q), a = body?.action || {}, P = plan(S, now, a);
    // Pojistka: mezi náhledem a potvrzením se program změnil.
    if (body.expect !== undefined && body.expect !== JSON.stringify(P.changed.map((id) => { const b = P.blocks.find((x) => x.id === id); return [id, b.from, b.to]; }))) bad('Program se mezitím změnil. Otevři náhled znovu.', 409);
    if (P.lunchIds.length && typeof body.moveLunches !== 'boolean') bad('Vyber, jestli posunout i obědy.');
    const lunchIds = body.moveLunches ? P.lunchIds : [];
    const pick = (list, ids) => list.filter((x) => ids.includes(x.id)).map(({ id, from, to }) => ({ id, from, to }));
    const before = { blocks: pick(S.blocks, P.changed), lunches: pick(S.lunches, lunchIds) };
    const after = { blocks: pick(P.blocks, P.changed), lunches: pick(P.lunchesMoved, lunchIds) };
    await writeTimes(q, after.blocks, after.lunches);
    const b = S.blocks.find((x) => x.id === a.blockId), min = `${P.delta > 0 ? '+' : '−'}${Math.abs(P.delta)} min`;
    const label = a.type === 'end' ? `${b.title} skončil ${P.delta > 0 ? 'později' : 'dřív'} (${min})${a.mode === 'extend' ? ', další část prodloužená' : ', zbytek dne posunutý'}` : `Posun od: ${b.title} (${min})`;
    await q('INSERT INTO schedule_change (actor, label, before, after, undo_day, undo_min) VALUES ($1,$2,$3,$4,$5,$6)', [actor, label, JSON.stringify(before), JSON.stringify(after), P.undoUntil.day, P.undoUntil.minute]);
    await log(q, actor, 'schedule.shift', before, { label, ...after }); await bump(q);
    return { ok: true, label };
  });
}
const LAST = `SELECT id, label, before, after, to_char(undo_day, 'YYYY-MM-DD') AS day, undo_min FROM schedule_change WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1`;
const canUndo = (c, now) => c && (now.day < c.day || (now.day === c.day && now.minute < c.undo_min));
export async function undoInfo(q, now) { const [c] = await q(LAST); return canUndo(c, now) ? { id: Number(c.id), label: c.label } : null; }
export const undoSchedule = (q, body, actor, now) => tx(q, async () => {
  const [c] = await q(LAST);
  if (!c || Number(c.id) !== body?.id) bad('Tuhle změnu už vrátit nejde, mezitím přibyla jiná.', 409);
  if (!canUndo(c, now)) bad('Vrátit zpět už nejde, další část programu skončila.', 409);
  await writeTimes(q, c.before.blocks, c.before.lunches);
  await q('UPDATE schedule_change SET undone_at = now() WHERE id = $1', [c.id]);
  await log(q, actor, 'schedule.undo', c.after, { label: c.label, ...c.before }); await bump(q);
  return { ok: true };
});

// ---------- týmy, ubytování, tipy ----------
export const updateTeam = (q, id, b, actor) => tx(q, async () => {
  const prev = await one(q, 'SELECT short, name, line1, line2 FROM team WHERE id = $1', [id], 'Tým neexistuje.');
  const v = { name: text(b?.name, 60, 'Název', true), short: text(b?.short, 14, 'Krátký název', true), line1: text(b?.line1, 24, 'První řádek', true), line2: text(b?.line2, 24, 'Druhý řádek') };
  await q('UPDATE team SET short = $2, name = $3, line1 = $4, line2 = $5 WHERE id = $1', [id, v.short, v.name, v.line1, v.line2]);
  await log(q, actor, 'team.update', { team: id, ...prev }, { team: id, ...v }); await bump(q);
  return { ok: true };
});
const STAY = ['name', 'address', 'map', 'web', 'players', 'coaches', 'parents', 'supervisor_name', 'supervisor_phone', 'supervisor_email', 'supervisor_public', 'contact_name', 'contact_phone', 'contact_email', 'contact_public'];
export const adminStays = (q) => q(`SELECT team_id, ${STAY.join(', ')} FROM stay ORDER BY team_id`);
export const updateStay = (q, id, b, actor) => tx(q, async () => {
  const prev = await one(q, `SELECT ${STAY.join(', ')} FROM stay WHERE team_id = $1`, [id], 'Tento tým ubytování nemá.');
  const n = (v, name) => (v === null || v === '' || v === undefined ? null : int(Number(v), 0, 200, `${name}: zadej číslo 0–200.`));
  const v = {
    name: text(b?.name, 120, 'Ubytování'), address: text(b?.address, 200, 'Adresa'), map: url(b?.map, 'Odkaz na mapu'), web: url(b?.web, 'Web'),
    players: n(b?.players, 'Hráči'), coaches: n(b?.coaches, 'Trenéři'), parents: n(b?.parents, 'Rodiče'),
    supervisor_name: text(b?.supervisor_name, 80, 'Supervizor'), supervisor_phone: text(b?.supervisor_phone, 30, 'Telefon'), supervisor_email: email(b?.supervisor_email, 'E-mail supervizora'),
    supervisor_public: b?.supervisor_public === true, contact_email: email(b?.contact_email, 'Kontaktní e-mail'),
    // Admin otevřený ve starší verzi nová pole neposílá: zůstanou, jak jsou.
    contact_name: b?.contact_name === undefined ? prev.contact_name : text(b.contact_name, 80, 'Kontaktní osoba'), contact_phone: b?.contact_phone === undefined ? prev.contact_phone : text(b.contact_phone, 30, 'Telefon'),
    contact_public: b?.contact_public === undefined ? prev.contact_public : b.contact_public === true,
  };
  for (const p of [v.supervisor_phone, v.contact_phone]) if (p && !/^[+\d][\d ]{8,}$/.test(p)) bad('Telefon: použij jen číslice, mezery a případně + na začátku.');
  await q(`UPDATE stay SET ${STAY.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE team_id = $1`, [id, ...STAY.map((k) => v[k])]);
  // Do historie jen názvy změněných osobních polí, ne jejich obsah.
  const PRIVATE = ['supervisor_name', 'supervisor_phone', 'supervisor_email', 'contact_name', 'contact_phone', 'contact_email'];
  const ch = STAY.filter((k) => (prev[k] ?? null) !== (v[k] ?? null)), pub = (o) => Object.fromEntries(ch.filter((k) => !PRIVATE.includes(k)).map((k) => [k, o[k]]));
  if (ch.length) { await log(q, actor, 'stay.update', { team: id, ...pub(prev) }, { team: id, ...pub(v), kontakty_zmeneny: ch.some((k) => PRIVATE.includes(k)) }); await bump(q); }
  return { ok: true };
});
export const setStaysSample = (q, b, actor) => tx(q, async () => {
  const v = b?.sample === true;
  await q('UPDATE tournament SET stays_sample = $1 WHERE id = 1', [v]); await log(q, actor, 'stay.sample', null, { sample: v }); await bump(q);
  return { ok: true };
});
export const saveTip = (q, id, b, actor) => tx(q, async () => {
  const v = [text(b?.title, 100, 'Název', true), text(b?.address, 200, 'Adresa'), url(b?.map, 'Odkaz na mapu'), url(b?.web, 'Web')];
  let prev = null;
  if (id) { prev = await one(q, 'SELECT title, address, map, web FROM tip WHERE id = $1', [id], 'Tip neexistuje.'); await q('UPDATE tip SET title = $2, address = $3, map = $4, web = $5 WHERE id = $1', [id, ...v]); }
  else await q('INSERT INTO tip (title, address, map, web, sort) VALUES ($1,$2,$3,$4,(SELECT coalesce(max(sort),0)+1 FROM tip))', v);
  await log(q, actor, id ? 'tip.update' : 'tip.add', prev, { title: v[0] }); await bump(q);
  return { ok: true };
});
export const deleteTip = (q, id, actor) => tx(q, async () => {
  const t = await one(q, 'DELETE FROM tip WHERE id = $1 RETURNING title, address, map, web', [id], 'Tip neexistuje.');
  await log(q, actor, 'tip.delete', t, null); await bump(q);
  return { ok: true };
});
export const moveTip = (q, id, dir, actor) => tx(q, async () => {
  const ids = (await q('SELECT id FROM tip ORDER BY sort, id')).map((r) => r.id), i = ids.indexOf(id), j = i + (dir < 0 ? -1 : 1);
  if (i < 0) bad('Tip neexistuje.', 404);
  if (j < 0 || j >= ids.length) return { ok: true };
  [ids[i], ids[j]] = [ids[j], ids[i]];
  for (const [k, x] of ids.entries()) await q('UPDATE tip SET sort = $2 WHERE id = $1', [x, k + 1]);
  await log(q, actor, 'tip.move', null, { id, dir }); await bump(q);
  return { ok: true };
});

// ---------- loga ----------
export function logoMime(bytes) {
  const h = (n) => String.fromCharCode(...bytes.slice(0, n));
  if (h(8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (h(4) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  const s = new TextDecoder().decode(bytes);
  if (/^\uFEFF?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) {
    if (/<script|<foreignObject|\son\w+\s*=|javascript:|<!ENTITY|(?:href|src)\s*=\s*["'](?!#|data:image\/)/i.test(s)) bad('SVG obsahuje skript nebo odkaz ven. Ulož logo znovu jako čisté SVG nebo PNG.');
    return 'image/svg+xml';
  }
  return bad('Logo musí být PNG, WebP nebo SVG.');
}
export const saveLogo = (q, id, variant, bytes, actor) => tx(q, async () => {
  if (!bytes.length || bytes.length > 1048576) bad('Logo může mít nejvýš 1 MB.', 413);
  const mime = logoMime(bytes);
  await one(q, 'SELECT id FROM team WHERE id = $1', [id], 'Tým neexistuje.');
  // Verze je čas nahrání, takže se adresa nikdy nezopakuje ani po návratu k původnímu logu.
  const version = Math.floor(Date.now() / 1000);
  await q(`INSERT INTO team_logo (team_id, variant, version, mime, bytes) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (team_id, variant) DO UPDATE SET version = $3, mime = $4, bytes = $5`, [id, variant, version, mime, bytes]);
  await log(q, actor, 'logo.set', null, { team: id, variant, mime, size: bytes.length }); await bump(q);
  return { ok: true };
});
export const resetLogo = (q, id, variant, actor) => tx(q, async () => {
  await one(q, 'DELETE FROM team_logo WHERE team_id = $1 AND variant = $2 RETURNING team_id', [id, variant], 'Tým má původní logo.');
  await log(q, actor, 'logo.reset', null, { team: id, variant }); await bump(q);
  return { ok: true };
});
export const auditLog = (q) => q(`SELECT id::int AS id, at, actor, action, before, after FROM audit_log ORDER BY id DESC LIMIT 500`);
