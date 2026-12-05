# CLAUDE.md – Vlašimský pohár 2017

**Tento repozitář = Vlašimský pohár 2017** (turnaj 4. tříd, ročník 2017 a mladší, 27.–28. 3. 2027, HC Rytíři Vlašim).

## Striktní oddělení od O putovní pohár
- **NENÍ to** projekt `o-putovni-pohar` (Vánoční turnaj 2. tříd, 28. 12. 2026). Žádný kód, data, secrets, Worker ani Neon se nesdílí.
- Změny poháru patří **jen** do `marekfikejs-deere81/o-putovni-pohar`. Sem nikdy.
- Před každým commitem/pushem ověř: `git remote get-url origin` musí končit `vlasimsky-pohar-2017`.
- Worker: `vlasimsky-pohar-2017-api` / `-api-test` (nikdy `o-putovni-pohar-api*`). Neon: samostatný projekt.
- Doména `www.vlasimskypohar.cz` patří do poloviny ledna 2027 poháru. Soubor `CNAME` sem přidat až při domluveném přepnutí.

## Turnaj
- 6–8 týmů, jedna skupina, každý s každým, celé hřiště, 2 třetiny po 20 min; každá třetina samostatný zápas (2/1/0), při remíze nájezdy (3×) + náhlá smrt = bod navíc.
- Objednávka týmu: obědy So + Ne (hráči / realizační tým) a ubytování ve sporthotelu (noc pá→so, so→ne; hráči / dospělí) nebo „nemáme zájem“.
- Pořadatel: Michal Holeš, michal.holes@hcvlasim.cz, 601 155 545 (kopie potvrzení objednávek).
- Kritéria při rovnosti bodů v `shared/ranking.js` jsou NÁVRH – propozice je zatím neuvádějí.

## Práce
- Komunikace s Markem česky, stručně. Před složitější úlohou se zeptat. Nic nemazat bez potvrzení.
- `npm test` musí projít před každým pushem.
