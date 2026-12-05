// Objednávky obědů a ubytování na serveru. Funkce dostávají `q(sql, params) → rows` jednoho připojení
// (PGlite v testech, Neon ve Workeru v transakci).
import { ApiError } from './errors.js';
import { TOURNAMENT_ID } from './queries.js';
import { validateOrder, fromRow, confirmationMail } from '../../shared/orders.js';

export const ORGANIZER = 'Michal Holeš, michal.holes@hcvlasim.cz, tel. 601 155 545';
export const ORGANIZER_CC = 'michal.holes@hcvlasim.cz';
export const WEB = 'www.vlasimskypohar.cz';

// ---------- tokeny ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function hashToken(token) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
}
// Krátký kód do odkazu …/objednavka-xxxxxx: 6 znaků bez zaměnitelných (0/o, 1/l/i).
export const TOKEN_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newToken() {
  const out = [];
  while (out.length < 6) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 6) out.push(TOKEN_ALPHABET[b % 31]);
  }
  return out.join('');
}
export const normalizeToken = (t) => (typeof t === 'string' ? t.trim().toLowerCase() : '');
export const isTokenShape = (t) => typeof t === 'string' && /^[a-hjkmnp-z2-9]{6}$/.test(t);

export async function withTx(q, fn) {
  await q('BEGIN');
  try { const r = await fn(); await q('COMMIT'); return r; }
  catch (e) { await q('ROLLBACK').catch(() => {}); throw e; }
}

// ---------- společné ----------
export async function tournamentInfo(q, nowIso) {
  const [t] = await q(
    `SELECT name, lunch_price_player, lunch_price_staff, lunch_menu, stay_price_player, stay_price_adult, stay_note,
            to_char(order_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS deadline,
            ($2::timestamptz >= order_deadline) AS closed
     FROM tournament WHERE id = $1`, [TOURNAMENT_ID, nowIso]);
  return {
    name: t.name, menu: t.lunch_menu, stayNote: t.stay_note, deadline: t.deadline, closed: Boolean(t.closed),
    prices: { lunchPlayer: t.lunch_price_player, lunchStaff: t.lunch_price_staff, stayPlayer: t.stay_price_player, stayAdult: t.stay_price_adult },
  };
}

const COLS = 'lunch_sat_players, lunch_sat_staff, lunch_sun_players, lunch_sun_staff, stay, fri_players, fri_adults, sat_players, sat_adults, email, version, updated_at';
const vals = (v) => [v.lunchSatPlayers, v.lunchSatStaff, v.lunchSunPlayers, v.lunchSunStaff, v.stay, v.friPlayers, v.friAdults, v.satPlayers, v.satAdults, v.email];

async function teamRow(q, teamId) {
  const [t] = await q(`SELECT id, code, name, web_logo FROM team WHERE id = $1`, [teamId]);
  return t;
}

async function enqueueConfirmation(q, label, order, t, to, cc) {
  const mail = confirmationMail({ ...order, label }, { name: t.name, prices: t.prices, menu: t.menu, stayNote: t.stayNote, organizer: ORGANIZER, web: WEB });
  await q(
    `INSERT INTO mail_outbox (kind, dedupe_key, to_addr, cc_addr, subject, body_text)
     VALUES ('order_confirmation', $1, $2, $3, $4, $5) ON CONFLICT (dedupe_key) DO NOTHING`,
    [`order:${order.teamId}:v${order.version}`, to, cc, mail.subject, mail.body]);
}

const bump = (q) => q(`UPDATE tournament SET revision = revision + 1 WHERE id = $1`, [TOURNAMENT_ID]);

// ---------- tým ----------
async function accessForToken(q, tokenHash) {
  const [a] = await q(`SELECT id, team_id FROM team_access WHERE token_hash = decode($1, 'hex') AND revoked_at IS NULL`, [tokenHash]);
  if (!a) throw new ApiError(404, 'Odkaz pro objednávku neplatí. Požádej pořadatele o nový.');
  return a;
}

export async function teamOrderView(q, tokenHash, nowIso) {
  const a = await accessForToken(q, tokenHash);
  const team = await teamRow(q, a.team_id);
  const t = await tournamentInfo(q, nowIso);
  const [o] = await q(`SELECT ${COLS} FROM team_order WHERE team_id = $1`, [a.team_id]);
  return {
    team: { id: team.id, name: team.name, logo: team.web_logo },
    order: fromRow(o) || null,
    closed: t.closed, deadline: t.deadline, prices: t.prices, menu: t.menu, stayNote: t.stayNote, organizer: ORGANIZER,
  };
}

