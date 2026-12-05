import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { migrate, seed } from '../db/apply.mjs';
import { validateOrder, confirmationMail, lunchPrice, stayPrice, portions } from '../shared/orders.js';
import { hashToken, isTokenShape, newToken, teamOrderView, submitTeamOrder, adminSaveOrder, adminGenerateLinks, adminListOrders, adminSettings } from '../worker/src/orders.js';
import { addTeam, deleteTeam, savePeriod } from '../worker/src/admin.js';
import { loadPublicRaw } from '../worker/src/queries.js';
import { buildPublicModel } from '../shared/public-model.js';

const BEFORE = '2027-03-13T22:59:00Z';
const AFTER = '2027-03-13T23:00:00Z'; // 14. 3. 00:00 Praha (výchozí uzávěrka 13. 3. včetně)

async function setup() {
  const db = new PGlite();
  const exec = (sql, params) => (params ? db.query(sql, params) : db.exec(sql).then((r) => r.at(-1) || { rows: [] }));
  await migrate(exec, () => {});
  await seed(exec, () => {});
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const links = await adminGenerateLinks(q, null, 'admin:test', '2027-01-15T10:00:00Z');
  return { q, exec, links, hash: (i) => hashToken(links[i].token) };
}

const base = { lunchSatPlayers: 14, lunchSatStaff: 3, lunchSunPlayers: 14, lunchSunStaff: 3, stay: true, friPlayers: 0, friAdults: 0, satPlayers: 14, satAdults: 4, email: 'trener@example.cz' };
const P = { lunchPlayer: 140, lunchStaff: 150, stayPlayer: 500, stayAdult: 700 };

test('Validace: obědy, ubytování, „nemáme zájem“', () => {
  assert.deepEqual(validateOrder(base).errors, {});
  assert.ok(validateOrder({ ...base, lunchSatPlayers: -1 }).errors.lunchSatPlayers);
  assert.ok(validateOrder({ ...base, stay: undefined }).errors.stay);
  assert.ok(validateOrder({ ...base, satPlayers: 0, satAdults: 0 }).errors.stay, 'zájem bez počtů');
  const no = validateOrder({ ...base, stay: false, satPlayers: 9 });
  assert.deepEqual(no.errors, {});
  assert.equal(no.value.satPlayers, 0, 'bez zájmu se noci nulují');
  assert.ok(validateOrder({ ...base, email: 'x' }).errors.email);
});

test('Ceny a e-mail', () => {
  assert.equal(portions(base), 34);
  assert.equal(lunchPrice(base, P), 28 * 140 + 6 * 150);
  assert.equal(stayPrice(base, P), 14 * 500 + 4 * 700);
  const m = confirmationMail({ ...base, label: 'HC Milevsko 1934', version: 1 }, { name: 'Vlašimský pohár 2017', prices: { ...P, stayPlayer: 0, stayAdult: 0 }, menu: '', stayNote: '', organizer: 'X', web: 'w' });
  assert.match(m.subject, /^Objednávka obědů a ubytování – HC Milevsko 1934/);
  assert.match(m.body, /cenu upřesní pořadatel/);
  const m2 = confirmationMail({ ...base, stay: false, label: 'T', version: 1 }, { name: 'N', prices: P, menu: '', stayNote: '', organizer: 'X', web: 'w' });
  assert.match(m2.body, /O ubytování nemáme zájem/);
});

test('Tokeny', () => {
  for (let i = 0; i < 50; i++) assert.ok(isTokenShape(newToken()));
});

test('Seed: Vlašim a Milevsko, odkazy pro oba', async () => {
  const { q, links } = await setup();
  assert.deepEqual(links.map((l) => l.name), ['HC Rytíři Vlašim', 'HC Milevsko 1934']);
  const M = buildPublicModel(await loadPublicRaw(q));
  assert.equal(M.teams.length, 2);
  assert.equal(M.tournament.dayFrom, '2027-03-27');
  assert.equal(M.tournament.deadline, '2027-03-13T23:00:00Z');
});

test('Tým objedná jednou, odeslání je idempotentní, po uzávěrce zavřeno', async () => {
  const { q, hash } = await setup();
  const h = await hash(1);
  const v = await teamOrderView(q, h, BEFORE);
  assert.equal(v.order, null); assert.equal(v.closed, false); assert.equal(v.team.name, 'HC Milevsko 1934');
  const r1 = await submitTeamOrder(q, h, base, 'idem-key-001', BEFORE);
  const r2 = await submitTeamOrder(q, h, base, 'idem-key-001', BEFORE);
  assert.deepEqual(r1, r2);
  await assert.rejects(submitTeamOrder(q, h, base, 'idem-key-002', BEFORE), { status: 409 });
  const mails = await q(`SELECT to_addr, cc_addr, subject FROM mail_outbox`);
  assert.equal(mails.length, 1); assert.equal(mails[0].cc_addr, 'michal.holes@hcvlasim.cz');
  const h0 = await hash(0);
  await assert.rejects(submitTeamOrder(q, h0, { ...base, stay: false }, 'idem-key-003', AFTER), { status: 403 });
  const ok = await submitTeamOrder(q, h0, { ...base, stay: false }, 'idem-key-004', BEFORE);
  assert.equal(ok.order.stay, false); assert.equal(ok.order.satPlayers, 0);
  const M = buildPublicModel(await loadPublicRaw(q));
  assert.deepEqual(M.orders.map((o) => [o.ordered, o.stay]), [[true, false], [true, true]]);
  assert.ok(!JSON.stringify(M).includes('trener@example.cz'), 've veřejném modelu není e-mail');
});

