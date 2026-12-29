// Sestaví statický web do dist/. Veřejná adresa se bere jen z config/web.json.
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { loadModel } from './model.mjs';

const out = 'dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/data`, { recursive: true });
for (const [src, dst] of [['web', '.'], ['shared', 'shared'], ['loga', 'loga']]) cpSync(src, `${out}/${dst}`, { recursive: true });

const web = JSON.parse(readFileSync('config/web.json', 'utf8'));
const publicUrl = web.customDomain ? `https://${web.customDomain}/` : web.publicUrl;
const commit = process.env.GITHUB_SHA || 'local';
writeFileSync(`${out}/data/public.json`, JSON.stringify(loadModel()));
writeFileSync(`${out}/config.json`, JSON.stringify({ publicUrl, apiBase: web.apiBase, builtAt: new Date().toISOString(), commit }, null, 2));
writeFileSync(`${out}/.nojekyll`, '');
if (web.customDomain) writeFileSync(`${out}/CNAME`, `${web.customDomain}\n`);
// 404 se zobrazí na libovolné adrese, odkaz domů proto musí být úplný.
writeFileSync(`${out}/404.html`, readFileSync(`${out}/404.html`, 'utf8').replaceAll('{{PUBLIC_URL}}', publicUrl));

for (const f of ['index.html', '404.html', 'admin.html', 'soukromi.html', 'hokej-mapa/index.html', 'data/public.json']) if (!existsSync(`${out}/${f}`)) throw new Error(`Chybí ${f} v buildu`);
console.log(`Build hotov → ${out}/ (${publicUrl}, commit ${commit.slice(0, 7)})`);
