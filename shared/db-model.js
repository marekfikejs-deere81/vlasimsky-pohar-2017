// Řádky z databáze → vstup pro buildPublicModel. Statické údaje (texty turnaje, přenosy, přípony log) zůstávají v data/.
import { buildPublicModel } from './public-model.js';
import { toHHMM } from './schedule.js';

export const QUERIES = {
  tournament: 'SELECT revision::text AS revision, manual_order, stays_sample, stadium, streams FROM tournament WHERE id = 1',
  teams: 'SELECT id, code, short, name, line1, line2 FROM team ORDER BY id',
  logos: 'SELECT team_id, variant, version FROM team_logo',
  blocks: `SELECT id, to_char(day, 'YYYY-MM-DD') AS day, start_min, end_min, kind, title, match_id, home_team, away_team FROM block ORDER BY day, start_min`,
  periods: 'SELECT match_id, no, home_goals, away_goals, shootout, live FROM period ORDER BY match_id, no',
  lots: 'SELECT team_id, position FROM lot',
  lunches: `SELECT id, to_char(day, 'YYYY-MM-DD') AS day, start_min, end_min, teams FROM lunch_window ORDER BY day, start_min`,
  // Veřejný dotaz: kontaktní osoba i supervizor jen se souhlasem se zveřejněním.
  stays: `SELECT team_id, name, address, map, web, players, coaches, parents,
            CASE WHEN supervisor_public THEN supervisor_name ELSE '' END AS sname, CASE WHEN supervisor_public THEN supervisor_phone ELSE '' END AS sphone,
            CASE WHEN supervisor_public THEN supervisor_email ELSE '' END AS semail, CASE WHEN contact_public THEN contact_name ELSE '' END AS cname,
            CASE WHEN contact_public THEN contact_phone ELSE '' END AS cphone, CASE WHEN contact_public THEN contact_email ELSE '' END AS cemail FROM stay`,
  lunchSetting: 'SELECT price, menu_sat, menu_sun, opens_at, closes_at FROM lunch_setting WHERE id = 1',
  // Veřejně jen počty porcí, žádné e-maily.
  orders: 'SELECT team_id, sat_players + sat_staff AS sat, sun_players + sun_staff AS sun FROM lunch_order',
  contacts: "SELECT team_id FROM stay WHERE contact_email <> ''", // jen jestli tým může požádat o změnu
  sponsors: 'SELECT id, name, url, version, (led_bytes IS NOT NULL) AS led FROM sponsor ORDER BY sort, id',
  documents: 'SELECT id, version FROM document',
  tips: 'SELECT id, title, address, map, web FROM tip ORDER BY sort, id',
};

export async function loadRaw(q) {
  const raw = Object.fromEntries(await Promise.all(Object.entries(QUERIES).map(async ([k, sql]) => [k, await q(sql)])));
  if (!raw.tournament.length) throw new Error('Databáze turnaje je prázdná.');
  return raw;
}

export function modelFromDb(raw, { tournament, streams, teamFiles }) {
  const code = Object.fromEntries(raw.teams.map((t) => [t.id, t.code])), T = raw.tournament[0];
  const results = {};
  for (const p of raw.periods) (results[p.match_id] ||= []).push({ home: p.home_goals, away: p.away_goals, shootout: p.shootout, ...(p.live ? { live: true } : {}) });
  const L = raw.lunchSetting[0], [d1, d2] = tournament.days;
  const tour = { ...tournament, lunch: { ...tournament.lunch, price: L.price, menu: { [d1]: L.menu_sat, [d2]: L.menu_sun }, opensAt: L.opens_at, closesAt: L.closes_at } };
  const stays = { _ukazka: false };
  for (const s of raw.stays) stays[code[s.team_id]] = { name: s.name, address: s.address, map: s.map, web: s.web, people: { players: s.players, coaches: s.coaches, parents: s.parents } };
  const M = buildPublicModel({
    tournament: tour, streams: T.streams || streams, stays, results,
    teams: raw.teams.map((t) => ({ id: t.id, code: t.code, short: t.short, name: t.name, lines: [t.line1, t.line2], logoExt: teamFiles.find((f) => f.code === t.code)?.logoExt })),
    schedule: raw.blocks.map((b) => ({ id: b.id, day: b.day, start: toHHMM(b.start_min), end: toHHMM(b.end_min), kind: b.kind, title: b.title, ...(b.match_id == null ? {} : { match: b.match_id, home: code[b.home_team], away: code[b.away_team] }) })),
    lunches: raw.lunches.map((l) => ({ id: l.id, day: l.day, start: toHHMM(l.start_min), end: toHHMM(l.end_min), teams: l.teams.map((i) => code[i]) })),
    lots: Object.fromEntries(raw.lots.map((l) => [l.team_id, l.position])), manualOrder: T.manual_order,
    tips: raw.tips,
  });
  for (const s of M.stays) { const r = raw.stays.find((x) => x.team_id === s.team); s.canRequest = raw.contacts.some((c) => c.team_id === s.team); s.contact = r.cname || r.cphone || r.cemail ? { name: r.cname, phone: r.cphone, email: r.cemail } : null; s.supervisor = r.sname ? { name: r.sname, phone: r.sphone, email: r.semail } : null; }
  // Vyměněné logo má adresu serveru, jinak si web nechá svůj soubor s otiskem.
  for (const t of M.teams) t.logoUpload = Object.fromEntries(raw.logos.filter((l) => l.team_id === t.id).map((l) => [l.variant, `/api/logo/${t.id}/${l.variant}?v=${l.version}`]));
  return { ...M, orders: Object.fromEntries(raw.orders.map((o) => [o.team_id, { [d1]: o.sat, [d2]: o.sun }])), staysSample: T.stays_sample, stadium: T.stadium,
    sponsors: raw.sponsors.map((s) => ({ id: s.id, name: s.name, url: s.url, logo: `/api/sponzor/${s.id}?v=${s.version}`, led: `/api/sponzor/${s.id}${s.led ? '/led' : ''}?v=${s.version}` })),
    propozice: raw.documents.length ? `/api/propozice.pdf?v=${raw.documents[0].version}` : null, revision: Number(T.revision), lots: Object.fromEntries(raw.lots.map((l) => [l.team_id, l.position])) };
}
