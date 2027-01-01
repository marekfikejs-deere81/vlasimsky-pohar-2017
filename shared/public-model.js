// Veřejný model turnaje. Teď ze souborů data/, od etapy 3 stejný tvar vrátí API.
import { rank, applyManualOrder } from './ranking.js';
import { toMinutes } from './schedule.js';

export function buildPublicModel({ tournament, teams, schedule, lunches, streams, tips, stays, results = {}, lots = {}, manualOrder = null }) {
  const idOf = new Map(teams.map((t) => [t.code, t.id]));
  const id = (code) => { if (!idOf.has(code)) throw new Error(`Neznámý tým ${code}`); return idOf.get(code); };
  const blocks = schedule
    .map((b) => ({ id: b.id, day: b.day, from: toMinutes(b.start), to: toMinutes(b.end), kind: b.kind, title: b.title, match: b.match ?? null }))
    .sort((a, b) => (a.day === b.day ? a.from - b.from : a.day < b.day ? -1 : 1));
  const matches = schedule.filter((b) => b.kind === 'match')
    .map((b) => ({ id: b.match, blockId: b.id, home: id(b.home), away: id(b.away), periods: results[b.match] || [] }));
  const ids = teams.map((t) => t.id);
  const table = rank(ids, matches, lots);
  if (manualOrder) table.rows = applyManualOrder(table.rows, manualOrder);
  return {
    tournament,
    teams: teams.map(({ logoExt = 'png', ...t }) => ({ ...t, logo: { web: `loga/web/${t.code}.${logoExt}`, stadium: `loga/stadion/${t.code}.${logoExt}` } })),
    blocks, matches, table: { ...table, manual: Boolean(manualOrder) },
    lunches: lunches.map((l) => ({ id: l.id, day: l.day, from: toMinutes(l.start), to: toMinutes(l.end), teams: l.teams.map(id) })),
    streams, tips, sponsors: [], propozice: null,
    stadium: { before: { qr: 20, sponsors: 8 }, ice: { qr: 15, cross: 15, table: 12, sponsors: 8 } },
    // Ubytování jen hostujících týmů. supervisor doplní až API, a to jen se souhlasem se zveřejněním.
    stays: teams.filter((t) => stays[t.code]).map((t) => { const { name, address, map, web, people, supervisor } = stays[t.code]; return { team: t.id, name, address, map, web, people, contact: null, supervisor: stays._ukazka ? supervisor : null }; }),
    staysSample: Boolean(stays._ukazka), // vymyšlené údaje, web je označí jako ukázku
  };
}