/** Jednorázové odeslání týmem. Opakovaný požadavek se stejným Idempotency-Key vrátí stejnou odpověď. */
export async function submitTeamOrder(q, tokenHash, input, idemKey, nowIso) {
  if (!idemKey || !/^[A-Za-z0-9_-]{8,80}$/.test(idemKey)) throw new ApiError(400, 'Chybí identifikátor požadavku. Obnov stránku.');
  return withTx(q, async () => {
    const a = await accessForToken(q, tokenHash);
    const rk = `team-order:${a.team_id}:${idemKey}`;
    const [prev] = await q(`SELECT response FROM request_key WHERE key = $1`, [rk]);
    if (prev) return prev.response;
    const t = await tournamentInfo(q, nowIso);
    if (t.closed) throw new ApiError(403, 'Objednávky jsou uzavřené. Změnu domluv s pořadatelem.');
    const { value, errors } = validateOrder(input);
    if (Object.keys(errors).length) throw new ApiError(422, 'Zkontroluj zvýrazněná pole.', { fields: errors });
    const actor = `team:${a.team_id}`;
    const ins = await q(
      `INSERT INTO team_order (team_id, lunch_sat_players, lunch_sat_staff, lunch_sun_players, lunch_sun_staff, stay, fri_players, fri_adults, sat_players, sat_adults, email, version, updated_at, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,$13) ON CONFLICT (team_id) DO NOTHING RETURNING ${COLS}`,
      [a.team_id, ...vals(value), nowIso, actor]);
    if (!ins.length) {
      const [again] = await q(`SELECT response FROM request_key WHERE key = $1`, [rk]);
      if (again) return again.response;
      throw new ApiError(409, 'Objednávka tohoto týmu už byla odeslána. Změnu domluv s pořadatelem.');
    }
    const order = fromRow(ins[0]);
    await q(`INSERT INTO team_order_history (team_id, version, data, changed_by, changed_at) VALUES ($1, 1, $2, $3, $4)`,
      [a.team_id, JSON.stringify(order), actor, nowIso]);
    await q(`UPDATE team_access SET used_at = COALESCE(used_at, $2) WHERE id = $1`, [a.id, nowIso]);
    const team = await teamRow(q, a.team_id);
    await enqueueConfirmation(q, team.name, { ...order, teamId: a.team_id }, t, order.email, ORGANIZER_CC);
    await bump(q);
    const response = { order };
    await q(`INSERT INTO request_key (key, response) VALUES ($1, $2)`, [rk, JSON.stringify(response)]);
    return response;
  });
}

// ---------- správce ----------
export async function adminSaveOrder(q, teamId, input, actor, nowIso) {
  return withTx(q, async () => {
    const team = await teamRow(q, teamId);
    if (!team) throw new ApiError(404, 'Neznámý tým.');
    const { value, errors } = validateOrder(input);
    if (Object.keys(errors).length) throw new ApiError(422, 'Zkontroluj zvýrazněná pole.', { fields: errors });
    const [cur] = await q(`SELECT ${COLS} FROM team_order WHERE team_id = $1 FOR UPDATE`, [teamId]);
    const curVersion = cur?.version ?? null;
    if ((value.version ?? null) !== curVersion) throw new ApiError(409, 'Objednávku mezitím někdo změnil. Načti ji znovu.', { currentVersion: curVersion });
    const version = (curVersion ?? 0) + 1;
    const [row] = await q(
      `INSERT INTO team_order (team_id, lunch_sat_players, lunch_sat_staff, lunch_sun_players, lunch_sun_staff, stay, fri_players, fri_adults, sat_players, sat_adults, email, version, updated_at, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (team_id) DO UPDATE SET lunch_sat_players = EXCLUDED.lunch_sat_players, lunch_sat_staff = EXCLUDED.lunch_sat_staff,
         lunch_sun_players = EXCLUDED.lunch_sun_players, lunch_sun_staff = EXCLUDED.lunch_sun_staff, stay = EXCLUDED.stay,
         fri_players = EXCLUDED.fri_players, fri_adults = EXCLUDED.fri_adults, sat_players = EXCLUDED.sat_players, sat_adults = EXCLUDED.sat_adults,
         email = EXCLUDED.email, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
       RETURNING ${COLS}`,
      [teamId, ...vals(value), version, nowIso, actor]);
    const order = fromRow(row);
    await q(`INSERT INTO team_order_history (team_id, version, data, changed_by, changed_at) VALUES ($1,$2,$3,$4,$5)`,
      [teamId, version, JSON.stringify(order), actor, nowIso]);
    await q(`INSERT INTO audit_log (actor, action, after) VALUES ($1, 'team_order.save', $2)`, [actor, JSON.stringify({ teamId, ...order })]);
    const [first] = await q(`SELECT data->>'email' AS email FROM team_order_history WHERE team_id = $1 ORDER BY version LIMIT 1`, [teamId]);
    const original = first?.email || order.email;
    const cc = [ORGANIZER_CC, ...(order.email.toLowerCase() !== original.toLowerCase() ? [order.email] : [])].join(', ');
    const t = await tournamentInfo(q, nowIso);
    await enqueueConfirmation(q, team.name, { ...order, teamId, before: fromRow(cur) || null }, t, original, cc);
    await bump(q);
    return { order };
  });
}

