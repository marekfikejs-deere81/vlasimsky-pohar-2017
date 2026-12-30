// Obědy: ceny, termíny a texty e-mailů. Čisté funkce, stejné pro server, Admin i formulář.
import { toHHMM, dayText, pragueParts } from './schedule.js';
export const FIELDS = [['sat_players', 0, 'hráči'], ['sat_staff', 0, 'realizační tým'], ['sun_players', 1, 'hráči'], ['sun_staff', 1, 'realizační tým']];
export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
export const portions = (o) => FIELDS.reduce((a, [k]) => a + o[k], 0);
export const dayPortions = (o, i) => FIELDS.filter((f) => f[1] === i).reduce((a, [k]) => a + o[k], 0);
/** Cena = počet všech porcí × cena oběda. */
export const totalPrice = (o, price) => portions(o) * price;
export const czk = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0Kč`;

/** Okamžik jako text v pražském čase. Texty jdou porovnávat přímo, bez ohledu na letní čas. */
export const stamp = (now) => `${now.day}T${toHHMM(now.minute).padStart(5, '0')}`;
export const stampNow = (d = new Date()) => stamp(pragueParts(d));
export const orderState = (lunch, at) => (at < lunch.opensAt ? 'before' : at >= lunch.closesAt ? 'closed' : 'open');
/** Poslední den, kdy jde objednat: uzávěrka 18. 3. 0:00 = 17. 3. včetně. */
export function lastDay(closesAt) {
  const [d, t] = closesAt.split('T');
  if (t !== '00:00') return { day: d, time: t.replace(/^0/, '') };
  return { day: new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10), time: null };
}
export const dateText = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d}. ${m}. ${y}`; };
export const deadlineText = (closesAt) => { const l = lastDay(closesAt); return l.time ? `${dateText(l.day)} v ${l.time}` : `${dateText(l.day)} včetně`; };

/** Ověření formuláře. Vrací { value, errors: { pole: hláška } }. */
export function validateOrder(input, { emailOptional = false } = {}) {
  const value = {}, errors = {};
  for (const [k] of FIELDS) {
    const v = input?.[k], n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,2}$/.test(v.trim()) ? Number(v) : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 99) value[k] = n; else errors[k] = 'Zadej číslo 0 až 99.';
  }
  value.email = String(input?.email ?? '').trim();
  if (!value.email ? !emailOptional : !EMAIL_RE.test(value.email) || value.email.length > 200) errors.email = value.email ? 'E-mail nemá platný tvar.' : 'Vyplň e-mail pro potvrzení.';
  return { value, errors };
}

