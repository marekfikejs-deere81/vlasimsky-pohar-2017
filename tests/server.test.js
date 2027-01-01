// Databáze a zápisy správce. PGlite = skutečný Postgres v paměti, server běží pod omezenou rolí app_runtime.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { migrate, seed } from '../db/apply.mjs';
import { loadModel } from '../scripts/model.mjs';
import { loadRaw, modelFromDb } from '../shared/db-model.js';
import { planShift } from '../shared/shift.js';
import * as L from '../worker/src/lunch.js';
import * as P from '../worker/src/people.js';
import { processOutbox, route } from '../worker/src/mail.js';
import * as E from '../worker/src/extras.js';
import { stadiumMode, slides, slideAt } from '../shared/stadium.js';
import { MailError } from '../worker/src/gmail.js';
import { lunchPdf } from '../worker/src/pdf.js';
import { orderState, totalPrice, stampNow, deadlineText } from '../shared/orders.js';
import * as A from '../worker/src/actions.js';
import * as C from '../worker/src/scorer.js';

const file = (f) => JSON.parse(readFileSync(`data/${f}.json`, 'utf8'));
const statics = { tournament: file('turnaj'), streams: file('prenosy'), teamFiles: file('tymy'), url: 'https://example.com/' };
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
  assert.deepEqual(a.stays.map(({ canRequest, ...x }) => x), b.stays); assert.equal(a.staysSample, true);
  assert.deepEqual(a.tips.map(({ id, ...t }) => t), b.tips.map((t) => ({ title: t.title, address: t.address, map: t.map, web: t.web || '' })));
});
test('Server nesmí přidat správce ani mazat historii', async () => {
  await assert.rejects(q(`INSERT INTO admin_user (auth_user_id, email) VALUES ('x','x@x.cz')`), /permission denied/);
  await assert.rejects(q('DELETE FROM audit_log'), /permission denied/);
  await assert.rejects(q('DELETE FROM block'), /permission denied/);
});
test('Výsledky: poločasy, nájezdy, pojistky', async () => {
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
  await assert.rejects(A.deletePeriod(q, 1, 1, who), /2\. poločas/);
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
test('Ubytování: kontaktní osoba i supervizor na web jen se souhlasem, do historie jen že se změnil', async () => {
  const [s] = (await A.adminStays(q)).filter((x) => x.team_id === 2);
  await A.updateStay(q, 2, { ...s, players: '18', parents: '', contact_email: 'Tajny@Klub.cz', contact_name: 'Karel Tajný', contact_phone: '777 111 222', contact_public: false, supervisor_name: 'Karel Tajný', supervisor_phone: '777 111 222', supervisor_public: false }, who);
  let M = await model(), st = M.stays.find((x) => x.team === 2);
  assert.deepEqual(st.people, { players: 18, coaches: 4, parents: null }); assert.equal(st.supervisor, null);
  assert.doesNotMatch(JSON.stringify(M), /tajny@klub|Karel Tajn|777 111/i);
  assert.doesNotMatch(JSON.stringify(await A.auditLog(q)), /tajny@klub|Karel Tajn|777 111/i);
  await A.updateStay(q, 2, { ...s, supervisor_public: true }, who);
  assert.equal((await model()).stays.find((x) => x.team === 2).supervisor.name, s.supervisor_name);
  await A.updateStay(q, 2, { ...s, contact_name: 'Eva Klubová', contact_phone: '777 333 444', contact_email: 'eva@example.com', contact_public: true }, who);
  const { contact_name, contact_phone, contact_public, ...stary } = (await A.adminStays(q)).find((x) => x.team_id === 2);
  await A.updateStay(q, 2, stary, who); // starší Admin nová pole neposílá, nesmí je smazat
  M = await model(); assert.deepEqual(M.stays.find((x) => x.team === 2).contact, { name: 'Eva Klubová', phone: '777 333 444', email: 'eva@example.com' });
  assert.equal(M.stays.find((x) => x.team === 3).contact, null);
  await assert.rejects(A.updateStay(q, 2, { ...s, contact_phone: 'abc' }, who), /Telefon/);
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

const at = (s) => { const [day, t] = s.split('T'); return { day, minute: hm(t) }; };
const ORD = { sat_players: 17, sat_staff: 4, sun_players: 15, sun_staff: 0, email: 'tym@example.com' };
const mails = (like) => q('SELECT * FROM mail_outbox WHERE dedupe_key LIKE $1 ORDER BY id', [like]);
test('Objednávky: hranice 1. 3. 0:00 a 18. 3. 0:00 v pražském čase, jedno odeslání, dvojklik', async () => {
  const { links } = await L.makeLinks(q, {}, who); assert.equal(links.length, 6);
  const tok = (id) => links.find((l) => l.team === id).token, go = (id, t, rid = `pozadavek-${id}`) => L.submitOrder(q, tok(id), { ...ORD, requestId: rid }, at(t), statics);
  await assert.rejects(go(2, '2027-02-28T23:59'), /spustíme 1\. 3\. 2027/);
  await assert.rejects(go(2, '2027-03-18T0:00'), /uzavřené \(uzávěrka 17\. 3\. 2027 včetně/);
  const a = await go(2, '2027-03-01T0:00'); assert.equal(a.order.version, 1);
  assert.deepEqual(await go(2, '2027-03-01T0:01'), a); // stejný požadavek znovu
  await assert.rejects(go(2, '2027-03-01T0:02', 'jiny-pozadavek'), /už je odeslaná/);
  await go(3, '2027-03-17T23:59');
  await assert.rejects(L.submitOrder(q, 'aaaaaaaa', ORD, at('2027-03-05T10:00'), statics), /neplatí/);
  await assert.rejects(L.submitOrder(q, tok(4), { ...ORD, sat_staff: '', email: 'x', requestId: 'pozadavek-4' }, at('2027-03-05T10:00'), statics), (e) => Boolean(e.data.fields.sat_staff && e.data.fields.email));
  assert.equal(totalPrice(ORD, 170), 36 * 170);
  const [m] = await mails('order:2:%'); assert.equal(m.to_addr, 'tym@example.com'); assert.equal(m.cc_addr, 'marek.fikejs@gmail.com'); assert.match(m.body_text, /Cena: 36 × 170.Kč = 6.120.Kč/);
  assert.equal((await mails('order:2:%')).length, 1);
  const M = await model(); assert.deepEqual(M.orders[2], { [SO]: 21, [NE]: 15 }); assert.doesNotMatch(JSON.stringify(M), /tym@example/);
  assert.doesNotMatch(JSON.stringify(await A.auditLog(q)), /tym@example/);
  await L.makeLinks(q, { team: 2 }, who); await assert.rejects(L.orderView(q, tok(2), at('2027-03-05T10:00'), statics), /neplatí/);
  assert.equal((await L.orderView(q, tok(3), at('2027-03-05T10:00'), statics)).team.name, 'Lokomotiva Veselí nad Lužnicí');
});
test('Termíny sedí i přes letní čas (UTC okamžiky)', () => {
  const S = { opensAt: '2027-03-01T00:00', closesAt: '2027-03-18T00:00' }, s = (iso) => orderState(S, stampNow(new Date(iso)));
  assert.equal(s('2027-02-28T22:59:59Z'), 'before'); assert.equal(s('2027-02-28T23:00:00Z'), 'open'); assert.equal(s('2027-03-17T22:59:59Z'), 'open'); assert.equal(s('2027-03-17T23:00:00Z'), 'closed');
  assert.equal(stampNow(new Date('2027-03-28T06:00:00Z')), '2027-03-28T08:00'); assert.equal(deadlineText('2027-03-18T12:00'), '18. 3. 2027 v 12:00');
});
test('Správce: objednávka kdykoliv, ochrana verze, o změně ví původní i nový e-mail', async () => {
  await assert.rejects(L.adminSaveOrder(q, 2, { ...ORD, version: null }, who, statics), /mezitím/);
  await L.adminSaveOrder(q, 2, { ...ORD, sat_players: 18, email: 'novy@example.com', version: 1 }, who, statics);
  const m = (await mails('order:2:2'))[0]; assert.equal(m.to_addr, 'tym@example.com, novy@example.com'); assert.match(m.body_text, /Původně: 36 porcí/);
  await L.adminSaveOrder(q, 5, { ...ORD, email: '', version: null }, who, statics); assert.equal((await mails('order:5:1'))[0].to_addr, 'marek.fikejs@gmail.com');
  await L.deleteOrder(q, 5, who); await L.adminSaveOrder(q, 5, { ...ORD, version: null, notify: false }, who, statics); assert.equal((await mails('order:5:1')).length, 0);
  await assert.rejects(L.lunchSettings(q, { price: 170, opens_at: '2027-03-18T00:00', closes_at: '2027-03-01T00:00', summary_to: 'a@b.cz' }, who), /po spuštění/);
  await assert.rejects(L.lunchWindow(q, 1, { from: '9:30', to: '10:20' }, who, statics), /hraje zápas/);
  await L.lunchWindow(q, 1, { from: '10:45', to: '11:15' }, who, statics); await L.lunchWindow(q, 1, { from: '10:40', to: '11:10' }, who, statics);
});
test('Souhrny 15. 3. a 18. 3. v 8:00, každý jednou, s PDF', async () => {
  assert.deepEqual(L.summaryTimes('2027-03-18T00:00'), [{ stage: 'pre', at: '2027-03-15T08:00' }, { stage: 'final', at: '2027-03-18T08:00' }]);
  assert.equal(await L.queueDueSummary(q, at('2027-03-15T7:59'), statics), false);
  assert.equal(await L.queueDueSummary(q, at('2027-03-15T8:00'), statics), true); assert.equal(await L.queueDueSummary(q, at('2027-03-15T9:00'), statics), false);
  assert.equal(await L.queueDueSummary(q, at('2027-03-18T8:00'), statics), true);
  const m = await mails('summary:%'); assert.equal(m.length, 2); assert.match(m[0].body_text, /NEOBJEDNALI \(3\)/); assert.match(m[0].subject, /objednalo 3 z 6/);
  const pdf = await lunchPdf(await L.summaryData(q, statics), { regular: readFileSync('worker/fonts/DejaVuSans.ttf'), bold: readFileSync('worker/fonts/DejaVuSans-Bold.ttf') }, 'test'); assert.ok(pdf.length > 10000);
});
test('Změna počtu osob: jen přes kontakt, web se změní až po schválení', async () => {
  const D = '2027-03-10T10:00', o = { ...statics, link: (t) => `https://example.com/potvrzeni.html#${t}` }, c = { ...statics, adminUrl: 'https://example.com/admin', notify: 'marek.fikejs@gmail.com' }, v = { players: 18, coaches: 4, parents: 22 };
  const [s] = (await A.adminStays(q)).filter((x) => x.team_id === 3); await A.updateStay(q, 3, { ...s, contact_email: 'kontakt@example.com' }, who);
  const people = async () => (await model()).stays.find((x) => x.team === 3).people;
  assert.equal((await model()).stays.find((x) => x.team === 3).canRequest, true); assert.equal((await model()).stays.find((x) => x.team === 4).canRequest, false);
  await assert.rejects(P.requestChange(q, 4, v, at(D), o), /kontaktní osoba/); await assert.rejects(P.requestChange(q, 3, { players: 17, coaches: 4, parents: 20 }, at(D), o), /stejné/);
  await assert.rejects(P.requestChange(q, 3, v, at('2027-03-13T0:00'), o), /12\. 3\. 2027/);
  await P.requestChange(q, 3, v, at('2027-03-12T23:59'), o);
  let [m] = await mails('people:%:confirm'); assert.equal(m.to_addr, 'kontakt@example.com'); assert.equal((await A.auditLog(q)).some((r) => r.action.startsWith('people')), false); assert.equal((await P.adminRequests(q)).length, 0);
  const tok = m.body_text.match(/#([a-z2-9]{32})/)[1];
  assert.equal((await P.requestView(q, tok)).status, 'new'); await P.confirmRequest(q, tok, c); await P.confirmRequest(q, tok, c); // podruhé nevadí
  assert.equal((await mails('people:%:info')).length, 1); assert.equal((await people()).players, 17);
  const [r] = await P.adminRequests(q); await P.decide(q, r.id, { approve: true, ...v, parents: 21 }, who, statics); assert.deepEqual(await people(), { players: 18, coaches: 4, parents: 21 });
  assert.match((await mails('people:%:done'))[0].body_text, /Hráči: 18\nTrenéři: 4\nRodiče: 21\nCelkem: 43/);
  await assert.rejects(P.decide(q, r.id, { approve: true, ...v }, who, statics), /vyřízená/);
  await P.requestChange(q, 3, { ...v, players: 30 }, at(D), o); m = (await mails('people:%:confirm')).at(-1); await P.confirmRequest(q, m.body_text.match(/#([a-z2-9]{32})/)[1], c);
  const [r2] = await P.adminRequests(q); await assert.rejects(P.decide(q, r2.id, { approve: false, reason: '' }, who, statics), /Důvod/);
  await P.decide(q, r2.id, { approve: false, reason: 'Hotel je plný.' }, who, statics); assert.equal((await people()).players, 18); assert.match((await mails('people:%:done')).at(-1).body_text, /Důvod: Hotel je plný\./);
  for (let i = 0; i < 3; i++) await P.requestChange(q, 3, { ...v, players: 40 + i }, at(D), o);
  await assert.rejects(P.requestChange(q, 3, { ...v, players: 50 }, at(D), o), /tři žádosti/);
});
test('Pošta: v testu jde vše jen Markovi, chyby se opakují, nejasné se neposílá dvakrát', async () => {
  const env = { OWNER_EMAIL: 'marek.fikejs@gmail.com', MAIL_MODE: 'test' }, sent = [];
  assert.equal(route({ ...env, MAIL_MODE: 'live' }, { to_addr: 'a@b.cz' }).to, 'a@b.cz');
  await q(`UPDATE mail_outbox SET status = 'sent'`); await L.enqueue(q, 'x', 'x1', 'cizi@example.com', 'kopie@example.com', { subject: 'S', body: 'B' });
  await processOutbox(q, env, async () => { throw new MailError('retry', 'limit'); }); let [m] = await mails('x1'); assert.equal(m.status, 'pending');
  await q(`UPDATE mail_outbox SET next_attempt_at = now()`); await processOutbox(q, env, async (x) => { sent.push(x); return 'id'; }); [m] = await mails('x1'); assert.equal(m.status, 'sent');
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'marek.fikejs@gmail.com'); assert.equal(sent[0].cc, null); assert.match(sent[0].body, /šlo na: cizi@example\.com, kopie kopie@/);
  await L.enqueue(q, 'x', 'x2', 'a@b.cz', null, { subject: 'S', body: 'B' }); await processOutbox(q, env, async () => { throw new Error('spadlo'); }); [m] = await mails('x2'); assert.equal(m.status, 'unknown');
  assert.equal(await processOutbox(q, env, async () => 'id'), 0);
  await q('SELECT smazat_emaily()'); assert.equal((await mails('x1'))[0].to_addr, 'cizi@example.com'); // před 30. 6. 2027 nic nemaže
});

test('Stadion: režimy podle času, snímky vždy navážou, bez sponzorů nikdy prázdno', () => {
  const M = loadModel(), mode = (t) => stadiumMode(M, at(t)).mode;
  assert.deepEqual(['2027-03-26T20:00', `${SO}T7:00`, `${SO}T9:00`, `${SO}T10:00`, `${SO}T10:15`, `${SO}T18:44`, `${SO}T18:45`, `${SO}T23:59`, `${NE}T7:59`, `${NE}T8:00`, `${NE}T16:35`, `${NE}T16:50`, `${NE}T17:00`, '2027-03-29T9:00'].map(mode),
    ['before', 'before', 'match', 'ice', 'match', 'match', 'evening', 'evening', 'before', 'match', 'awards', 'awards', 'end', 'end']);
  assert.equal(stadiumMode(M, at(`${SO}T19:00`)).next.from, 480);
  assert.deepEqual(slides(M, 'before').map((s) => s.type), ['qr']);
  const S = { ...M, sponsors: [{ id: 1 }, { id: 2 }] }; assert.deepEqual(slides(S, 'before').map((s) => s.type), ['qr', 'sponsor', 'sponsor']);
  assert.deepEqual(slides(S, 'ice').map((s) => s.type), ['qr', 'cross', 'table', 'sponsor', 'sponsor']);
  assert.deepEqual(slides({ ...S, sponsors: [], stadium: { before: { qr: 0, sponsors: 5 }, ice: { qr: 0, cross: 0, table: 0, sponsors: 5 } } }, 'ice').map((s) => s.type), ['qr']);
  const L = slides(S, 'before'); assert.equal(slideAt(L, 36 * 100 + 19).type, 'qr'); assert.equal(slideAt(L, 36 * 100 + 20).sponsor.id, 1); assert.equal(slideAt(L, 36 * 100 + 35).sponsor.id, 2);
});
test('Sponzoři, délky snímků, přenosy, propozice, návštěvnost', async () => {
  const png = new Uint8Array(readFileSync('loga/web/SPA.png')), enc = (s) => new TextEncoder().encode(s);
  assert.deepEqual((await model()).sponsors, []);
  const a = await E.addSponsor(q, png, 'První', who), b = await E.addSponsor(q, png, 'Druhý', who); await E.moveSponsor(q, b.id, -1, who);
  await E.updateSponsor(q, a.id, { name: 'První s.r.o.', url: 'https://example.com' }, who); await E.sponsorLogo(q, a.id, true, png, who);
  const M = await model(); assert.deepEqual(M.sponsors.map((s) => s.name), ['Druhý', 'První s.r.o.']); assert.match(M.sponsors[1].led, /\/led\?v=/); assert.doesNotMatch(M.sponsors[0].led, /\/led/);
  await assert.rejects(E.addSponsor(q, enc('<html>'), 'X', who), /PNG/); await assert.rejects(E.updateSponsor(q, a.id, { name: 'X', url: 'javascript:1' }, who), /https/);
  await E.stadiumSettings(q, { before_qr: 10, before_sponsors: '5', ice_qr: 0, ice_cross: 20, ice_table: 20, ice_sponsors: 5 }, who); assert.equal((await model()).stadium.before.qr, 10);
  await E.setStreams(q, { vychozi: 'https://example.com/a', zapasy_3: 'https://example.com/3' }, who); assert.equal((await model()).streams.zapasy[3], 'https://example.com/3');
  await assert.rejects(E.savePropozice(q, enc('nic'), who), /není PDF/); await E.savePropozice(q, enc('%PDF-1.7'), who); assert.match((await model()).propozice, /propozice\.pdf\?v=/); await E.resetPropozice(q, who); assert.equal((await model()).propozice, null);
  await E.countVisit(q, SO, 'qr'); await E.countVisit(q, SO, 'qr'); assert.equal((await E.visits(q))[0].n, 2);
});

test('Časomíra: odkaz pro jedno zařízení, živé góly, zamčené poločasy a zápasy', async () => {
  await fresh();
  const A1 = 'a'.repeat(32), B1 = 'b'.repeat(32); let n = 0, now = { day: SO, minute: hm('8:50') };
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const { token } = await C.newLink(q, who);
  await assert.rejects(C.state(q, A1, now), /nemá přístup/);
  await assert.rejects(C.pair(q, { token: 'zzzzzzzzzzzz', device: A1 }, now), /neplatí/);
  assert.equal((await C.pair(q, { token, device: A1, name: 'iPad' }, now)).match.id, 1);
  assert.equal((await C.pair(q, { token, device: A1 }, now)).match.id, 1, 'stejné zařízení smí znovu');
  await assert.rejects(C.pair(q, { token, device: B1 }, now), /jiné zařízení/);
  const o = (type, match, no, x = {}) => C.op(q, A1, { id: id(), type, match, no, ...x }, now);
  await assert.rejects(o('goal', 1, 1, { side: 'home', delta: 1 }), /není rozehraný/);
  await assert.rejects(o('start', 2, 1), /uzavřený/, 'jiný než aktuální zápas');
  await assert.rejects(o('start', 1, 2), /1\. poločas/);
  await o('start', 1, 1);
  const g = { id: id(), type: 'goal', match: 1, no: 1, side: 'home', delta: 1 };
  await C.op(q, A1, g, now); await C.op(q, A1, g, now);
  let M = await model(), m = M.matches.find((x) => x.id === 1);
  assert.deepEqual(m.periods, [{ home: 1, away: 0, shootout: null, live: true }], 'opakované odeslání gól nepřidá');
  assert.equal(M.table.rows[0].id, 1); assert.equal(M.table.rows[0].points, 2, 'pořadí se počítá hned');
  await o('goal', 1, 1, { side: 'away', delta: 1 }); await o('goal', 1, 1, { side: 'home', delta: -1 }); await o('goal', 1, 1, { side: 'home', delta: -1 });
  await assert.rejects(o('end', 1, 1, { home: 1, away: 1 }), /upravil pořadatel na 0:1/);
  // Oprava v Adminu rozehraný poločas neukončí.
  await A.savePeriod(q, 1, 1, { home: 1, away: 1, known: { home: 0, away: 1 } }, who);
  assert.equal((await model()).matches[0].periods[0].live, true);
  await assert.rejects(A.savePeriod(q, 1, 1, { home: 1, away: 1, shootout: 'home' }, who), /po ukončení/);
  await assert.rejects(o('shootout', 1, 1, { winner: 'home' }), /Nájezdy/);
  await o('end', 1, 1, { home: 1, away: 1 });
  await assert.rejects(o('goal', 1, 1, { side: 'home', delta: 1 }), /uložený/);
  await o('shootout', 1, 1, { winner: 'away' });
  await assert.rejects(o('shootout', 1, 1, { winner: 'home' }), /nejdou/);
  await o('start', 1, 2); await o('goal', 1, 2, { side: 'home', delta: 1 });
  let v = await o('end', 1, 2, { home: 1, away: 0 }); assert.equal(v.match, null, 'další zápas ještě nemá čas'); assert.equal(v.next.id, 2);
  await assert.rejects(o('start', 2, 1), /podle rozpisu/);
  now.minute = hm('10:00'); assert.equal((await C.state(q, A1, now)).match.id, 2, '15 minut před začátkem jde otevřít');
  await assert.rejects(o('goal', 1, 2, { side: 'home', delta: 1 }), /uzavřený/);
  // Admin smaže poločas a vrátí zápas časomíře; bez vrácení se k němu zařízení nedostane.
  await A.deletePeriod(q, 1, 2, who); assert.equal((await C.state(q, A1, now)).match.id, 2);
  await C.giveBack(q, 1, who, now); assert.equal((await C.state(q, A1, now)).match.id, 1);
  await o('start', 1, 2); await o('end', 1, 2, { home: 0, away: 0 });
  assert.equal((await C.state(q, A1, now)).match.id, 1, 'čeká na nájezdy'); assert.equal((await o('close', 1, 2)).match.id, 2);
  await A.savePeriod(q, 1, 2, { home: 0, away: 0, shootout: 'home' }, who);
  await assert.rejects(C.giveBack(q, 1, who, now), /kompletní/); assert.deepEqual((await C.adminInfo(q)).done, [1], 'neúspěch nic nezmění');
  // Zápis z výpadku internetu platí časem klepnutí, ne odeslání.
  now.minute = hm('12:20'); await assert.rejects(o('start', 2, 1), /podle rozpisu/); await o('start', 2, 1, { age: 7200 }); await A.deletePeriod(q, 2, 1, who); now.minute = hm('10:20');
  // Pořadatel ukončí poločas za časomíru.
  await o('start', 2, 1); await A.savePeriod(q, 2, 1, { home: 0, away: 0, finish: true }, who);
  assert.equal((await model()).matches.find((x) => x.id === 2).periods[0].live, undefined);
  // Nový odkaz vypne staré zařízení, zápisy zůstanou.
  const next = await C.newLink(q, who);
  await assert.rejects(o('start', 2, 2), /nemá přístup/); await assert.rejects(C.pair(q, { token, device: B1 }, now), /neplatí/);
  assert.equal((await C.pair(q, { token: next.token, device: B1 }, now)).match.id, 2);
  await C.revoke(q, who); await assert.rejects(C.state(q, B1, now), /nemá přístup/); assert.equal((await C.adminInfo(q)).link, null);
});
test('Stadion během živého poločasu ukazuje zápas, i když se program zpozdil', () => {
  const M = loadModel(); M.matches[0].periods = [{ home: 1, away: 0, shootout: null }, { home: 0, away: 0, shootout: null, live: true }];
  const X = stadiumMode(M, { day: SO, minute: hm('10:05') }); assert.equal(X.mode, 'match'); assert.equal(X.block.match, 1); assert.equal(X.next.match, 2);
  assert.equal(stadiumMode(M, { day: SO, minute: hm('20:00') }).mode, 'evening', 'zapomenutý poločas obrazovku nezablokuje');
});
