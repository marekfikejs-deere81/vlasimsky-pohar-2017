// Propozice turnaje pro web. Pořadí při rovnosti bodů se bere přímo z výpočtu (ranking.js).
import { TIE_CRITERIA, LOT_TEXT } from './ranking.js';

export const PROPOZICE = [
  { title: 'Základní informace', items: [
    ['Datum', 'sobota 27. a neděle 28. 3. 2027'],
    ['Místo', 'Zimní stadion Vlašim'],
    ['Kategorie', 'ročník 2017 a mladší, dívky ročník 2016'],
    ['Startovné', '9 500 Kč'],
    ['Stravování', 'dle ubytování, případně oběd v restauraci na zimním stadionu – objednávky od 1. 3. 2027'],
    ['Pořadatel', 'Michal Holeš, 601 155 545, michal.holes@hcvlasim.cz'],
  ] },
  { title: 'Pravidla', list: [
    'Hraje se na celé hokejové hřiště podle pravidel ČSLH.',
    'Každý tým má dvě sady dresů, světlé a tmavé.',
    'Tým uvedený v zápase jako domácí má světlé dresy a levou střídačku.',
    'Všechna rozhodnutí jsou konečná, protesty nejsou povoleny.',
    'V každé třetině má tým povolen jeden oddechový čas.',
    'Hráči by měli mít zdravotní prohlídky.',
    'Poháry a medaile jsou určeny pro první tři týmy.',
    'Každý tým má svého supervizora pro komunikaci s pořadatelem.',
    'V kabině je zajištěno malé občerstvení a pitný režim.',
  ] },
  { title: 'Herní systém a bodování', text: ['Jedna skupina, šest týmů, každý s každým. Celkem 15 zápasů, bez zápasů o umístění.'], list: [
    'Zápas má dvě třetiny po 20 minutách čistého času.',
    'Každá třetina se počítá jako samostatný zápas.',
    'Výhra 2 body, remíza 1 bod, prohra 0 bodů.',
    'Po remíze v třetině následují 3 nájezdy, potom náhlá smrt. Vítěz nájezdů bere 1 bod navíc.',
    'Góly z nájezdů se do skóre nepočítají.',
  ] },
  { title: 'Pořadí při rovnosti bodů', text: ['O pořadí rozhodují body. Při rovnosti rozhoduje postupně:'], ordered: [...TIE_CRITERIA.map((c) => c.text), LOT_TEXT],
    after: ['Když kritérium oddělí jen část týmů, zbylé shodné týmy se posoudí znovu od prvního kritéria.', 'Čeká na konečné potvrzení pořadatelem.'] },
];
