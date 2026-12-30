// Sponzoři, stadionová obrazovka, přenosy, PDF propozic a návštěvnost.
import { ApiError } from './errors.js';
import { tx, log, bump, one, text, url, logoMime } from './actions.js';

const bad = (m, s = 422) => { throw new ApiError(s, m); };
export const MAX_SPONSOR = 3145728, MAX_PDF = 8388608;
const stampV = () => Math.floor(Date.now() / 1000);
const image = (b) => { if (!b.length || b.length > MAX_SPONSOR) bad('Logo může mít nejvýš 3 MB.', 413); return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : logoMime(b); };

export const addSponsor = (q, bytes, name, actor) => tx(q, async () => {
  const n = text(name, 120, 'Název', true), mime = image(bytes);
  const [r] = await q('INSERT INTO sponsor (name, sort, version, mime, bytes) VALUES ($1, (SELECT coalesce(max(sort), 0) + 1 FROM sponsor), $2, $3, $4) RETURNING id', [n, stampV(), mime, bytes]);
  await log(q, actor, 'sponsor.add', null, { title: n }); await bump(q);
  return { id: r.id };
});
export const updateSponsor = (q, id, b, actor) => tx(q, async () => {
  const prev = await one(q, 'SELECT name, url FROM sponsor WHERE id = $1', [id], 'Sponzor neexistuje.'), n = text(b?.name, 120, 'Název', true);
  await q('UPDATE sponsor SET name = $2, url = $3 WHERE id = $1', [id, n, url(b?.url, 'Web')]);
  await log(q, actor, 'sponsor.update', { title: prev.name }, { title: n }); await bump(q);
  return { ok: true };
});
export const sponsorLogo = (q, id, led, bytes, actor) => tx(q, async () => {
  const mime = image(bytes), r = await one(q, `UPDATE sponsor SET version = greatest(version + 1, $2), ${led ? 'led_mime = $3, led_bytes = $4' : 'mime = $3, bytes = $4'} WHERE id = $1 RETURNING name`, [id, stampV(), mime, bytes], 'Sponzor neexistuje.');
  await log(q, actor, 'sponsor.logo', null, { title: `${r.name}${led ? ' (stadion)' : ''}` }); await bump(q);
  return { ok: true };
});
export const deleteSponsor = (q, id, actor) => tx(q, async () => {
  const r = await one(q, 'DELETE FROM sponsor WHERE id = $1 RETURNING name', [id], 'Sponzor neexistuje.');
  await log(q, actor, 'sponsor.delete', { title: r.name }, null); await bump(q);
  return { ok: true };
});
export const moveSponsor = (q, id, dir, actor) => tx(q, async () => {
  const ids = (await q('SELECT id FROM sponsor ORDER BY sort, id')).map((r) => r.id), i = ids.indexOf(id), j = i + (dir < 0 ? -1 : 1);
  if (i < 0) bad('Sponzor neexistuje.', 404);
  if (j < 0 || j >= ids.length) return { ok: true };
  [ids[i], ids[j]] = [ids[j], ids[i]];
  for (const [k, x] of ids.entries()) await q('UPDATE sponsor SET sort = $2 WHERE id = $1', [x, k + 1]);
  await log(q, actor, 'sponsor.move', null, null); await bump(q);
  return { ok: true };
});

/** Délky snímků v sekundách. 0 = snímek vynechat. */
export const stadiumSettings = (q, b, actor) => tx(q, async () => {
  const s = (g, k, n) => { const v = Number(b?.[`${g}_${k}`]); return Number.isInteger(v) && v >= 0 && v <= 300 ? v : bad(`${n}: zadej 0 až 300 sekund.`); };
  const v = { before: { qr: s('before', 'qr', 'QR kód'), sponsors: s('before', 'sponsors', 'Sponzor') }, ice: { qr: s('ice', 'qr', 'QR kód'), cross: s('ice', 'cross', 'Křížová tabulka'), table: s('ice', 'table', 'Pořadí'), sponsors: s('ice', 'sponsors', 'Sponzor') } };
  await q('UPDATE tournament SET stadium = $1 WHERE id = 1', [JSON.stringify(v)]); await log(q, actor, 'stadium.settings', null, v); await bump(q);
  return { ok: true };
});
export const setStreams = (q, b, actor) => tx(q, async () => {
  const v = { vychozi: url(b?.vychozi, 'Společný odkaz') || 'https://www.czechicehockey.tv', zapasy: {}, zaznamy: {} };
  for (let i = 1; i <= 15; i++) for (const k of ['zapasy', 'zaznamy']) { const u = url(b?.[`${k}_${i}`], `Zápas č. ${i}`); if (u) v[k][i] = u; }
  await q('UPDATE tournament SET streams = $1 WHERE id = 1', [JSON.stringify(v)]); await log(q, actor, 'streams', null, null); await bump(q);
  return { ok: true };
});
export const savePropozice = (q, bytes, actor) => tx(q, async () => {
  if (bytes.length > MAX_PDF) bad('PDF může mít nejvýš 8 MB.', 413);
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') bad('Soubor není PDF.');
  await q(`INSERT INTO document (id, version, bytes) VALUES ('propozice', $1, $2) ON CONFLICT (id) DO UPDATE SET version = $1, bytes = $2`, [stampV(), bytes]);
  await log(q, actor, 'propozice.set', null, null); await bump(q);
  return { ok: true };
});
export const resetPropozice = (q, actor) => tx(q, async () => {
  await one(q, `DELETE FROM document WHERE id = 'propozice' RETURNING id`, [], 'Platí výchozí propozice.');
  await log(q, actor, 'propozice.reset', null, null); await bump(q);
  return { ok: true };
});
export const visits = (q) => q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, kind, n FROM visit ORDER BY day DESC, kind LIMIT 180`);
export const countVisit = (q, day, kind) => q('INSERT INTO visit (day, kind, n) VALUES ($1, $2, 1) ON CONFLICT (day, kind) DO UPDATE SET n = visit.n + 1', [day, kind]);
