// Zápis časomíry. Stejná pravidla používá zařízení (hned po klepnutí) i server (závazně).
// Zápas = { id, periods: [{ home, away, shootout, live? }], done }. Operace má vlastní id, opakované odeslání nic nepřidá.
const no = (m) => { throw new Error(m); };
const LOCKED = 'Zápas je uzavřený. Změnit ho může jen pořadatel v Adminu.';

/** Poločas zapsaný a rozhodnutý, případně nájezdy nechané na pořadateli. */
export const waitsForShootout = (p) => Boolean(p) && !p.live && p.home === p.away && !p.shootout;
export const matchClosed = (m) => Boolean(m.done) || (m.periods.length === 2 && !m.periods.some((p) => p.live || waitsForShootout(p)));

/** Zápas jde otevřít 15 minut před plánovaným začátkem. Rozehraný jde dohrát ještě hodinu po plánovaném konci. */
export const EARLY = 15, LATE = 60;
export const opensAt = (m) => m.from - EARLY;
/** Který zápas smí časomíra zapisovat: jen ten, co se má podle rozpisu právě hrát. matches jsou v pořadí programu, now = { day, minute }. */
export function currentMatch(matches, now) {
  const can = matches.filter((m) => !matchClosed(m) && m.day === now.day && now.minute >= opensAt(m) && now.minute < m.to + LATE);
  return can.find((m) => m.periods.length) || can.find((m) => now.minute < m.to) || can.at(-1) || null;
}
/** Další zápas v pořadí, který ještě nejde otevřít. */
export const upcomingMatch = (matches, now) => matches.find((m) => !matchClosed(m) && (m.day > now.day || (m.day === now.day && now.minute < opensAt(m)))) || null;

/** Vrátí nový stav zápasu, nebo vyhodí srozumitelnou chybu. Vstup nemění. */
export function applyOp(match, op) {
  const m = { ...match, periods: match.periods.map((p) => ({ ...p })) }, i = op.no - 1, p = m.periods[i];
  if (matchClosed(m)) no(LOCKED);
  if (op.no !== 1 && op.no !== 2) no('Neplatný poločas.');
  if (op.type === 'start') {
    if (p?.live) return m;
    if (p) no(`${op.no}. poločas už je uložený. Změnit ho může jen pořadatel v Adminu.`);
    if (i === 1 && (!m.periods[0] || m.periods[0].live)) no('Nejdřív ukonči 1. poločas.');
    m.periods[i] = { home: 0, away: 0, shootout: null, live: true };
  } else if (op.type === 'goal') {
    if (!p) no('Poločas není rozehraný.');
    if (!p.live) no(`${op.no}. poločas už je uložený. Změnit ho může jen pořadatel v Adminu.`);
    if (!['home', 'away'].includes(op.side) || ![1, -1].includes(op.delta)) no('Neplatný zápis gólu.');
    p[op.side] = Math.min(99, Math.max(0, p[op.side] + op.delta));
  } else if (op.type === 'end') {
    if (!p?.live) no('Poločas není rozehraný.');
    if (p.home !== op.home || p.away !== op.away) no(`Skóre mezitím upravil pořadatel na ${p.home}:${p.away}. Zkontroluj ho a ukonči poločas znovu.`);
    delete p.live;
    if (i === 1 && !waitsForShootout(p)) m.done = true;
  } else if (op.type === 'shootout') {
    if (!waitsForShootout(p)) no('Nájezdy u tohohle poločasu už zapsat nejdou.');
    if (!['home', 'away'].includes(op.winner)) no('Vyber vítěze nájezdů.');
    p.shootout = op.winner;
    if (i === 1) m.done = true;
  } else if (op.type === 'close') { // nájezdy 2. poločasu doplní pořadatel
    if (i !== 1 || !waitsForShootout(p)) no('Zápas ještě nejde uzavřít.');
    m.done = true;
  } else no('Neznámý zápis.');
  return m;
}
