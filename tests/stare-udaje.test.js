// V kódu nesmí zůstat nic z předchozích turnajů a adresa webu smí být jen v config/web.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';

const DIRS = ['web', 'shared', 'worker', 'scripts', 'data', '.github'];
const SKIP = [/^web\/hokej-mapa\//, /^scripts\/hokej-mapa\//, /^web\/vendor\//];
const TEXT = /\.(js|mjs|json|html|css|yml|yaml|py|toml|sql|md|txt|part)$/;
const BANNED = ['2026-12-28', /28\.(\s|&nbsp;)*12\./, /12\.(\s|&nbsp;)*12\./, /Vondráč/i, /Vondrac/i, /Kakos/i, /Putovní/i, 'o-putovni-pohar', '6b25110fc0d2f025662052ad', 'marekfikejs-deere81', /poločas/i, /Plocha (A|B)/i, /Skupin[ay] (A|B)\b/i, 'vlasimskypohar.cz'];

const walk = (d) => { try { return readdirSync(d).flatMap((f) => { const p = `${d}/${f}`; return statSync(p).isDirectory() ? walk(p) : [p]; }); } catch { return []; } };
test('Žádné staré údaje', () => {
  const hits = [];
  for (const f of DIRS.flatMap(walk)) {
    if (!TEXT.test(f) || SKIP.some((r) => r.test(f))) continue;
    const s = readFileSync(f, 'utf8');
    for (const b of BANNED) if (typeof b === 'string' ? s.includes(b) : b.test(s)) hits.push(`${f}: ${b}`);
  }
  assert.deepEqual(hits, []);
});
test('Veřejná adresa je platná a končí lomítkem', () => {
  const c = JSON.parse(readFileSync('config/web.json', 'utf8'));
  assert.match(c.publicUrl, /^https:\/\/[^\s]+\/$/);
});
