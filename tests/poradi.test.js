import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodPoints, awaitsShootout, rank, applyManualOrder, tieNotes, TIE_CRITERIA } from '../shared/ranking.js';
import { PROPOZICE } from '../shared/propozice.js';

const p = (home, away, shootout = null) => ({ home, away, shootout });
const g = (home, away, ...periods) => ({ home, away, periods });
const order = (r) => r.rows.map((x) => `${x.rank}${x.id}`).join(' ');

test('Body poločasu: 2:0, nájezdy 2:1, bez nájezdů 1:1 a čeká', () => {
  assert.deepEqual(periodPoints(p(3, 1)), [2, 0]);
  assert.deepEqual(periodPoints(p(2, 2, 'home')), [2, 1]);
  assert.deepEqual(periodPoints(p(2, 2, 'away')), [1, 2]);
  assert.deepEqual(periodPoints(p(2, 2)), [1, 1]);
  assert.equal(awaitsShootout(p(2, 2)), true);
  assert.equal(awaitsShootout(p(2, 2, 'home')), false);
});
test('Nájezdy nejdou do skóre, nezapsaný poločas není 0:0', () => {
  const r = rank(['A', 'B'], [g('A', 'B', p(2, 2, 'home'))]);
  assert.deepEqual([r.rows[0].id, r.rows[0].goalsFor, r.rows[0].periods, r.rows[0].draws, r.rows[0].shootoutWins, r.rows[0].points], ['A', 2, 1, 1, 1, 2]);
  assert.equal(r.finished, false);
  assert.equal(rank(['A', 'B'], [g('A', 'B', p(1, 0), p(1, 1))]).finished, false, 'chybí nájezdy');
  assert.equal(rank(['A', 'B'], [g('A', 'B', p(1, 0), p(1, 1, 'away'))]).finished, true);
});
test('Shoda dvou: vzájemné body, včetně bodu z nájezdů, mají přednost před skóre', () => {
  // A i B mají 4 body; vzájemný poločas 1:1, nájezdy vyhrál B. A má lepší celkové skóre.
  const r = rank(['A', 'B', 'C'], [g('A', 'B', p(1, 1, 'away')), g('A', 'C', p(9, 0), p(1, 1)), g('B', 'C', p(1, 0), p(0, 1))]);
  assert.deepEqual(r.rows.filter((x) => x.id !== 'C').map((x) => [x.id, x.points]), [['B', 4], ['A', 4]]);
});
test('Shoda dvou: rozdíl vzájemný, pak celkový, pak vstřelené', () => {
  assert.equal(order(rank(['A', 'B'], [g('A', 'B', p(1, 0), p(0, 3))])), '1B 2A');
  assert.equal(order(rank(['A', 'B', 'C', 'D'], [g('A', 'C', p(1, 0)), g('B', 'D', p(4, 0))])).slice(0, 5), '1B 2A');
  assert.equal(order(rank(['A', 'B', 'C', 'D'], [g('A', 'C', p(1, 0)), g('B', 'D', p(4, 3))])).slice(0, 5), '1B 2A');
});
test('Shoda tří: po oddělení jednoho se zbylí dva posoudí znovu od vzájemných bodů', () => {
  // A>B, B>C, C>A po 2 bodech; vzájemný rozdíl C +2, A +1, B −3
  const r = rank(['A', 'B', 'C'], [g('A', 'B', p(4, 0)), g('B', 'C', p(1, 0)), g('C', 'A', p(3, 0))]);
  assert.deepEqual(r.rows.map((x) => x.id), ['C', 'A', 'B']);
  // vzájemný rozdíl A +2, B −1, C −1 → A první; B a C znovu: B vyhrálo vzájemný zápas
  const s = rank(['C', 'B', 'A'], [g('A', 'B', p(3, 0)), g('B', 'C', p(2, 0)), g('C', 'A', p(1, 0))]);
  assert.deepEqual(s.rows.map((x) => x.id), ['A', 'B', 'C']);
});
test('Úplná shoda čtyř týmů: společná příčka, los, neúplný los, ruční pořadí', () => {
  const ids = ['A', 'B', 'C', 'D'], games = [g('A', 'B', p(1, 1)), g('C', 'D', p(1, 1))];
  assert.equal(order(rank(ids, games)), '1A 1B 1C 1D');
  assert.equal(order(rank(ids, games, { A: 4, B: 3, C: 2, D: 1 })), '1D 2C 3B 4A');
  assert.equal(order(rank(ids, games, { A: 1 })), '1A 1B 1C 1D');
  assert.deepEqual(applyManualOrder(rank(ids, games).rows, ['C', 'A', 'D', 'B']).map((r) => r.id + r.rank), ['C1', 'A2', 'D3', 'B4']);
  assert.throws(() => applyManualOrder(rank(ids, games).rows, ['C', 'C', 'D', 'B']));
});
test('Propozice uvádějí stejná kritéria jako výpočet', () => {
  assert.deepEqual(PROPOZICE.find((s) => s.ordered).ordered, [...TIE_CRITERIA.map((c) => c.text), 'los pořadatele']);
});

test('Vysvětlení shody pod tabulkou odpovídá kritériu, které rozhodlo', () => {
  const n = (ids, games, lots) => tieNotes({ ...rank(ids, games, lots), manual: false }, (x) => x);
  assert.deepEqual(n(['A', 'B'], []), [], 'před turnajem nic');
  assert.deepEqual(n(['A', 'B'], [g('A', 'B', p(1, 0))]), [], 'bez shody nic');
  assert.deepEqual(n(['M', 'S', 'X'], [g('S', 'M', p(4, 2), p(3, 1)), g('M', 'X', p(1, 0), p(1, 0))]), ['Shoda na 4 b., pořadí podle bodů ze vzájemných zápasů: S 4, M 0.']);
  assert.deepEqual(n(['A', 'B'], [g('A', 'B', p(1, 0), p(0, 3))]), ['Shoda na 2 b., pořadí podle rozdílu branek ze vzájemných zápasů: B +2, A −2.']);
  assert.deepEqual(n(['A', 'B', 'C', 'D'], [g('A', 'C', p(1, 0))]), [], 'týmy, které ještě nehrály, se nevysvětlují');
  const draw = [g('A', 'B', p(1, 1), p(1, 1))], even = [g('A', 'B', p(1, 0), p(0, 1))];
  assert.match(n(['A', 'B'], draw)[0], /Rozhodnou další zápasy/);
  assert.match(n(['A', 'B'], even)[0], /O pořadí rozhodne los pořadatele/);
  assert.deepEqual(n(['A', 'B'], even, { A: 2, B: 1 }), ['Shoda na 2 b., rozhodl los pořadatele: B, A.']);
  assert.deepEqual(tieNotes({ ...rank(['A', 'B'], even), manual: true }, (x) => x), [], 'ruční pořadí');
  // Tři týmy: první kritérium oddělí jeden, zbylé dva mají vlastní řádek.
  const three = n(['A', 'B', 'C', 'D'], [g('A', 'B', p(1, 0), p(1, 0)), g('A', 'C', p(1, 0), p(1, 0)), g('B', 'C', p(2, 0), p(0, 1)), g('B', 'D', p(1, 0)), g('C', 'D', p(1, 0))]);
  assert.equal(three.length, 1);
  assert.match(three[0], /Shoda na 4 b.*B \+1, C −1/);
});
