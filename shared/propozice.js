// Propozice turnaje (podle předběžných propozic, docs/Predbezne-propozice-2027.pdf).
// Ceny obědů a ubytování se doplňují z nastavení v Adminu.
import { czk, stayPriced } from './orders.js';

export function propozice(p, deadlineText) {
  return [
    {
      title: 'Základní informace',
      items: [
        ['Datum', 'sobota 27. – neděle 28. 3. 2027'],
        ['Místo', 'Zimní stadion Vlašim'],
        ['Kategorie', 'ročník 2017 a mladší, dívky ročník 2016'],
        ['Startovné', '9 500 Kč'],
        ['Stravování', 'dle ubytování / případně v restauraci na ZS'],
        ['Pořadatel', 'Michal Holeš, tel. 601 155 545, michal.holes@hcvlasim.cz'],
      ],
    },
    {
      title: 'Pravidla',
      list: [
        'Hraje se na celé hokejové hřiště podle pravidel ČSLH.',
        'Každý z týmů bude mít dvě sady dresů, světlé a tmavé.',
        'Tým uvedený v zápase jako domácí bude mít světlé dresy a zaujímá levou střídačku.',
        'Všechna rozhodnutí jsou konečná, nejsou povoleny protesty.',
        'V každém utkání (třetině) je povolen jeden oddechový čas.',
        'Hráči by měli mít zdravotní prohlídky.',
        'Poháry a medaile jsou určeny pro první tři týmy.',
        'Každý tým bude mít svého supervisora pro komunikaci.',
        'Do kabiny bude zajištěno malé občerstvení a pitný režim.',
      ],
    },
    {
      title: 'Herní systém',
      text: ['Jedna skupina, hraje se systémem každý s každým.'],
      list: [
        'Hrají se vždy dvě třetiny po 20 minutách čistého času.',
        'Každá třetina se počítá jako samostatný zápas (2 body za výhru, 1 bod za remízu).',
        'Při remíze ve třetině následují nájezdy (3×), následně náhlá smrt – vítěz bere bod navíc.',
        'Po odehrání všech zápasů se určuje pořadí.',
      ],
    },
    { title: 'Rozlosování', text: ['Bude upřesněno.'] },
    {
      title: 'Obědy a ubytování',
      items: [
        ['Oběd hráč', czk(p.lunchPlayer)],
        ['Oběd realizační tým', czk(p.lunchStaff)],
        ['Ubytování', stayPriced(p) ? `hráč ${czk(p.stayPlayer)} / dospělý ${czk(p.stayAdult)} za noc` : 'sporthotel Vlašim, cenu upřesní pořadatel'],
        ['Objednávky', `do ${deadlineText} přes odkaz, který tým dostane od pořadatele`],
      ],
    },
  ];
}
