// Databáze a zápisy správce. PGlite = skutečný Postgres v paměti, server běží pod omezenou rolí app_runtime.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { migrate, seed } from '../db/apply.mjs';
import { loadModel } from '../scripts/model.mjs';
import { loadRaw, modelFromDb } from '../shared/db-model.js';
import { planShift } from '../shared/shift.js';
import * as A from '../worker/src/actions.js';

const file = (f) => JSON.parse(readFileSync(`data/${f}.json`, 'utf8'));
const statics = { tournament: file('turnaj'), streams: file('prenosy'), teamFiles: file('tymy') };
const SO = '2027-03-27', NE = '2027-03-28', who = 'test';
let db, q;
const exec = (sql, p) => (p ? db.query(sql, p) : db.exec(sql).then((r) => r.at(-1) || { rows: [] }));
const model = async () => modelFromDb(await loadRaw(q), statics);
const hm = (s) => { const [h, m] = s.split(':'); return h * 60 + +m; };
const fresh = async () => {
  db = new PGlite();
  await db.exec('CREATE ROLE app_runtime');
  await migrate(exec, () => {}); await seed(exec, () => {}); await seed(exec, () => {});
  await db.exec('SET ROLE app_runtime');
  q = async (s, p = []) => (await db.query(s, p)).rows;
};
before(fresh);

test('Databáze dá webu stejný model jako soubory', async () => {
  const a = await model(), b = loadModel();
  for (const k of ['blocks', 'matches', 'lunches', 'tournament', 'streams', 'table']) assert.deepEqual(a[k], b[k], k);
  assert.deepEqual(a.teams.map(({ logoUpload, ...t }) => t), b.teams);
  assert.deepEqual(a.stays, b.stays); assert.equal(a.staysSample, true);
  assert.deepEqual(a.tips.map(({ id, ...t }) => t), b.tips.map((t) => ({ title: t.title, address: t.address, map: t.map, web: t.web || '' })));
});
test('Server nesmí přidat správce ani mazat historii', async () => {
  await assert.rejects(q(`INSERT INTO admin_user (auth_user_id, email) VALUES ('x','x@x.cz')`), /permission denied/);
  await assert.rejects(q('DELETE FROM audit_log'), /permission denied/);
  await assert.rejects(q('DELETE FROM block'), /permission denied/);
});
test('Výsledky: třetiny, nájezdy, pojistky', async () => {
  await assert.rejects(A.savePeriod(q, 1, 2, { home: 1, away: 0 }, who), /Nejdřív zapiš 1/);
  await A.savePeriod(q, 1, 1, { home: 3, away: 3 }, who);
  let m = (await model()).matches.find((x) => x.id === 1);
  assert.deepEqual(m.periods, [{ home: 3, away: 3, shootout: null }]);
  await A.savePeriod(q, 1, 1, { home: 3, away: 3, shootout: 'away', known: { home: 3, away: 3 } }, who);
  await assert.rejects(A.savePeriod(q, 1, 1, { home: 4, away: 3, known: { home: 3, away: 3 } }, who), /mezitím/);
  await assert.rejects(A.savePeriod(q, 1, 2, { home: 4, away: 3, shootout: 'home' }, who), /po remíze/);
  await assert.rejects(A.savePeriod(q, 1, 2, { home: -1, away: 3 }, who), /0–99/);
  await A.savePeriod(q, 1, 2, { home: 0, away: 2, known: null }, who);
  const T = (await model()).table.rows; assert.equal(T[0].id, 2); assert.equal(T[0].points, 4); assert.equal(T.find((r) => r.id === 1).points, 1);
  await assert.rejects(A.deletePeriod(q, 1, 1, who), /2\. třetinu/);
  await A.deletePeriod(q, 1, 2, who); await A.deletePeriod(q, 1, 1, who);
  assert.equal((await model()).table.started, false);
});
test('Los jen pro nerozhodné týmy, ruční pořadí a návrat', async () => {
  await A.savePeriod(q, 1, 1, { home: 1, away: 0 }, who);
  await assert.rejects(A.setLots(q, { order: [1, 2] }, who), /nerozhodně/);
  await A.setLots(q, { order: [6, 5, 4, 3] }, who);
  assert.deepEqual((await model()).table.rows.map((r) => r.id), [1, 6, 5, 4, 3, 2]);
  await A.setManualOrder(q, { order: [3, 1, 2, 4, 5, 6] }, who); assert.equal((await model()).table.rows[0].id, 3);
  await assert.rejects(A.setManualOrder(q, { order: [3, 1] }, who), /každý tým/);
  await A.setManualOrder(q, { order: null }, who); await A.clearLots(q, who); await A.deletePeriod(q, 1, 1, who);
  assert.equal((await model()).table.manual, false);
});

