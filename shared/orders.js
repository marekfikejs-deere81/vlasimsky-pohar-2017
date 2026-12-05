// Objednávka týmu: obědy (sobota + neděle) a ubytování ve sporthotelu (noc pá→so a so→ne).
// Ubytování je volitelné – tým může zaškrtnout, že o něj nemá zájem. Čisté funkce (web, Worker, testy).

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const LUNCH_FIELDS = ['lunchSatPlayers', 'lunchSatStaff', 'lunchSunPlayers', 'lunchSunStaff'];
export const STAY_FIELDS = ['friPlayers', 'friAdults', 'satPlayers', 'satAdults'];

export const LABELS = {
  lunchSatPlayers: 'Sobota – hráči', lunchSatStaff: 'Sobota – realizační tým',
  lunchSunPlayers: 'Neděle – hráči', lunchSunStaff: 'Neděle – realizační tým',
  friPlayers: 'Noc pá→so – hráči', friAdults: 'Noc pá→so – dospělí',
  satPlayers: 'Noc so→ne – hráči', satAdults: 'Noc so→ne – dospělí',
};

const int = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Ověří vstup. Vrací { value, errors } (errors: pole → česká hláška). */
export function validateOrder(input) {
  const errors = {};
  const value = {};
  for (const f of LUNCH_FIELDS) {
    const n = int(input?.[f]);
    if (!Number.isInteger(n) || n < 0 || n > 99) errors[f] = 'Zadej celé číslo 0 až 99.';
    value[f] = n;
  }
  if (typeof input?.stay !== 'boolean') errors.stay = 'Vyber, zda máte zájem o ubytování.';
  value.stay = input?.stay === true;
  for (const f of STAY_FIELDS) {
    const n = value.stay ? int(input?.[f]) : 0;
    if (!Number.isInteger(n) || n < 0 || n > 99) errors[f] = 'Zadej celé číslo 0 až 99.';
    value[f] = n;
  }
  if (value.stay && !errors.stay && STAY_FIELDS.every((f) => value[f] === 0)) {
    errors.stay = 'Zadej počet osob na noc, nebo vyber „O ubytování nemáme zájem“.';
  }
  const email = typeof input?.email === 'string' ? input.email.trim() : '';
  if (!email) errors.email = 'Vyplň e-mail pro potvrzení.';
  else if (!EMAIL_RE.test(email) || email.length > 200) errors.email = 'E-mail nemá platný tvar.';
  value.email = email;
  const version = input?.version === null || input?.version === undefined ? null : int(input.version);
  if (version !== null && !Number.isInteger(version)) errors.version = 'Neplatná verze objednávky.';
  value.version = version;
  return { value, errors };
}

/** Řádek DB ↔ objekt objednávky. */
export const fromRow = (r) => r && {
  lunchSatPlayers: r.lunch_sat_players, lunchSatStaff: r.lunch_sat_staff,
  lunchSunPlayers: r.lunch_sun_players, lunchSunStaff: r.lunch_sun_staff,
  stay: r.stay, friPlayers: r.fri_players, friAdults: r.fri_adults, satPlayers: r.sat_players, satAdults: r.sat_adults,
  email: r.email, version: r.version,
  updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
};

export const lunchPlayers = (o) => o.lunchSatPlayers + o.lunchSunPlayers;
export const lunchStaff = (o) => o.lunchSatStaff + o.lunchSunStaff;
export const portions = (o) => lunchPlayers(o) + lunchStaff(o);
export const nightsPlayers = (o) => (o.stay ? o.friPlayers + o.satPlayers : 0);
export const nightsAdults = (o) => (o.stay ? o.friAdults + o.satAdults : 0);

/** Ceny: { lunchPlayer, lunchStaff, stayPlayer, stayAdult } (0 u ubytování = cenu upřesní pořadatel). */
export const lunchPrice = (o, p) => lunchPlayers(o) * p.lunchPlayer + lunchStaff(o) * p.lunchStaff;
export const stayPrice = (o, p) => nightsPlayers(o) * p.stayPlayer + nightsAdults(o) * p.stayAdult;
export const stayPriced = (p) => p.stayPlayer > 0 && p.stayAdult > 0;

export const czk = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} Kč`;

/** Textový souhrn objednávky (e-mail, Admin). */
export function orderLines(o, p) {
  const lines = [
    `OBĚDY`,
    `Sobota 27. 3.: hráči ${o.lunchSatPlayers}, realizační tým ${o.lunchSatStaff}`,
    `Neděle 28. 3.: hráči ${o.lunchSunPlayers}, realizační tým ${o.lunchSunStaff}`,
    `Celkem ${portions(o)} porcí – ${lunchPlayers(o)} × ${czk(p.lunchPlayer)} + ${lunchStaff(o)} × ${czk(p.lunchStaff)} = ${czk(lunchPrice(o, p))}`,
    ``,
    `UBYTOVÁNÍ (sporthotel)`,
  ];
  if (!o.stay) lines.push('O ubytování nemáme zájem.');
  else {
    lines.push(
      `Noc pátek→sobota (26.–27. 3.): hráči ${o.friPlayers}, dospělí ${o.friAdults}`,
      `Noc sobota→neděle (27.–28. 3.): hráči ${o.satPlayers}, dospělí ${o.satAdults}`,
      stayPriced(p)
        ? `Celkem ${nightsPlayers(o)} nocí hráčů × ${czk(p.stayPlayer)} + ${nightsAdults(o)} nocí dospělých × ${czk(p.stayAdult)} = ${czk(stayPrice(o, p))}`
        : `Celkem ${nightsPlayers(o)} nocí hráčů a ${nightsAdults(o)} nocí dospělých – cenu upřesní pořadatel.`,
    );
  }
  return lines;
}

/**
 * Potvrzovací e-mail.
 * @param {{label, version, before?, ...order}} order
 * @param {{name, prices, menu, stayNote, organizer, web}} t
 */
export function confirmationMail(order, t) {
  const change = order.version > 1;
  const subject = `${change ? 'Změna objednávky' : 'Objednávka'} obědů a ubytování – ${order.label} – ${t.name}`;
  const lines = [
    'Dobrý den,', '',
    change ? `informujeme Vás, že došlo ke změně objednávky (verze ${order.version}).` : 'potvrzujeme přijetí objednávky obědů a ubytování.',
    '',
    `Turnaj: ${t.name}`,
    'Termín: sobota 27. 3. – neděle 28. 3. 2027, Zimní stadion Vlašim',
    `Tým: ${order.label}`,
    '',
    ...(change && order.before ? ['PŮVODNÍ OBJEDNÁVKA', ...orderLines(order.before, t.prices), '', 'PLATNÁ OBJEDNÁVKA'] : []),
    ...orderLines(order, t.prices),
    '',
    t.menu ? `Menu: ${t.menu}` : null,
    t.stayNote ? `Ubytování: ${t.stayNote}` : null,
    '',
    `Aktuální informace najdete na ${t.web}.`,
    '',
    change ? 'Změnu provedl pořadatel turnaje.' : `Objednávka je odeslaná a závazná. Případnou změnu domluvte s pořadatelem (${t.organizer}).`,
    '',
    'HC Rytíři Vlašim',
  ].filter((l) => l !== null);
  return { subject, body: lines.join('\n') };
}
