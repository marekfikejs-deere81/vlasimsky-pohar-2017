// Sestaví statický web pro GitHub Pages do dist/.
// Bez nastaveného API (PUBLIC_API_BASE) web čte statickou zálohu data/public.json – stejný tvar jako /api/public.
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { buildPublicModel } from '../shared/public-model.js';
import { toMinutes } from '../shared/schedule.js';

const out = 'dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [src, dst] of [['web', '.'], ['shared', 'shared'], ['loga', 'loga']]) cpSync(src, `${out}/${dst}`, { recursive: true });

// Statická záloha veřejného modelu ze souborů data/ (bez výsledků a objednávek).
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const t = read('data/turnaj.json'), teams = read('data/tymy.json'), blocks = read('data/harmonogram.json');
const ids = new Map(teams.map((x, i) => [x.code, i + 1]));
const model = buildPublicModel({
  tournament: {
    name: t.name, day_from: t.dayFrom, day_to: t.dayTo, revision: 0, order_deadline: new Date(t.orderDeadline).toISOString().replace('.000', ''),
    lunch_price_player: t.lunchPlayer, lunch_price_staff: t.lunchStaff, stay_price_player: t.stayPlayer, stay_price_adult: t.stayAdult,
    lunch_menu: t.menu, stay_note: t.stayNote,
  },
  teams: teams.map((x, i) => ({ id: i + 1, code: x.code, name: x.name, line1: x.lines[0], line2: x.lines[1] || '', color: x.color, web_logo: x.web, sort: i + 1 })),
  blocks: blocks.map((b) => ({ id: b.id, day: b.day, start_min: toMinutes(b.start), end_min: toMinutes(b.end), title: b.title })),
  matches: blocks.filter((b) => b.home && b.away).map((b) => ({ id: b.id, block_id: b.id, home_team: ids.get(b.home), away_team: ids.get(b.away) })),
  periods: [], tips: [], orders: [],
});
mkdirSync(`${out}/data`, { recursive: true });
writeFileSync(`${out}/data/public.json`, JSON.stringify({ ...model, static: true }));

// Veřejná konfigurace (jen veřejné URL, nikdy tajemství). Prázdné apiBase = statická záloha.
const config = { apiBase: process.env.PUBLIC_API_BASE || '', builtAt: new Date().toISOString(), commit: process.env.GITHUB_SHA || 'local' };
writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2));
writeFileSync(`${out}/.nojekyll`, '');

// Krátké odkazy týmů …/objednavka-xxxxxx: GitHub Pages vrátí 404.html = formulář objednávky.
// POZOR: CNAME (vlasimskypohar.cz) se přidá až při lednovém přepnutí – do té doby doména patří poháru.
writeFileSync(`${out}/404.html`, readFileSync(`${out}/objednavka.html`, 'utf8').replace('<html lang="cs">', '<html lang="cs" data-notfound>'));
if (existsSync('CNAME')) cpSync('CNAME', `${out}/CNAME`);

for (const f of ['index.html', 'objednavka.html', 'admin.html', 'soukromi.html', '404.html', 'hokej-mapa/index.html']) {
  if (!existsSync(`${out}/${f}`)) throw new Error(`Chybí ${f} v buildu`);
}
console.log(`Build hotov → ${out}/ (API: ${config.apiBase || 'statická data'}, commit ${config.commit.slice(0, 7)})`);
