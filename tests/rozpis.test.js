import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadModel } from '../scripts/model.mjs';
import { lunchGaps } from '../shared/lunch-gaps.js';
import { blockAt, nextMatchBlock, pragueInstant, pragueParts, pragueText, showDstNotice, toHHMM, durationText } from '../shared/schedule.js';

const M = loadModel();
const [SO, NE] = M.tournament.days;
const code = (id) => M.teams.find((t) => t.id === id).code;

test('Rozpis přesně podle zadání', () => {
  const got = M.matches.map((m) => { const b = M.blocks.find((x) => x.match === m.id); return `${m.id} ${b.day === SO ? 'So' : 'Ne'} ${toHHMM(b.from)}-${toHHMM(b.to)} ${code(m.home)} ${code(m.away)}`; });
  assert.deepEqual(got, ['1 So 9:00-10:00 VLA MIL', '2 So 10:15-11:15 VES SPA', '3 So 11:30-12:30 MBL MIL', '4 So 12:45-13:45 VLA FRY', '5 So 14:00-15:00 MBL VES', '6 So 15:15-16:15 FRY SPA', '7 So 16:30-17:30 VLA MBL', '8 So 17:45-18:45 VES FRY',
    '9 Ne 8:00-9:00 SPA MBL', '10 Ne 9:15-10:15 MIL FRY', '11 Ne 10:30-11:30 VLA SPA', '12 Ne 11:45-12:45 MIL VES', '13 Ne 13:00-14:00 FRY MBL', '14 Ne 14:15-15:15 SPA MIL', '15 Ne 15:30-16:30 VLA VES']);
});
test('Podmínky losu: So 9:00 Vlašim – Milevsko, Ne 10:30 Vlašim – Sparta jako její první, nikdo nekončí v neděli před 14:00', () => {
  const at = (d, m) => { const x = M.matches.find((g) => g.id === M.blocks.find((b) => b.day === d && b.from === m).match); return `${code(x.home)} ${code(x.away)}`; };
  assert.equal(at(SO, 540), 'VLA MIL'); assert.equal(at(NE, 630), 'VLA SPA');
  for (const t of M.teams) {
    const ne = M.blocks.filter((b) => b.day === NE && b.match && [M.matches[b.match - 1].home, M.matches[b.match - 1].away].includes(t.id));
    assert.ok(ne.at(-1).to >= 840, t.code); if (t.code === 'VLA') assert.equal(ne[0].from, 630);
  }
});
test('První zápasy podle dojezdu: po Vlašim – Milevsko začíná nejdřív ten, kdo to má nejblíž', () => {
  const min = { SPA: 59, VES: 66, MBL: 87, FRY: 139 }; // minuty z Mapy klubů (ZS Vlašim, bez dopravy)
  const start = (c) => { const t = M.teams.find((x) => x.code === c).id; return M.matches.find((m) => m.home === t || m.away === t).id; };
  const order = Object.keys(min).sort((a, b) => min[a] - min[b]).map(start);
  assert.deepEqual(order, [2, 2, 3, 4]);
});
test('Vlašim je vždy domácí', () => { const v = M.teams.find((t) => t.code === 'VLA').id; assert.equal(M.matches.filter((m) => m.home === v).length, 5); });
test('15 zápasů, každá dvojice jednou, každý tým 5×, nikdo dvakrát po sobě', () => {
  assert.equal(M.matches.length, 15);
  assert.equal(new Set(M.matches.map((m) => [m.home, m.away].sort().join('-'))).size, 15);
  for (const t of M.teams) assert.equal(M.matches.filter((m) => m.home === t.id || m.away === t.id).length, 5);
  for (let i = 1; i < 15; i++) {
    const a = M.matches[i - 1], b = M.matches[i], day = (m) => M.blocks.find((x) => x.match === m.id).day;
    if (day(a) === day(b)) assert.ok(![a.home, a.away].some((x) => x === b.home || x === b.away), `zápasy ${a.id} a ${b.id}`);
  }
});
test('Bloky na sebe navazují, úprava ledu 15 minut, vyhlášení 16:40–17:00', () => {
  for (const d of [SO, NE]) { const B = M.blocks.filter((b) => b.day === d); for (let i = 1; i < B.length; i++) assert.equal(B[i].from, B[i - 1].to); }
  const ice = M.blocks.filter((b) => b.kind === 'ice');
  assert.equal(ice.length, 13); assert.ok(ice.every((b) => b.to - b.from === 15));
  const last = M.blocks.at(-1); assert.deepEqual([last.kind, last.day, last.from, last.to], ['ceremony', NE, 1000, 1020]);
});
test('Obědy nekolidují se zápasy, odstupy podle zadání', () => {
  const got = {};
  for (const l of M.lunches) for (const t of l.teams) { const g = lunchGaps(M.blocks, M.matches, t, l); assert.equal(g.collision, false); got[`${l.day === SO ? 'So' : 'Ne'} ${code(t)}`] = [g.before, g.after]; }
  assert.deepEqual(got, { 'So VLA': [40, 95], 'So FRY': [null, 95], 'So VES': [20, 115], 'So SPA': [20, 190], 'So MIL': [15, null], 'So MBL': [15, 50], 'Ne FRY': [25, 110], 'Ne MBL': [100, 110], 'Ne VLA': [20, 190], 'Ne SPA': [20, 115], 'Ne MIL': [15, 50], 'Ne VES': [15, 125] });
});
test('Letní čas: sobota 9:00 = 08:00 UTC, neděle 8:00 = 06:00 UTC', () => {
  assert.equal(pragueInstant(SO, 540).toISOString(), '2027-03-27T08:00:00.000Z');
  assert.equal(pragueInstant(NE, 480).toISOString(), '2027-03-28T06:00:00.000Z');
  assert.deepEqual(pragueParts(new Date('2027-03-28T06:00:00Z')), { day: NE, minute: 480 });
  assert.equal(pragueText(M.tournament.lunch.opensAt).toISOString(), '2027-02-28T23:00:00.000Z');
  assert.equal(pragueText(M.tournament.lunch.closesAt).toISOString(), '2027-03-17T23:00:00.000Z');
});
test('„Právě teď“ bere den i čas', () => {
  assert.equal(blockAt(M.blocks, { day: SO, minute: 540 }).match, 1);
  assert.equal(blockAt(M.blocks, { day: NE, minute: 540 }).kind, 'ice');
  assert.equal(blockAt(M.blocks, { day: '2027-03-26', minute: 540 }), null);
  assert.equal(blockAt(M.blocks, { day: SO, minute: 18 * 60 + 45 }), null);
  assert.equal(nextMatchBlock(M.blocks, { day: SO, minute: 19 * 60 }).match, 9);
  assert.equal(nextMatchBlock(M.blocks, { day: NE, minute: 990 }), null);
  assert.equal(showDstNotice([SO, NE], { day: SO, minute: 1140 }), true);
  assert.equal(showDstNotice([SO, NE], { day: SO, minute: 600 }), false);
  assert.equal(showDstNotice([SO, NE], { day: NE, minute: 600 }), false);
});
test('Devět restaurací s adresou a bezpečnými odkazy', () => {
  assert.equal(M.tips.length, 9);
  for (const t of M.tips) { assert.ok(t.title && t.address); assert.match(t.map, /^https:\/\//); if (t.web) assert.match(t.web, /^https:\/\//); }
});
test('Každý tým má obě loga', () => { for (const t of M.teams) for (const l of Object.values(t.logo)) assert.ok(existsSync(l), l); });
test('PDF ke stažení odpovídají aktuálním datům (jinak spusť scripts/tisk/vytvor.py)', () => {
  const h = createHash('sha256');
  for (const f of ['data/tymy.json', 'data/harmonogram.json', 'shared/ranking.js']) h.update(readFileSync(f));
  assert.equal(JSON.parse(readFileSync('web/ke-stazeni/otisk.json', 'utf8')).data, h.digest('hex'));
  for (const f of ['propozice', 'rozpis_zapasu']) assert.ok(existsSync(`web/ke-stazeni/Turnaj2017_${f}.pdf`));
});
test('Pauzy mezi zápasy: nejméně 90 minut, nejvýš 4 hodiny', () => {
  assert.deepEqual([45, 90, 165, 240].map(durationText), ['45 min', '1 h 30 min', '2 h 45 min', '4 h']);
  for (const t of M.teams) for (const d of [SO, NE]) {
    const B = M.blocks.filter((b) => { const m = b.day === d && b.match && M.matches.find((x) => x.id === b.match); return m && (m.home === t.id || m.away === t.id); });
    for (let i = 1; i < B.length; i++) { const p = B[i].from - B[i - 1].to; assert.ok(p >= 90 && p <= 240, `${t.code} ${d}: ${p}`); }
  }
});
test('Ubytování: 5 hostujících týmů, v repozitáři žádný skutečný kontakt supervizora', () => {
  assert.deepEqual(M.stays.map((s) => code(s.team)), ['MIL', 'VES', 'FRY', 'SPA', 'MBL']);
  const raw = JSON.parse(readFileSync('data/ubytovani.json', 'utf8'));
  assert.equal(M.staysSample, Boolean(raw._ukazka));
  for (const [k, v] of Object.entries(raw)) if (!k.startsWith('_')) {
    const { supervisor: S, ...rest } = v;
    for (const p of ['players', 'coaches', 'parents']) assert.ok(v.people[p] === null || (Number.isInteger(v.people[p]) && v.people[p] >= 0), `${k}: ${p}`);
    assert.doesNotMatch(JSON.stringify(rest), /@|(\d{3}\s?){3}/);
    // Supervizor smí být jen vymyšlený a jen v označené ukázce.
    if (S) { assert.ok(raw._ukazka); assert.match(S.phone, /^000 000 00\d$/); assert.match(S.email, /@example\.com$/); }
  }
});
test('Mapa klubů: každý tým turnaje má svůj klub na mapě (jinak doplň web/hokej-mapa/data/aliases.json)', () => {
  const html = readFileSync('web/hokej-mapa/index.html', 'utf8');
  const clubs = JSON.parse(html.match(/^const CLUBS=(\[.*\]);$/m)[1]);
  const alias = JSON.parse(readFileSync('web/hokej-mapa/data/aliases.json', 'utf8'));
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const found = M.teams.map((t) => { const c = clubs.find((x) => x.id === alias[t.name]) || clubs.find((x) => norm(x.n) === norm(t.name)); assert.ok(c, `${t.name} není na mapě klubů`); return c.id; });
  assert.equal(new Set(found).size, M.teams.length);
});
