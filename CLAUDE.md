# CLAUDE.md – Turnaj 4. tříd, ročník 2017

Web turnaje HC Rytíři Vlašim, 27.–28. 3. 2027. Repozitář `marekfikejs-deere81/vlasimsky-pohar-2017` (Marek potvrdil 29. 12. 2026, nahrazuje původní plán `deere81.github.io`).

## Pravidla
- Pracuj jen v tomto repozitáři. `o-putovni-pohar` je předloha **jen pro čtení**. Kód se z něj smí převzít, data, výsledky, sponzoři, e-maily, tajemství, Worker ani Neon ne.
- Před každým pushem ověř, že `git remote get-url origin` končí `vlasimsky-pohar-2017`, a řekni to Markovi. `npm test` musí projít.
- Česky, stručně. Nic nemaž bez potvrzení. Vylepšení nad rámec zadání nejdřív navrhni. Po každé etapě počkej na schválení.
- Repozitář je veřejný: žádná tajemství ani kontakty supervizorů. Ty patří jen do databáze.
- Ostrý e-mail týmům ani restauraci neposílej bez Markova souhlasu.

## Kde co je
- `config/web.json` – jediné místo s veřejnou adresou. `customDomain` vyplnit až při domluveném přepnutí (nejdřív v polovině ledna 2027).
- `data/` – týmy, rozpis (den + čas), obědová okna, přenosy. `scripts/model.mjs` z nich staví model webu.
- `shared/ranking.js` – bodování a pořadí. Kritéria jsou v `TIE_CRITERIA`, bere je výpočet i propozice. Schválil Marek 29. 12. 2026.
- `scripts/tisk/vytvor.py` – vytvoří PDF propozic a rozpisu do `web/ke-stazeni/`. Po každé změně týmů, rozpisu nebo kritérií ho spusť, jinak neprojde test.
- `shared/schedule.js` – časy vždy den + minuta v Europe/Prague. Nikdy pevný posun od UTC (v noci na 28. 3. začíná letní čas).
- `web/hokej-mapa/` – výchozí zvýraznění „Turnaj 4. tříd 2027“ bere týmy z `data/public.json` a páruje je s klubem na mapě podle `name` (výjimky v `web/hokej-mapa/data/aliases.json`, hlídá test). Až v etapě 3 budou týmy z API, přepnout i `loadCup()` v mapě.
- `db/` – migrace, práva a naplnění (`db/apply.mjs`, jen doplňuje chybějící řádky). `worker/src/` – server: `index.js` cesty, `actions.js` zápisy správce, `auth.js` přihlášení. `shared/db-model.js` – z databáze stejný model jako ze souborů. `shared/shift.js` – výpočet posunů, stejný pro náhled v Adminu i zápis.
- `web/admin.html` – Admin. Test: `admin.html?api=test` a web `?api=test`. Ostrý web a Admin jedou od 30. 12. 2026 z produkční databáze (`apiBase` v `config/web.json`); soubory v `data/` jsou záloha, když server neodpoví. Změny výsledků, týmů, ubytování a rozpisu dělat v Adminu.
- Workflow `server.yml` – test se nasazuje sám po pushi, produkce jen ručně a po Markově souhlasu. `spravce.yml` – práva správce, jen ručně.
- `shared/orders.js` – ceny, termíny a texty e-mailů. Termíny jsou text v pražském čase, porovnávají se přímo.
- `tests/stare-udaje.test.js` – hlídá zbytky předchozích turnajů. Piš „poločas“, nikdy „třetina“ (Marek 30. 12. 2026).

## Turnaj
6 týmů, jedna skupina, 15 zápasů, celé hřiště. Vlašim je vždy domácí (vlevo, světlé dresy). Rozlosování je nové (Marek 29. 12. 2026): v sobotu 9:00 Vlašim – Milevsko, první zápasy ostatních podle dojezdu (Sparta, Veselí, Boleslav, Frýdlant), v neděli Vlašim začíná v 10:30 se Spartou. Platí `data/harmonogram.json` a `data/obedy.json`, ne původní PDF ani tabulky v zadání. Zápas = 2 poločasy po 20 min, každý je samostatný zápas: 2 / 1 / 0, vítěz nájezdů +1. Góly z nájezdů se do skóre nepočítají. Remíza bez vítěze nájezdů = „čeká na nájezdy“, zatím 1:1.
Oběd 170 Kč, objednávky 1. 3. 0:00 – 18. 3. 2027 0:00. Kontakt Marek Fikejs, 605 088 308.

## Posuny programu (Marek 29. 12. 2026, udělat v etapě 3, stadion v etapě 5)
- Tlačítko „Zápas skončil teď“: Admin sám spočítá rozdíl proti plánu, dřív i později. Při dřívějším konci se zeptá: A) posunout celý zbytek dne (úprava ledu zůstane 15 min a hned začne další zápas), nebo B) jen prodloužit následující blok, zbytek dne i obědy beze změny. Při pozdějším konci se posune celý zbytek dne.
- Vedle toho ruční posun od vybraného místa o přesný počet minut (+/−).
- Posun platí vždy jen pro daný den, sobota nesmí pohnout nedělí. Proběhlé bloky a zahájené obědy se nemění.
- Když se posouvá program, posouvají se i obědy, ale Admin se na to vždy nejdřív zeptá. Upozorní, když týmu zbude po obědě do zápasu méně než 50 minut.
- Před potvrzením náhled starých a nových časů, dotčené týmy a kdo ten den ještě nehrál. Vrátit zpět a zápis do Historie. Web i stadion převezmou nové časy samy.