const contact = (t) => { const c = t.lunch.contact; return `${c.name}, ${c.phone}, ${c.email}`; };
const sign = ['', 'HC Rytíři Vlašim'];
const orderLines = (o, t, lunches) => [
  ...t.days.flatMap((d, i) => {
    const l = lunches.find((x) => x.day === d), [p, s] = FIELDS.filter((f) => f[1] === i).map(([k]) => o[k]);
    return [`${dayText(d, true)}${l ? `, oběd ${toHHMM(l.from)}–${toHHMM(l.to)} (předběžně)` : ''}`, `  hráči ${p}, realizační tým ${s}, celkem ${p + s} porcí`, `  menu: ${t.lunch.menu[d] || 'doplníme na webu'}`];
  }),
  '', `Celkem porcí: ${portions(o)}`, `Cena: ${portions(o)} × ${czk(t.lunch.price)} = ${czk(totalPrice(o, t.lunch.price))}`,
];
/** Potvrzení objednávky, nebo její změny pořadatelem (before = původní objednávka). */
export function orderMail({ order, before, teamName, tournament: t, lunches, url }) {
  return {
    subject: `${before ? 'Změna objednávky' : 'Objednávka'} obědů – ${teamName} – ${t.name}`,
    body: ['Dobrý den,', '', before ? 'pořadatel změnil vaši objednávku obědů. Platí toto:' : 'potvrzujeme přijetí objednávky obědů.', '', `Tým: ${teamName}`, '', ...orderLines(order, t, lunches),
      ...(before ? ['', `Původně: ${portions(before)} porcí, ${czk(totalPrice(before, t.lunch.price))}`] : []), '',
      'Obědy se vydávají v restauraci na zimním stadionu.', `Časy se můžou v den turnaje posunout, aktuální najdete na ${url}`, '', `Změnu objednávky domluvte s pořadatelem: ${contact(t)}`, ...sign].join('\n'),
  };
}
/** Souhrn. stage: 'pre' průběžný, 'final' po uzávěrce, 'now' na vyžádání. rows = [{ name, order | null }] */
export function summaryMail({ rows, tournament: t, stage }) {
  const done = rows.filter((r) => r.order), miss = rows.filter((r) => !r.order), sum = (f) => done.reduce((a, r) => a + f(r.order), 0), all = sum(portions);
  const head = { pre: 'průběžný souhrn obědů', final: 'souhrn obědů po uzávěrce', now: 'aktuální přehled obědů' }[stage];
  return {
    subject: `${head[0].toUpperCase()}${head.slice(1)} – ${t.name} – objednalo ${done.length} z ${rows.length}`,
    body: ['Dobrý den,', '', `posíláme ${head}. Přehled je i v přiloženém PDF.`, '',
      ...(miss.length ? [`NEOBJEDNALI (${miss.length}):`, ...miss.map((r) => `  - ${r.name}`)] : ['Objednaly všechny týmy.']), '',
      ...done.map((r) => `${r.name}: ${t.days.map((d, i) => `${dayText(d).split(' ')[0]} ${dayPortions(r.order, i)}`).join(', ')}, celkem ${portions(r.order)} porcí (${czk(totalPrice(r.order, t.lunch.price))})${r.order.email ? `, ${r.order.email}` : ''}`), '',
      ...t.days.map((d, i) => `${dayText(d, true)}: ${sum((o) => dayPortions(o, i))} porcí`), `CELKEM: ${all} porcí, ${czk(all * t.lunch.price)}`, `Uzávěrka: ${deadlineText(t.lunch.closesAt)}`, ...sign].join('\n'),
  };
}

// ---------- změna počtu osob ----------
const people = (p) => `hráči ${p.players ?? '–'}, trenéři ${p.coaches ?? '–'}, rodiče ${p.parents ?? '–'} (celkem ${[p.players, p.coaches, p.parents].every(Number.isInteger) ? p.players + p.coaches + p.parents : '–'})`;
const change = (r) => [`Původně: ${people(r.old)}`, `Nově:    ${people(r)}`];
export const peopleMail = {
  confirm: (r, name, t, link) => ({ subject: `Potvrďte změnu počtu osob – ${name}`, body: ['Dobrý den,', '', `na webu turnaje „${t.name}“ někdo požádal o změnu počtu ubytovaných osob týmu ${name}.`, '', ...change(r), '', 'Pokud změnu chcete, potvrďte ji tady (odkaz platí 3 dny):', link, '', 'Po potvrzení ověříme kapacitu ubytování a dáme vám vědět. Do té doby platí původní počet.', 'Pokud jste o změnu nežádali, nedělejte nic.', '', `Kontakt: ${contact(t)}`, ...sign].join('\n') }),
  info: (r, name, t, admin) => ({ subject: `Žádost o změnu počtu osob – ${name}`, body: [`Tým ${name} žádá o změnu počtu osob a kontaktní osoba ji potvrdila.`, '', ...change(r), '', 'Ověř kapacitu v hotelu a žádost vyřiď v Adminu (záložka Týmy):', admin].join('\n') }),
  approved: (r, name, t) => ({ subject: `Změna počtu osob potvrzena – ${name}`, body: ['Dobrý den,', '', `změnu počtu ubytovaných osob týmu ${name} jsme potvrdili. Nově platí:`, '', `Hráči: ${r.players}`, `Trenéři: ${r.coaches}`, `Rodiče: ${r.parents}`, `Celkem: ${r.players + r.coaches + r.parents}`, '', `Kontakt: ${contact(t)}`, ...sign].join('\n') }),
  rejected: (r, name, t) => ({ subject: `Změna počtu osob není možná – ${name}`, body: ['Dobrý den,', '', `požadovanou změnu počtu ubytovaných osob týmu ${name} bohužel nemůžeme potvrdit.`, `Důvod: ${r.reason}`, '', `Dál platí: ${people(r.old)}`, '', `Kontakt: ${contact(t)}`, ...sign].join('\n') }),
};
