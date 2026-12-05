// Migrace, granty a seed. Funkce dostávají `exec(sql, params)` – v CI je to pg, v testech PGlite.
import { readFileSync, readdirSync } from 'node:fs';
import { toMinutes } from '../shared/schedule.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const json = (p) => JSON.parse(read(p));

export async function migrate(exec, log = console.log) {
  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await exec('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = readdirSync(new URL('db/migrations/', root)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    await exec('BEGIN');
    try {
      await exec(read(`db/migrations/${f}`));
      await exec('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
      await exec('COMMIT');
      log(`✓ migrace ${f}`);
    } catch (e) {
      await exec('ROLLBACK');
      throw new Error(`Migrace ${f} selhala: ${e.message}`);
    }
  }
  await exec(read('db/grants.sql'));
  log('✓ granty app_runtime');
}

/**
 * Seed: doplní jen chybějící řádky. Opakované spuštění nesmaže ani nepřepíše výsledky, objednávky ani úpravy z Adminu.
 * Týmy se zakládají jen do prázdné tabulky (další týmy přidává Admin → Týmy).
 * harmonogram.json: [{ id, day: "2027-03-27", start: "08:00", end: "08:45", title, home?: "VLA", away?: "MIL" }]
 */
export async function seed(exec, log = console.log) {
  const t = json('data/turnaj.json');
  const teams = json('data/tymy.json');
  const blocks = json('data/harmonogram.json');
  await exec('BEGIN');
  try {
    await exec(
      `INSERT INTO tournament (id, name, day_from, day_to, lunch_price_player, lunch_price_staff, lunch_menu, stay_price_player, stay_price_adult, stay_note, order_deadline)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING`,
      [t.id, t.name, t.dayFrom, t.dayTo, t.lunchPlayer, t.lunchStaff, t.menu, t.stayPlayer, t.stayAdult, t.stayNote, t.orderDeadline]);
    const [{ n }] = (await exec('SELECT count(*)::int AS n FROM team')).rows;
    if (n === 0) {
      for (const [i, x] of teams.entries()) {
        await exec(`INSERT INTO team (code, name, line1, line2, color, web_logo, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [x.code, x.name, x.lines[0], x.lines[1] || '', x.color, x.web, i + 1]);
      }
    }
    const ids = new Map((await exec('SELECT id, code FROM team')).rows.map((r) => [r.code, r.id]));
    let games = 0;
    for (const b of blocks) {
      await exec(`INSERT INTO block (id, tournament_id, day, start_min, end_min, title) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [b.id, t.id, b.day, toMinutes(b.start), toMinutes(b.end), b.title]);
      if (b.home && b.away) {
        if (!ids.has(b.home) || !ids.has(b.away)) throw new Error(`Blok ${b.id}: neznámý tým ${b.home}/${b.away}`);
        await exec(`INSERT INTO match (id, block_id, home_team, away_team) VALUES ($1,$1,$2,$3) ON CONFLICT (id) DO NOTHING`, [b.id, ids.get(b.home), ids.get(b.away)]);
        games++;
      }
    }
    await exec('COMMIT');
    log(`✓ seed: ${ids.size} týmů, ${blocks.length} bloků, ${games} utkání`);
  } catch (e) {
    await exec('ROLLBACK');
    throw e;
  }
}