export async function adminListOrders(q) {
  const rows = await q(
    `SELECT t.id AS team_id, t.code, t.name, o.*,
            (SELECT max(created_at) FROM team_access a WHERE a.team_id = t.id AND a.revoked_at IS NULL) AS link_created,
            (SELECT max(used_at) FROM team_access a WHERE a.team_id = t.id AND a.revoked_at IS NULL) AS link_used
     FROM team t LEFT JOIN team_order o ON o.team_id = t.id ORDER BY t.sort, t.id`);
  return rows.map((r) => ({
    teamId: r.team_id, code: r.code, name: r.name, order: r.version ? fromRow(r) : null,
    updatedBy: r.updated_by || null, linkCreated: r.link_created, linkUsed: r.link_used,
  }));
}

/** Nové týmové odkazy (staré zneplatní). Token se vrací jen v této odpovědi. */
export async function adminGenerateLinks(q, teamIds, actor, nowIso) {
  return withTx(q, async () => {
    const all = await q(`SELECT id, name FROM team ORDER BY sort, id`);
    const chosen = teamIds?.length ? all.filter((t) => teamIds.includes(t.id)) : all;
    if (!chosen.length) throw new ApiError(404, 'Neznámý tým.');
    const out = [];
    for (const t of chosen) {
      await q(`UPDATE team_access SET revoked_at = $2 WHERE team_id = $1 AND revoked_at IS NULL`, [t.id, nowIso]);
      let token = newToken();
      while ((await q(`SELECT 1 FROM team_access WHERE token_hash = decode($1, 'hex')`, [await hashToken(token)])).length) token = newToken();
      await q(`INSERT INTO team_access (team_id, token_hash, created_at) VALUES ($1, decode($2, 'hex'), $3)`, [t.id, await hashToken(token), nowIso]);
      out.push({ teamId: t.id, name: t.name, token });
    }
    await q(`INSERT INTO audit_log (actor, action, after) VALUES ($1, 'team_access.generate', $2)`, [actor, JSON.stringify(chosen.map((t) => t.id))]);
    return out;
  });
}

/** Nastavení cen, menu, poznámky k ubytování a uzávěrky. */
export async function adminSettings(q, body, actor) {
  const n = (v) => (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v.trim())) ? Number(v) : NaN);
  const s = {
    lunchPlayer: n(body?.lunchPlayer), lunchStaff: n(body?.lunchStaff), stayPlayer: n(body?.stayPlayer), stayAdult: n(body?.stayAdult),
    menu: String(body?.menu ?? '').trim().replace(/\s+/g, ' '), stayNote: String(body?.stayNote ?? '').trim().replace(/\s+/g, ' '),
    deadline: String(body?.deadline ?? ''),
  };
  const bad = [];
  for (const [k, l, min] of [['lunchPlayer', 'Oběd hráč', 1], ['lunchStaff', 'Oběd realizační tým', 1], ['stayPlayer', 'Ubytování hráč', 0], ['stayAdult', 'Ubytování dospělý', 0]]) {
    if (!Number.isInteger(s[k]) || s[k] < min || s[k] > 5000) bad.push(`${l}: celé číslo ${min}–5000 Kč.`);
  }
  if (s.menu.length > 300) bad.push('Menu nejvýše 300 znaků.');
  if (s.stayNote.length > 400) bad.push('Poznámka k ubytování nejvýše 400 znaků.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.deadline)) bad.push('Uzávěrka musí být datum.');
  if (bad.length) throw new ApiError(422, bad.join(' '));
  return withTx(q, async () => {
    // Uzávěrka = konec zadaného dne (půlnoc pražského času následujícího dne).
    await q(
      `UPDATE tournament SET lunch_price_player = $2, lunch_price_staff = $3, stay_price_player = $4, stay_price_adult = $5,
         lunch_menu = $6, stay_note = $7, order_deadline = (($8::date + 1)::timestamp AT TIME ZONE 'Europe/Prague'), revision = revision + 1
       WHERE id = $1`,
      [TOURNAMENT_ID, s.lunchPlayer, s.lunchStaff, s.stayPlayer, s.stayAdult, s.menu, s.stayNote, s.deadline]);
    await q(`INSERT INTO audit_log (actor, action, after) VALUES ($1, 'settings', $2)`, [actor, JSON.stringify(s)]);
    return s;
  });
}