const end = (at, mode) => ({ type: 'end', blockId: 1, at: hm(at), mode });
const span = (M, id) => { const b = M.blocks.find((x) => x.id === id); return [b.from, b.to]; };
test('Skončilo dřív, jen prodloužit další: zbytek dne i obědy stojí', () => {
  const M = loadModel(), P = planShift({ ...M, now: { day: SO, minute: hm('9:52') }, action: end('9:52', 'extend') });
  assert.deepEqual(P.changed, [1, 2]); assert.deepEqual(span(P, 2), [hm('9:52'), hm('10:15')]); assert.deepEqual(span(P, 3), span(M, 3)); assert.deepEqual(P.lunchIds, []);
});
test('Skončilo dřív, posunout vše: led zůstane 15 min, jen sobota, obědy také', () => {
  const M = loadModel(), P = planShift({ ...M, now: { day: SO, minute: hm('9:50') }, action: end('9:50', 'all') });
  assert.deepEqual(span(P, 2), [hm('9:50'), hm('10:05')]); assert.deepEqual(span(P, 3), [hm('10:05'), hm('11:05')]);
  assert.deepEqual(P.blocks.filter((b) => b.day === NE), M.blocks.filter((b) => b.day === NE));
  assert.deepEqual(P.lunchIds, [1, 2, 3]); assert.equal(P.lunchesMoved[0].from, hm('10:30'));
  assert.deepEqual(P.notYet.sort(), [3, 4, 5, 6]);
  for (let i = 1; i < P.blocks.length; i++) if (P.blocks[i].day === P.blocks[i - 1].day) assert.ok(P.blocks[i].from >= P.blocks[i - 1].to);
});
test('Skončilo později: posune se vše další, i když už úprava ledu podle plánu běží', () => {
  const M = loadModel(), now = { day: SO, minute: hm('10:12') }, P = planShift({ ...M, now, action: end('10:12', 'all') });
  assert.equal(P.delta, 12); assert.deepEqual(span(P, 2), [hm('10:12'), hm('10:27')]);
  assert.throws(() => planShift({ ...M, now, action: end('10:12', 'extend') }), /pozdějším/);
  assert.throws(() => planShift({ ...M, now, action: end('10:30', 'all') }), /budoucnosti/);
});
test('Obědy: bez posunu upozorní na souběh, krátký odstup hlásí jen pod 50 minut', () => {
  const M = loadModel(), now = { day: SO, minute: hm('9:00') };
  const P = planShift({ ...M, now, action: { type: 'shift', blockId: 3, minutes: 30 } });
  assert.ok(P.warnKept.some((w) => w.kind === 'clash')); assert.ok(!P.warnMoved.some((w) => w.kind === 'clash'));
  assert.deepEqual(planShift({ ...M, now, action: { type: 'shift', blockId: 15, minutes: 5 } }).warnKept, []);
  assert.ok(planShift({ ...M, now, action: { type: 'shift', blockId: 9, minutes: -0 + 5 } }).lunchIds.length === 0);
});
test('Ruční posun: nejde do minulosti ani přes předchozí blok', () => {
  const M = loadModel(), now = { day: SO, minute: hm('10:20') };
  assert.throws(() => planShift({ ...M, now, action: { type: 'shift', blockId: 3, minutes: 5 } }), /ještě nezačala/);
  assert.throws(() => planShift({ ...M, now, action: { type: 'shift', blockId: 5, minutes: -5 } }), /předchozí část/);
  assert.throws(() => planShift({ ...M, now, action: { type: 'shift', blockId: 5, minutes: 0 } }), /ne 0/);
});
test('Posun v databázi: dotaz na obědy, zápis, vrácení zpět', async () => {
  const now = { day: SO, minute: hm('9:50') }, base = await model(), action = end('9:50', 'all');
  await assert.rejects(A.applySchedule(q, { action }, who, now), /i obědy/);
  await assert.rejects(A.applySchedule(q, { action, moveLunches: true, expect: '[]' }, who, now), /mezitím/);
  await A.applySchedule(q, { action, moveLunches: true }, who, now);
  let M = await model(); assert.deepEqual(span(M, 3), [hm('10:05'), hm('11:05')]); assert.equal(M.lunches[0].from, hm('10:30'));
  const u = await A.undoInfo(q, now); assert.match(u.label, /dřív \(−10 min\)/);
  assert.equal(await A.undoInfo(q, { day: SO, minute: hm('10:05') }), null);
  await assert.rejects(A.undoSchedule(q, { id: u.id }, who, { day: SO, minute: hm('10:06') }), /už nejde/);
  await A.undoSchedule(q, { id: u.id }, who, now);
  M = await model(); assert.deepEqual(M.blocks, base.blocks); assert.deepEqual(M.lunches, base.lunches); assert.equal(await A.undoInfo(q, now), null);
});
test('Ubytování: kontaktní e-mail nikdy na web, supervizor jen se souhlasem, do historie jen že se změnil', async () => {
  const [s] = (await A.adminStays(q)).filter((x) => x.team_id === 2);
  await A.updateStay(q, 2, { ...s, players: '18', parents: '', contact_email: 'Tajny@Klub.cz', supervisor_name: 'Karel Tajný', supervisor_phone: '777 111 222', supervisor_public: false }, who);
  let M = await model(), st = M.stays.find((x) => x.team === 2);
  assert.deepEqual(st.people, { players: 18, coaches: 4, parents: null }); assert.equal(st.supervisor, null);
  assert.doesNotMatch(JSON.stringify(M), /tajny@klub|Karel Tajn|777 111/i);
  assert.doesNotMatch(JSON.stringify(await A.auditLog(q)), /tajny@klub|Karel Tajn|777 111/i);
  await A.updateStay(q, 2, { ...s, supervisor_public: true }, who);
  assert.equal((await model()).stays.find((x) => x.team === 2).supervisor.name, s.supervisor_name);
  await assert.rejects(A.updateStay(q, 2, { ...s, web: 'javascript:alert(1)' }, who), /https/);
  await assert.rejects(A.updateStay(q, 2, { ...s, players: 'x' }, who), /Hráči/);
});
test('Tipy a loga', async () => {
  const ids = async () => (await model()).tips.map((t) => t.id), a = await ids();
  await A.moveTip(q, a[1], -1, who); assert.deepEqual((await ids()).slice(0, 2), [a[1], a[0]]);
  await A.deleteTip(q, a[0], who); await db.exec('RESET ROLE'); await seed(exec, () => {}); await db.exec('SET ROLE app_runtime');
  assert.equal((await ids()).length, a.length - 1);
  const enc = (s) => new TextEncoder().encode(s);
  await A.saveLogo(q, 4, 'web', enc('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), who);
  assert.match((await model()).teams[3].logoUpload.web, /^\/api\/logo\/4\/web\?v=\d+$/);
  for (const x of ['<svg><script>1</script></svg>', '<svg onload="x"></svg>', '<svg><image href="https://x.cz/a.png"/></svg>', '<html></html>']) await assert.rejects(A.saveLogo(q, 4, 'web', enc(x), who));
  await A.resetLogo(q, 4, 'web', who); assert.deepEqual((await model()).teams[3].logoUpload, {});
});
