// Migrace, práva a naplnění. exec(sql, params) je v CI pg, v testech PGlite.
import { readFileSync, readdirSync } from 'node:fs';
import { toMinutes } from '../shared/schedule.js';
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const json = (f) => JSON.parse(read(`data/${f}.json`));

async function tx(exec, fn) {
  await exec('BEGIN');
  try { await fn(); await exec('COMMIT'); } catch (e) { await exec('ROLLBACK'); throw e; }
}

export async function migrate(exec, log = console.log) {
  await exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await exec('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const f of readdirSync(new URL('db/migrations/', root)).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await tx(exec, async () => { await exec(read(`db/migrations/${f}`)); await exec('INSERT INTO schema_migrations (name) VALUES ($1)', [f]); });
    log(`✓ migrace ${f}`);
  }
  await exec(read('db/grants.sql'));
  log('✓ práva app_runtime');
}

/** Doplní jen chybějící řádky. Opakované spuštění nikdy nepřepíše výsledky ani úpravy z Adminu. */
export async function seed(exec, log = console.log) {
  const teams = json('tymy'), blocks = json('harmonogram'), lunches = json('obedy'), stays = json('ubytovani'), tips = json('tipy');
  const id = Object.fromEntries(teams.map((t) => [t.code, t.id]));
  await tx(exec, async () => {
    await exec('INSERT INTO tournament (id, stays_sample) VALUES (1, $1) ON CONFLICT DO NOTHING', [Boolean(stays._ukazka)]);
    const T = json('turnaj'), L = T.lunch;
    await exec('INSERT INTO lunch_setting (id, price, menu_sat, menu_sun, opens_at, closes_at, summary_to) VALUES (1,$1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [L.price, L.menu[T.days[0]], L.menu[T.days[1]], L.opensAt, L.closesAt, L.contact.email]);
    for (const t of teams) await exec('INSERT INTO team (id, code, short, name, line1, line2) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [t.id, t.code, t.short, t.name, t.lines[0], t.lines[1] || '']);
    for (const b of blocks) await exec('INSERT INTO block (id, day, start_min, end_min, kind, title, match_id, home_team, away_team) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
      [b.id, b.day, toMinutes(b.start), toMinutes(b.end), b.kind, b.title, b.match ?? null, id[b.home] ?? null, id[b.away] ?? null]);
    for (const l of lunches) await exec('INSERT INTO lunch_window (id, day, start_min, end_min, teams) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [l.id, l.day, toMinutes(l.start), toMinutes(l.end), l.teams.map((c) => id[c])]);
    for (const [code, s] of Object.entries(stays)) if (!code.startsWith('_')) {
      const S = s.supervisor || {}, p = s.people || {};
      await exec(`INSERT INTO stay (team_id, name, address, map, web, players, coaches, parents, supervisor_name, supervisor_phone, supervisor_email, supervisor_public)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`, [id[code], s.name, s.address, s.map, s.web, p.players ?? null, p.coaches ?? null, p.parents ?? null, S.name || '', S.phone || '', S.email || '', Boolean(S.name)]);
    }
    // Tipy jen do prázdné tabulky, jinak by se vracely i ty, které Marek smazal.
    if (Number((await exec('SELECT count(*) AS n FROM tip')).rows[0].n) === 0 && Number((await exec(`SELECT count(*) AS n FROM audit_log WHERE action LIKE 'tip.%'`)).rows[0].n) === 0)
      for (const [i, t] of tips.entries()) await exec('INSERT INTO tip (title, address, map, web, sort) VALUES ($1,$2,$3,$4,$5)', [t.title, t.address, t.map, t.web || '', i + 1]);
  });
  log(`✓ data: ${teams.length} týmů, ${blocks.length} bloků, ${lunches.length} obědových oken`);
}