## Časomíra (Marek 30. 12. 2026)
- `web/casomira.html#kod`, pravidla `shared/scorer.js` (stejná v zařízení i na serveru), server `worker/src/scorer.js`. Odkaz vytvoří Marek v Adminu → Výsledky → Časomíra. Funguje jen v jednom zařízení, nový odkaz starý hned vypne.
- Zapisovat jde jen zápas, který se má podle rozpisu hrát (otevře se 15 min před začátkem, řídí se posuny programu). Rozehraný jde dohrát ještě hodinu po plánovaném konci.
- Časoměřič dává +1 a −1 jen v rozehraném poločase a zapisuje vítěze nájezdů. Uložený poločas a ukončený zápas mění jen Admin.
- Rozehraný poločas (`live: true`) se do pořadí počítá hned po každém gólu. Bez internetu se zápisy schovají v zařízení a odešlou později, každý jen jednou.

## Změna počtu osob v ubytování (Marek 30. 12. 2026, pole a kontakty v etapě 3, žádosti s e-maily v etapě 4)
- Marek v Adminu zadá k týmu e-mail kontaktní osoby a počty hráči / trenéři / rodiče. Kontaktní osoba klubu má jméno, telefon a e-mail a od 1. 1. 2027 se ukazuje na webu v Ubytování (Marek), jen se zaškrtnutým souhlasem. Supervizor je v kartě i v Adminu až poslední. Skutečné kontakty jen v databázi, nikdy v repozitáři.
- 1) Tým na webu požádá o změnu počtů. 2) E-mail s potvrzovacím odkazem jde jen na kontakt zadaný Markem. 3) Teprve po potvrzení přijde Markovi informace o žádosti (původní a nové počty). 4) Marek prověří kapacitu v hotelu a změnu případně provede v Adminu. 5) Týmu přijde potvrzení s novým počtem hráčů / trenérů / rodičů.
- Web ukazuje původní počty, dokud Marek změnu neprovede. Nepotvrzená žádost nic nemění.
- Když Marek žádost zamítne, týmu přijde e-mail, že změna není možná, s jeho krátkým důvodem.
- Žádat jde do 12. 3. 2027 včetně, potom se formulář na webu zavře. Marek může počty v Adminu měnit i potom.

## Etapy
1. **Základ** – statický web, data, testy.
2. Veřejný web: filtr klubu v Programu (hotový, vybírá se jen jeden, volba se neukládá: nové načtení ukáže vždy všechny kluby), Ubytování (hotové, `data/ubytovani.json`, teď vymyšlené údaje s `_ukazka: true` – při doplnění skutečných ho odstranit i se supervizory, ti přijdou až z databáze), restaurace (hotové, `data/tipy.json`), Pro rodiče bez věty o nevstupování na střídačky (Marek ji zrušil 29. 12. 2026), stažení rozpisu (hotové), PDF propozic (hotové, schválené), grafika podle propozic (`web/grafika/`). Marek schválil 30. 12. 2026.
3. Backend a Admin. Neon: stávající projekt `vlasimsky-pohar-2017` (Marek potvrdil 30. 12. 2026), větve `production` (server `ep-lucky-voice-bhxyh079`) a `test` (`ep-square-smoke-bhdthum1`), role `app_runtime`, Auth zapnuté v obou. Workery `turnaj-2017-api` a `turnaj-2017-api-test`. Klíče jen v GitHub Secrets, platnost ověří workflow `kontrola-db.yml`. V testu hotové: výsledky, nájezdy, los, ruční pořadí, posuny, týmy, loga, ubytování a kontakty, tipy, historie. Etapy 3–5 Marek schválil 30. 12. 2026 a produkce běží. Změny serveru nasadit do produkce ručně (`server.yml`, target=production). Mapu klubů přepnout na API jen při změně názvů týmů.
4. Obědy a pošta – hotové do 20. 2. 2027. V testu hotové: `web/obedy.html#kod` (týmový odkaz), `web/potvrzeni.html#kod` (změna počtu osob), `worker/src/lunch.js`, `people.js`, `mail.js`, `gmail.js`, `pdf.js`, texty v `shared/orders.js`. Souhrny 15. 3. a 18. 3. v 8:00. `MAIL_MODE = "test"` posílá vše jen Markovi, `live` v produkci až po jeho souhlasu. E-maily se samy mažou 30. 6. 2027 (`smazat_emaily()`), Marek souhlasil 30. 12. 2026. Google klíče jsou v GitHub Secrets od 30. 12. 2026. Gmail spárovaný, zkušební e-mail přišel (30. 12. 2026). Zbývá: `MAIL_MODE = "live"` po přepnutí domény a s Markovým souhlasem; skutečné ubytování, počty, kontakty a menu doplní Marek v Adminu. `soukromi.html` je doplněné. Týmové odkazy rozesílat až po přepnutí domény.
5. Stadion, sponzoři, tisk. V testu hotové: `web/stadion.html` (960 × 576, `?test=1` přehlídka, `?cas=`, `?kalibrace=1`), `web/stadion-led.html` (výřez pro LED), `shared/stadium.js` (co kdy svítí), `web/tisk.js` (PDF z aktuálních dat v prohlížeči), `web/prezentace.js` (PowerPoint), `worker/src/extras.js` (sponzoři, délky snímků, přenosy, PDF propozic, návštěvnost bez osobních údajů). Letáky s QR tisknout až po přepnutí domény. Zbývá: zkouška na LED na zimáku.
6. Doména a generálka.

Kód Workeru, Adminu, stadionu a tisku se přebírá z předlohy až v etapě, kde se rovnou přepíše na dva dny a jednu skupinu.
