// Časy v minutách od půlnoci (Europe/Prague) a dny turnaje. Čisté funkce pro web, Worker i testy.

export const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm));
  if (!m) throw new Error(`Neplatný čas ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

export const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const DAY_NAMES = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];

/** „sobota 27. 3. 2027“ z ISO data YYYY-MM-DD. */
export function dayText(iso, withYear = true) {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${d}. ${m}.${withYear ? ` ${y}` : ''}`;
}
