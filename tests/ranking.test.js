import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodPoints, standings, roundRobinPairs } from '../shared/ranking.js';

const P = (home, away, shootout = null) => ({ home, away, shootout });

test('Třetina: výhra 2, remíza 1+1, vítěz nájezdů +1', () => {
  assert.deepEqual(periodPoints(P(3, 1)), [2, 0]);
  assert.deepEqual(periodPoints(P(0, 2)), [0, 2]);
  assert.deepEqual(periodPoints(P(2, 2)), [1, 1]);
  assert.deepEqual(periodPoints(P(2, 2, 'home')), [2, 1]);
  assert.deepEqual(periodPoints(P(1, 1, 'away')), [1, 2]);
});

test('Každý s každým: 6 týmů = 15 dvojic, 8 týmů = 28', () => {
  assert.equal(roundRobinPairs([1, 2, 3, 4, 5, 6]).length, 15);
  assert.equal(roundRobinPairs([1, 2, 3, 4, 5, 6, 7, 8]).length, 28);
});

test('Tabulka: body, skóre bez gólů z nájezdů, pořadí', () => {
  const teams = [{ id: 1, sort: 1 }, { id: 2, sort: 2 }, { id: 3, sort: 3 }];
  const matches = [
    { id: 1, home: 1, away: 2, periods: [P(2, 1), P(1, 1, 'away')] }, // 1: 2+1=3, 2: 0+2=2
    { id: 2, home: 2, away: 3, periods: [P(3, 0), P(2, 0)] },          // 2: 4
    { id: 3, home: 3, away: 1, periods: [P(1, 0), P(0, 4)] },          // 3: 2, 1: 2
  ];
  const t = standings(teams, matches);
  assert.equal(t.finished, true);
  const r = Object.fromEntries(t.rows.map((x) => [x.id, x]));
  assert.equal(r[1].points, 5); assert.equal(r[2].points, 6); assert.equal(r[3].points, 2);
  assert.deepEqual(t.rows.map((x) => x.id), [2, 1, 3]);
  assert.equal(r[1].goalsFor, 7); assert.equal(r[1].goalsAgainst, 3);
  assert.equal(r[2].soWins, 1);
});

test('Rovnost bodů: rozhoduje vzájemný zápas', () => {
  const teams = [{ id: 1, sort: 1 }, { id: 2, sort: 2 }, { id: 3, sort: 3 }];
  const matches = [
    { id: 1, home: 1, away: 2, periods: [P(0, 1), P(0, 1)] },   // 2 bere 4
    { id: 2, home: 1, away: 3, periods: [P(9, 0), P(9, 0)] },   // 1 bere 4, velké skóre
    { id: 3, home: 2, away: 3, periods: [P(0, 1), P(0, 1)] },   // 3 bere 4
  ];
  // všichni 4 body; minitabulka všech tří = celé tabulce → rozhodne rozdíl skóre: 1 (+16), 2 (0), 3 (−16)
  assert.deepEqual(standings(teams, matches).rows.map((x) => x.id), [1, 2, 3]);
  const two = [{ id: 1, home: 1, away: 2, periods: [P(0, 1), P(5, 0)] }];
  const t2 = standings([{ id: 1 }, { id: 2 }], two);
  assert.deepEqual(t2.rows.map((x) => x.id), [1, 2]);
});

test('Bez výsledků: started = false, všichni 0 bodů', () => {
  const t = standings([{ id: 1 }, { id: 2 }], [{ id: 1, home: 1, away: 2, periods: [] }]);
  assert.equal(t.started, false);
  assert.equal(t.finished, false);
});
