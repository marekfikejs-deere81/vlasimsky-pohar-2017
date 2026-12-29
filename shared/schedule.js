// Časy turnaje. Všechno je místní čas Europe/Prague: den (YYYY-MM-DD) + minuty od půlnoci.
// V noci na 28. 3. 2027 začíná letní čas – posun od UTC se proto nikdy nepíše napevno.
export const TIME_ZONE = 'Europe/Prague';

export const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm));
  if (!m) throw new Error(`Neplatný čas ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
};
export const toHHMM = (min) => `${Math.floor(min / 60)}:${String(Math.floor(min % 60)).padStart(2, '0')}`;

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
/** Okamžik (Date) → { day, minute } v pražském čase; minute je i s vteřinami. */
export function pragueParts(date) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60 };
}
const asUtc = (day, minute) => Date.parse(`${day}T00:00:00Z`) + minute * 60000;
/** Pražský den + minuta → okamžik (Date), správně i přes změnu času. */
export function pragueInstant(day, minute) {
  const want = asUtc(day, minute);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = pragueParts(new Date(t)); t += want - asUtc(p.day, p.minute); }
  return new Date(t);
}
/** „2027-03-01T00:00“ (pražský čas bez posunu) → okamžik. */
export const pragueText = (s) => { const [d, t] = s.split('T'); return pragueInstant(d, toMinutes(t)); };

/** Délka v minutách jako „45 min“, „2 h 45 min“ nebo „4 h“. */
export const durationText = (min) => [Math.floor(min / 60) ? `${Math.floor(min / 60)} h` : '', min % 60 ? `${min % 60} min` : ''].filter(Boolean).join(' ') || '0 min';

const DAY_NAMES = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
export function dayText(iso, withYear = false) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}. ${m}.${withYear ? ` ${y}` : ''}`;
}

/** Pořadí dvou míst v čase: záporné = a je dřív. */
export const compareTime = (a, b) => (a.day === b.day ? a.minute - b.minute : a.day < b.day ? -1 : 1);
/** Blok, který právě běží (den i čas, začátek včetně, konec bez), nebo null. */
export const blockAt = (blocks, now) => blocks.find((b) => b.day === now.day && b.from <= now.minute && now.minute < b.to) || null;
/** Nejbližší další zápas, i přes noc. */
export const nextMatchBlock = (blocks, now) => blocks.find((b) => b.match != null && compareTime({ day: b.day, minute: b.from }, now) > 0) || null;
/** Upozornění na letní čas: od soboty 17:00 do neděle 9:00. */
export const showDstNotice = (days, now) =>
  compareTime(now, { day: days[0], minute: 17 * 60 }) >= 0 && compareTime(now, { day: days[1], minute: 9 * 60 }) < 0;
export const DST_NOTICE = 'V noci se mění čas, v neděli se hraje od 8:00 letního času.';
