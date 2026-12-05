# Vlašimský pohár 2017

HC Rytíři Vlašim · turnaj 4. tříd (ročník 2017 a mladší, dívky 2016) · 27.–28. 3. 2027 · Zimní stadion Vlašim

Samostatný projekt – **nic nesdílí s `o-putovni-pohar`** (viz CLAUDE.md). V polovině ledna 2027 se přesune na www.vlasimskypohar.cz.

## Co web umí
Záložky: Přehled · Program · Umístění · Pro rodiče · Obědy a ubytování · Propozice · Mapa klubů.

- **Přehled** – dokud není rozlosování: seznam týmů (zbytek „Tým bude upřesněn“). Pak křížová tabulka a průběžné pořadí (každý s každým).
- **Program** – po dnech (sobota / neděle).
- **Umístění** – průběžné / konečné pořadí, medaile pro první tři.
- **Obědy a ubytování** – ceny, uzávěrka, stav objednávek (veřejně jen „objednáno / neobjednáno“).
- **Objednávka týmu** – vlastní krátký odkaz `…/objednavka-xxxxxx`: obědy So + Ne (hráči / RT), ubytování noc pá→so a so→ne (hráči / dospělí), nebo „O ubytování nemáme zájem“. Odeslání jednou, změny jen správce. Potvrzení e-mailem (kopie Michal Holeš).
- **Admin** – objednávky (úpravy, odkazy, součty), týmy (přidat do 8, přejmenovat, logo), ceny a uzávěrka, zápis třetin, tipy pro rodiče, Gmail, historie.

Bez nastaveného API běží web ze statických dat (`data/*.json`) – hned po nahrání ukáže týmy, propozice a informace.

## Adresy
| Co | URL |
|---|---|
| Web (do ledna) | https://marekfikejs-deere81.github.io/vlasimsky-pohar-2017/ |
| API test | https://vlasimsky-pohar-2017-api-test.marek-fikejs.workers.dev/api/health |
| API produkce | https://vlasimsky-pohar-2017-api.marek-fikejs.workers.dev/api/health |

## Struktura
```
data/      turnaj.json (ceny, uzávěrka), tymy.json (úvodní týmy), harmonogram.json (rozpis – po rozlosování)
db/        migrace, granty, seed (jen doplňuje, nic nepřepisuje)
shared/    ranking.js (body a pořadí), orders.js (objednávky), propozice.js, public-model.js
worker/    Cloudflare Worker (API)
web/       index.html, objednavka.html, admin.html, soukromi.html, hokej-mapa/
tests/     node:test (PGlite, bez Neonu)
docs/      Predbezne-propozice-2027.pdf
```

## Lokálně
```bash
npm ci && npm test && npm run dev   # http://localhost:5173
```

## Spuštění backendu (jednorázově)
1. **GitHub Pages:** Settings → Pages → Source: *GitHub Actions*.
2. **Neon:** nový projekt `vlasimsky-pohar-2017` (EU Frankfurt), větve `production` a `test`, v obou zapnout Auth; role `app_runtime`.
3. **GitHub Secrets** (Settings → Secrets → Actions): `NEON_TEST_OWNER_URL`, `NEON_PROD_OWNER_URL` (vlastník, bez poolingu), `NEON_TEST_RUNTIME_URL`, `NEON_PROD_RUNTIME_URL` (role app_runtime), `CLOUDFLARE_API_TOKEN`, volitelně `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
4. **worker/wrangler.toml:** doplnit `NEON_AUTH_URL` pro test i produkci.
5. Spustit workflow *Databáze – migrace a seed* a *API server* (test, pak production).
6. **GitHub Variables:** `PUBLIC_API_BASE` = adresa produkčního API, `BACKEND_READY` = `true` (zapne automatické nasazení).
7. Admin → *První přihlášení* → workflow *Správce – přidat*.
8. Google OAuth: do klienta přidat redirect `https://vlasimsky-pohar-2017-api.marek-fikejs.workers.dev/api/admin/gmail/callback` a v Adminu spárovat Gmail.

## Přepnutí na www.vlasimskypohar.cz (polovina ledna 2027)
Až po ukončení poháru: odebrat CNAME z o-putovni-pohar, sem přidat soubor `CNAME` s `www.vlasimskypohar.cz`, ve wrangler.toml přepnout `PUBLIC_ORIGIN`, v Neon Auth přidat doménu.

## Otevřené body
- Rozlosování a časový program (data/harmonogram.json).
- Ceny ubytování, menu, uzávěrka objednávek (Admin → Ceny a uzávěrka).
- Logo HC Milevsko 1934 a další týmy.
- Kritéria pořadí při rovnosti bodů (návrh v `shared/ranking.js`).
