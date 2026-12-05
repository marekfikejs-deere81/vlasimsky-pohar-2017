// SQL pro veřejný model. Stejné dotazy používají testy (PGlite) i Worker (Neon).
export const TOURNAMENT_ID = 'vlasimsky-pohar-2027';

export const PUBLIC_QUERIES = {
  tournament: `SELECT id, name, to_char(day_from, 'YYYY-MM-DD') AS day_from, to_char(day_to, 'YYYY-MM-DD') AS day_to, revision::text AS revision,
                 lunch_price_player, lunch_price_staff, lunch_menu, stay_price_player, stay_price_adult, stay_note,
                 to_char(order_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS order_deadline
               FROM tournament WHERE id = $1`,
  teams: `SELECT id, code, name, line1, line2, color, web_logo, sort FROM team ORDER BY sort, id`,
  blocks: `SELECT id, to_char(day, 'YYYY-MM-DD') AS day, start_min, end_min, title FROM block WHERE tournament_id = $1 ORDER BY day, start_min`,
  matches: `SELECT m.id, m.block_id, m.home_team, m.away_team FROM match m JOIN block b ON b.id = m.block_id WHERE b.tournament_id = $1 ORDER BY m.id`,
  periods: `SELECT match_id, no, home_goals, away_goals, shootout FROM period ORDER BY match_id, no`,
  tips: `SELECT id, title, body, address, url, web_url FROM parent_tip ORDER BY sort, id`,
  orders: `SELECT team_id, stay FROM team_order`,
};

const WITH_TOURNAMENT = new Set(['tournament', 'blocks', 'matches']);

export async function loadPublicRaw(query, tournamentId = TOURNAMENT_ID) {
  const entries = await Promise.all(
    Object.entries(PUBLIC_QUERIES).map(async ([k, sql]) => [k, await query(sql, WITH_TOURNAMENT.has(k) ? [tournamentId] : [])]),
  );
  const raw = Object.fromEntries(entries);
  if (!raw.tournament.length) throw new Error('Turnaj není v databázi.');
  raw.tournament = raw.tournament[0];
  return raw;
}
