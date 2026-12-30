// Posuny programu. Čistý výpočet: stejný pro náhled v Adminu i pro zápis na serveru.
// blocks a lunches mají tvar veřejného modelu (day, from, to). now = { day, minute }.
import { toHHMM } from './schedule.js';
export const LUNCH_GAP_MIN = 50; // méně minut od oběda do zápasu = upozornění
const fail = (m) => { throw new Error(m); };

/** Zápas nebo blok, který teď nejspíš končí: poslední začatý zápas dne, u kterého ještě nezačal další. */
export function endCandidates(blocks, now) {
  return blocks.filter((b) => b.day === now.day && b.from < now.minute && now.minute - b.to <= 120).slice(-4).reverse();
}

/** Upozornění k obědům: krátký odstup do zápasu, nebo zápas přímo přes oběd. */
export function lunchWarnings(blocks, matches, lunches) {
  const out = [];
  for (const l of lunches) for (const t of l.teams) {
    const mine = blocks.filter((b) => b.day === l.day && b.match != null && matches.some((m) => m.id === b.match && (m.home === t || m.away === t)));
    const clash = mine.find((b) => b.from < l.to && l.from < b.to), next = mine.find((b) => b.from >= l.to);
    if (clash) out.push({ lunch: l.id, team: t, kind: 'clash', text: `v době oběda ${toHHMM(l.from)}–${toHHMM(l.to)} hraje zápas (${toHHMM(clash.from)}–${toHHMM(clash.to)})` });
    else if (next && next.from - l.to < LUNCH_GAP_MIN) out.push({ lunch: l.id, team: t, kind: 'short', text: `po obědě zbývá do zápasu jen ${next.from - l.to} min` });
  }
  return out;
}

/**
 * action: { type: 'end', blockId, at, mode: 'all' | 'extend' }  – blok skončil v minutě `at`
 *       | { type: 'shift', blockId, minutes }                   – ruční posun od vybraného bloku
 * Vrací nové bloky a obědy (s posunem i bez něj) a přehled dopadů. Nic neukládá.
 */
export function planShift({ blocks, matches, lunches, now, action }) {
  const i = blocks.findIndex((b) => b.id === action.blockId), b = blocks[i];
  if (!b) fail('Tahle část programu neexistuje.');
  const rest = blocks.slice(i + 1).filter((x) => x.day === b.day); // jen týž den
  const next = blocks.map((x) => ({ ...x })), at = (id) => next.find((x) => x.id === id);
  let delta, origin, moved;
  if (action.type === 'end') {
    if (!Number.isInteger(action.at)) fail('Zadej čas konce.');
    if (b.day !== now.day || b.from >= now.minute) fail('Ukončit jde jen část programu, která už dnes začala.');
    if (action.at <= b.from) fail('Konec musí být po začátku.');
    if (action.at > now.minute) fail('Konec nemůže být v budoucnosti.');
    delta = action.at - b.to; origin = b.to;
    if (!delta) fail('Skončilo přesně podle plánu, není co posouvat.');
    if (delta > 120) fail('Rozdíl je větší než 2 hodiny. Použij ruční posun.');
    at(b.id).to = action.at;
    if (action.mode === 'extend') {
      if (delta > 0) fail('Při pozdějším konci se posune celý zbytek dne.');
      if (!rest.length) fail('Po téhle části už dnes nic není.');
      at(rest[0].id).from = action.at; moved = [];
    } else if (action.mode === 'all') moved = rest;
    else fail('Vyber, co se zbytkem dne.');
  } else if (action.type === 'shift') {
    delta = action.minutes; origin = b.from;
    if (!Number.isInteger(delta) || !delta || Math.abs(delta) > 120) fail('Zadej celé minuty od −120 do +120, ne 0.');
    if (b.day < now.day || (b.day === now.day && b.from <= now.minute)) fail('Posunout jde jen část programu, která ještě nezačala.');
    const prev = blocks[i - 1];
    if (prev?.day === b.day && b.from + delta < prev.to) fail(`Začátek by byl dřív, než skončí předchozí část (${toHHMM(prev.to)}).`);
    if (b.from + delta < 0 || (b.day === now.day && b.from + delta <= now.minute)) fail('Nový začátek by byl v minulosti.');
    moved = [b, ...rest];
  } else fail('Neznámá změna.');
  for (const x of moved) { const n = at(x.id); n.from += delta; n.to += delta; if (n.to > 1440) fail('Program by přesáhl půlnoc.'); }

  // Obědy: jen týž den, po místě posunu a jen ty, které ještě nezačaly.
  const notStarted = (l, from) => l.day > now.day || (l.day === now.day && from > now.minute);
  const movable = moved.length ? lunches.filter((l) => l.day === b.day && l.from >= origin && notStarted(l, l.from) && notStarted(l, l.from + delta)) : [];
  const lunchesMoved = lunches.map((l) => (movable.includes(l) ? { ...l, from: l.from + delta, to: l.to + delta } : { ...l }));
  const teamsOf = (list) => [...new Set(list.filter((x) => x.match != null).flatMap((x) => { const m = matches.find((y) => y.id === x.match); return [m.home, m.away]; }))];
  const before = blocks.filter((x) => x.day === b.day && !moved.includes(x));
  const played = new Set(teamsOf(before));
  const teams = teamsOf(moved);
  const undo = at(action.type === 'end' ? (rest[0] || b).id : b.id);
  return {
    delta, blocks: next, changed: next.filter((x, k) => x.from !== blocks[k].from || x.to !== blocks[k].to).map((x) => x.id),
    lunchIds: movable.map((l) => l.id), lunchesMoved,
    warnMoved: lunchWarnings(next, matches, lunchesMoved.filter((l) => l.day === b.day)), warnKept: lunchWarnings(next, matches, lunches.filter((l) => l.day === b.day)),
    teams, notYet: teams.filter((t) => !played.has(t)), // dnes ještě nehráli a možná jsou na cestě
    undoUntil: { day: undo.day, minute: undo.to },
  };
}
