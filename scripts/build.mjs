// Sestaví statický web do dist/. Veřejná adresa se bere jen z config/web.json.
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadModel } from './model.mjs';

const out = 'dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/data`, { recursive: true });
for (const [src, dst] of [['web', '.'], ['shared', 'shared'], ['loga', 'loga']]) cpSync(src, `${out}/${dst}`, { recursive: true });

const web = JSON.parse(readFileSync('config/web.json', 'utf8'));
const publicUrl = web.customDomain ? `https://${web.customDomain}/` : web.publicUrl;
const commit = process.env.GITHUB_SHA || 'local';
// Adresa loga nese otisk obsahu: po výměně nebo úpravě loga ho telefon stáhne znovu a nedrží staré z mezipaměti.
const model = loadModel();
for (const t of model.teams) for (const k of Object.keys(t.logo)) t.logo[k] += `?v=${createHash('sha256').update(readFileSync(t.logo[k])).digest('hex').slice(0, 10)}`;
writeFileSync(`${out}/data/public.json`, JSON.stringify(model));
writeFileSync(`${out}/config.json`, JSON.stringify({ publicUrl, apiBase: web.apiBase, apiTest: web.apiTest, builtAt: new Date().toISOString(), commit }, null, 2));
writeFileSync(`${out}/.nojekyll`, '');
// Moduly dostanou do adresy otisk obsahu. Bez něj by prohlížeč po nasazení spojil novou stránku se starým modulem z mezipaměti a web by se nenačetl.
const modules = [...readdirSync(`${out}/shared`).filter((f) => f.endsWith('.js')).map((f) => `${out}/shared/${f}`), `${out}/tisk.js`, `${out}/prezentace.js`];
const h = createHash('sha256'); for (const f of modules) h.update(readFileSync(f));
const v = h.digest('hex').slice(0, 10);
for (const f of [...modules, `${out}/index.html`, `${out}/admin.html`, `${out}/obedy.html`, `${out}/potvrzeni.html`, `${out}/casomira.html`, `${out}/stadion.html`]) writeFileSync(f, readFileSync(f, 'utf8').replace(/((?:from |import\()'\.\/(?:shared\/)?[\w-]+\.js)'/g, `$1?v=${v}'`));
if (/from '[^'?]+\.js'/.test(readFileSync(`${out}/index.html`, 'utf8'))) throw new Error('V index.html zůstal modul bez otisku.');
// Stejně tak mapa klubů v iframe: nová verze = nová adresa, telefon pak nedrží starou mapu.
const mapV = createHash('sha256').update(readFileSync(`${out}/hokej-mapa/index.html`)).digest('hex').slice(0, 10);
const page = readFileSync(`${out}/index.html`, 'utf8');
if (!page.includes('src="hokej-mapa/"')) throw new Error('V index.html chybí iframe mapy.');
writeFileSync(`${out}/index.html`, page.replace('src="hokej-mapa/"', `src="hokej-mapa/?v=${mapV}"`));
if (web.customDomain) writeFileSync(`${out}/CNAME`, `${web.customDomain}\n`);
// 404 se zobrazí na libovolné adrese, odkaz domů proto musí být úplný.
writeFileSync(`${out}/404.html`, readFileSync(`${out}/404.html`, 'utf8').replaceAll('{{PUBLIC_URL}}', publicUrl));

for (const f of ['index.html', '404.html', 'admin.html', 'obedy.html', 'potvrzeni.html', 'casomira.html', 'stadion.html', 'stadion-led.html', 'soukromi.html', 'hokej-mapa/index.html', 'data/public.json']) if (!existsSync(`${out}/${f}`)) throw new Error(`Chybí ${f} v buildu`);
console.log(`Build hotov → ${out}/ (${publicUrl}, commit ${commit.slice(0, 7)})`);
