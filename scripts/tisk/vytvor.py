# Vytvoří PDF rozpisu, obědových oken a propozic z data/ a uloží otisk dat pro test.
# Použití: python3 scripts/tisk/vytvor.py [složka pro obědová okna]
# Potřebuje: node, playwright (Chrome), pikepdf.
import hashlib, json, pathlib, shutil, subprocess, sys, tempfile
import pikepdf
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
HERE = ROOT / 'scripts/tisk'
WEB = ROOT / 'web/ke-stazeni'
tmp = pathlib.Path(tempfile.mkdtemp())
for f in ('rozpis.mjs', 'propozice.mjs'):
    subprocess.run(['node', str(HERE / f), str(tmp)], check=True)
chrome = shutil.which('google-chrome')
with sync_playwright() as p:
    b = p.chromium.launch(**({'executable_path': chrome} if chrome else {}))
    g = b.new_page()
    for n in ('rozpis', 'obedy', 'propozice'):
        g.goto((tmp / f'{n}.html').as_uri())
        g.wait_for_timeout(500)
        g.pdf(path=str(tmp / f'{n}.pdf'), prefer_css_page_size=True, print_background=True)
    b.close()

base = pikepdf.open(HERE / 'propozice-podklad.pdf')
text = pikepdf.open(tmp / 'propozice.pdf')
assert len(text.pages) == 5, 'Texty propozic se nevešly na 5 stran.'
out = pikepdf.new()
for i in (0, 1, 2, 3, 3, 3):  # titul, informace, účastníci, herní systém, sobota, neděle
    out.pages.append(base.pages[i])
for i in range(5):
    out.pages[i + 1].add_overlay(text.pages[i])
out.docinfo['/Title'] = 'Turnaj 4. tříd, ročník 2017 – propozice'
out.docinfo['/Author'] = 'HC Rytíři Vlašim'
WEB.mkdir(exist_ok=True)
out.save(WEB / 'Turnaj2017_propozice.pdf')
shutil.copy(tmp / 'rozpis.pdf', WEB / 'Turnaj2017_rozpis_zapasu.pdf')
if len(sys.argv) > 1:
    shutil.copy(tmp / 'obedy.pdf', pathlib.Path(sys.argv[1]) / 'Turnaj2017_obedova_okna.pdf')
h = hashlib.sha256(b''.join((ROOT / f).read_bytes() for f in ('data/tymy.json', 'data/harmonogram.json', 'shared/ranking.js'))).hexdigest()
(WEB / 'otisk.json').write_text(json.dumps({'data': h}) + '\n')
print('PDF hotová →', WEB)
