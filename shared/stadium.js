// Co má svítit na stadionu. Čistý výpočet z času a rozpisu: po obnovení stránky vyjde vždy stejný snímek.
import { blockAt, nextMatchBlock } from './schedule.js';
/** Režim: before (před prvním zápasem dne), match, ice, evening (po sobotním programu), awards, end. */
export function stadiumMode(M, now) {
  // Živý poločas z časomíry má přednost před plánem, nejvýš půl hodiny mimo svůj čas (zapomenutý obrazovku nezablokuje).
  const L = M.matches.find((m) => m.periods.some((p) => p.live)), lb = L && M.blocks.find((x) => x.match === L.id);
  if (lb && lb.day === now.day && now.minute >= lb.from - 30 && now.minute < lb.to + 30) return { mode: 'match', block: lb, next: M.blocks.slice(M.blocks.indexOf(lb) + 1).find((x) => x.kind === 'match') || null };
  const b = blockAt(M.blocks, now), next = nextMatchBlock(M.blocks, now), [d1, d2] = M.tournament.days, today = M.blocks.filter((x) => x.day === now.day);
  if (b) { if (b.kind === 'match') return { mode: 'match', block: b, next }; if (b.kind === 'ice') return { mode: 'ice', block: b, next }; return { mode: 'awards', block: b, next: null }; }
  if (now.day < d1 || (today.length && now.minute < today[0].from)) return { mode: 'before', next };
  if (now.day > d2 || (now.day === d2 && !next)) return { mode: 'end', next: null };
  if (now.day === d1 && now.minute >= today.at(-1).to) return { mode: 'evening', next };
  return { mode: 'ice', next }; // mezera po posunu programu
}
/** Snímky režimu [{ type, sec, sponsor }]. Bez sponzorů i při samých nulách zůstane QR kód, nikdy prázdno. */
export function slides(M, mode) {
  const S = M.stadium, sp = (sec) => (sec ? M.sponsors.map((s) => ({ type: 'sponsor', sec, sponsor: s })) : []), L = [];
  const add = (type, sec) => { if (sec) L.push({ type, sec }); };
  if (mode === 'before') { add('qr', S.before.qr); L.push(...sp(S.before.sponsors)); }
  else if (mode === 'ice') { add('qr', S.ice.qr); add('cross', S.ice.cross); add('table', S.ice.table); L.push(...sp(S.ice.sponsors)); }
  else if (mode === 'evening') { add('evening', 15); add('table', S.ice.table || 12); L.push(...sp(S.ice.sponsors)); }
  else return [{ type: mode, sec: 3600 }];
  return L.length ? L : [{ type: 'qr', sec: 60 }];
}
/** Snímek pro daný okamžik (vteřiny od libovolného pevného začátku). */
export function slideAt(list, seconds) {
  let t = Math.floor(seconds) % list.reduce((a, s) => a + s.sec, 0), i = 0;
  while (t >= list[i].sec) t -= list[i++].sec;
  return { ...list[i], index: i, left: list[i].sec - t };
}