test('Neplatný nebo zneplatněný odkaz → 404', async () => {
  const { q, links } = await setup();
  await assert.rejects(teamOrderView(q, await hashToken('zzzzzz'), BEFORE), { status: 404 });
  const old = await hashToken(links[0].token);
  await adminGenerateLinks(q, [links[0].teamId], 'admin:test', BEFORE);
  await assert.rejects(teamOrderView(q, old, BEFORE), { status: 404 });
});

test('Správce: změna s verzí, e-mail změny, souběh → 409', async () => {
  const { q, hash, links } = await setup();
  await submitTeamOrder(q, await hash(1), base, 'idem-key-010', BEFORE);
  const id = links[1].teamId;
  await assert.rejects(adminSaveOrder(q, id, { ...base, version: null }, 'admin:t', AFTER), { status: 409 });
  const r = await adminSaveOrder(q, id, { ...base, satAdults: 5, version: 1 }, 'admin:t', AFTER);
  assert.equal(r.order.version, 2);
  const [m] = await q(`SELECT subject, body_text FROM mail_outbox WHERE dedupe_key = $1`, [`order:${id}:v2`]);
  assert.match(m.subject, /^Změna objednávky/);
  assert.match(m.body_text, /PŮVODNÍ OBJEDNÁVKA/);
  const list = await adminListOrders(q);
  assert.equal(list.find((x) => x.teamId === id).order.satAdults, 5);
});

test('Nastavení: ceny a uzávěrka (konec dne v Praze)', async () => {
  const { q } = await setup();
  await adminSettings(q, { lunchPlayer: 150, lunchStaff: 160, stayPlayer: 450, stayAdult: 650, menu: 'Řízek', stayNote: 'Sporthotel', deadline: '2027-03-10' }, 'admin:t');
  const M = buildPublicModel(await loadPublicRaw(q));
  assert.deepEqual(M.tournament.prices, { lunchPlayer: 150, lunchStaff: 160, stayPlayer: 450, stayAdult: 650 });
  assert.equal(M.tournament.deadline, '2027-03-10T23:00:00Z');
  await assert.rejects(adminSettings(q, { lunchPlayer: 0, lunchStaff: 1, stayPlayer: 0, stayAdult: 0, deadline: '2027-03-10' }, 'a'), { status: 422 });
});

test('Týmy: přidání do 8, smazání jen bez objednávky; výsledky do tabulky', async () => {
  const { q, hash } = await setup();
  for (const [code, name] of [['TAB', 'HC Tábor'], ['PIS', 'IHC Písek'], ['BEN', 'HC Lev Benešov'], ['KOL', 'SC Kolín'], ['SED', 'Tatran Sedlčany'], ['PRI', 'HC Příbram']]) {
    await addTeam(q, { code, name }, 'admin:t');
  }
  await assert.rejects(addTeam(q, { code: 'XXX', name: 'Devátý' }, 'admin:t'), { status: 409 });
  await assert.rejects(addTeam(q, { code: 'tab', name: 'x' }, 'admin:t'), { status: 422 });
  await submitTeamOrder(q, await hash(1), base, 'idem-key-020', BEFORE);
  const M = buildPublicModel(await loadPublicRaw(q));
  const mil = M.teams.find((t) => t.code === 'MIL'), pri = M.teams.find((t) => t.code === 'PRI');
  await assert.rejects(deleteTeam(q, mil.id, 'admin:t'), { status: 409 });
  await deleteTeam(q, pri.id, 'admin:t');
  // rozpis + výsledek
  await q(`INSERT INTO block (id, tournament_id, day, start_min, end_min, title) VALUES (1, 'vlasimsky-pohar-2027', '2027-03-27', 480, 530, 'Zápas')`);
  await q(`INSERT INTO match (id, block_id, home_team, away_team) VALUES (1, 1, $1, $2)`, [M.teams[0].id, mil.id]);
  await savePeriod(q, 1, 1, { home: 2, away: 2, shootout: 'away' }, 'admin:t');
  await assert.rejects(savePeriod(q, 1, 2, { home: 1, away: 1 }, 'admin:t'), { status: 422 });
  await savePeriod(q, 1, 2, { home: 3, away: 0 }, 'admin:t');
  const M2 = buildPublicModel(await loadPublicRaw(q));
  const row = (id) => M2.table.rows.find((r) => r.id === id);
  assert.equal(row(M.teams[0].id).points, 3);
  assert.equal(row(mil.id).points, 2);
  assert.equal(M2.blocks[0].match, 1);
});
