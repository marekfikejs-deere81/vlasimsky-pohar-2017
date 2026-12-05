// Veřejný model turnaje – jediný zdroj pro web (z API i ze statické zálohy data/*.json).
import { standings } from './ranking.js';

/**
 * raw = { tournament, teams, blocks, matches, periods, tips, orders }
 * (řádky z DB, viz worker/src/queries.js; statická záloha je staví scripts/build.mjs).
 */
export function buildPublicModel(raw) {
  const t = raw.tournament;
  const teams = raw.teams.map((x) => ({
    id: x.id, code: x.code, name: x.name, lines: [x.line1, x.line2].filter(Boolean), color: x.color, logo: x.web_logo, sort: x.sort,
  }));
  const periodsOf = (id) => raw.periods.filter((p) => p.match_id === id).sort((a, b) => a.no - b.no)
    .map((p) => ({ no: p.no, home: p.home_goals, away: p.away_goals, shootout: p.shootout || null }));
  const matches = raw.matches.map((m) => ({ id: m.id, blockId: m.block_id, home: m.home_team, away: m.away_team, periods: periodsOf(m.id) }));
  const blocks = raw.blocks.map((b) => ({
    id: b.id, day: b.day, from: b.start_min, to: b.end_min, title: b.title,
    match: matches.find((m) => m.blockId === b.id)?.id ?? null,
  })).sort((a, b) => (a.day === b.day ? a.from - b.from : a.day < b.day ? -1 : 1));
  const table = standings(teams, matches);
  const orderOf = new Map((raw.orders || []).map((o) => [o.team_id, o]));
  return {
    revision: Number(t.revision),
    tournament: {
      name: t.name, dayFrom: t.day_from, dayTo: t.day_to, deadline: t.order_deadline,
      prices: { lunchPlayer: t.lunch_price_player, lunchStaff: t.lunch_price_staff, stayPlayer: t.stay_price_player, stayAdult: t.stay_price_adult },
      menu: t.lunch_menu, stayNote: t.stay_note,
    },
    teams, blocks, matches, table,
    // Veřejně jen to, zda tým objednal – žádné počty ani e-maily.
    orders: teams.map((x) => ({ teamId: x.id, ordered: orderOf.has(x.id), stay: orderOf.get(x.id)?.stay ?? null })),
    tips: (raw.tips || []).map((x) => ({ id: x.id, title: x.title, body: x.body, address: x.address, url: x.url, web: x.web_url })),
  };
}
