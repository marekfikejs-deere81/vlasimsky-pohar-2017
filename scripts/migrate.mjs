// DATABASE_URL=… node scripts/migrate.mjs   (připojení vlastníka, bez poolingu)
import pg from 'pg';
import { migrate, seed } from '../db/apply.mjs';
const url = process.env.DATABASE_URL;
if (!url) { console.error('Chybí DATABASE_URL.'); process.exit(1); }
if (/-pooler\./.test(url)) { console.error('Pro migrace použij přímé připojení bez poolingu.'); process.exit(1); }
const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  const exec = (sql, params) => c.query(sql, params);
  await migrate(exec); await seed(exec);
  console.log('Stav:', (await c.query('SELECT (SELECT count(*)::int FROM team) AS tymy, (SELECT count(match_id)::int FROM block) AS zapasy, (SELECT count(*)::int FROM period) AS polocasy, (SELECT count(*)::int FROM admin_user) AS spravci')).rows[0]);
} finally { await c.end(); }
