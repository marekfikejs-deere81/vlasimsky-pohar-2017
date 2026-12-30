import { writeFileSync, readFileSync } from 'node:fs';
// Texty propozic nad původní grafiku (propozice-podklad.pdf). Spouští vytvor.py.
const R=new URL('../../',import.meta.url).pathname, OUT=process.argv[2]+'/';
const { loadModel } = await import(R+'scripts/model.mjs');
const { toHHMM, dayText, DST_NOTICE } = await import(R+'shared/schedule.js');
const { TIE_CRITERIA, LOT_TEXT } = await import(R+'shared/ranking.js');
const M=loadModel(),[SO,NE]=M.tournament.days,team=(i)=>M.teams.find(t=>t.id===i),match=(i)=>M.matches.find(m=>m.id===i);
const b64=(p,m)=>`data:${m};base64,${readFileSync(p).toString('base64')}`;
const logo=(t)=>b64(R+t.logo.web,t.logo.web.endsWith('svg')?'image/svg+xml':'image/png');

const face=(n,w,a,b)=>`@font-face{font-family:${n};font-weight:${w};src:url(${b64(a,'font/woff2')})}@font-face{font-family:${n};font-weight:${w};src:url(${b64(b,'font/woff2')});unicode-range:U+0100-02BA,U+1E00-1E9F}`;
const ls=R+'scripts/tisk/pisma/league-spartan-';
const css=`@page{size:595.276pt 841.89pt;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact}
${face('Anton',400,R+'web/fonts/anton-latin.woff2',R+'web/fonts/anton-latin-ext.woff2')}
${face('Sp',400,ls+'latin-400-normal.woff2',ls+'latin-ext-400-normal.woff2')}${face('Sp',700,ls+'latin-700-normal.woff2',ls+'latin-ext-700-normal.woff2')}
body{margin:0;font:400 20pt/20pt Sp;color:rgb(25,41,66)}.p{width:595.276pt;height:841.8pt;position:relative;overflow:hidden;page-break-after:always}.p:last-child{page-break-after:auto}
.x{position:absolute;white-space:nowrap}.c{left:0;right:0;text-align:center}.h{font:400 55.6pt/55.6pt Anton}.a{font-family:Anton;font-weight:400}
table{position:absolute;left:36pt;width:523pt;border-collapse:collapse;font-size:15pt;line-height:16pt}td{padding:0;border-bottom:.7pt solid #9db4cc;background:rgba(255,255,255,.88)}
.tm{font:400 19pt/22pt Anton;width:88pt;padding-left:8pt;white-space:nowrap}.hm{text-align:right;width:169pt}.aw{width:169pt}.hm,.aw{font-weight:700}.lg{width:48pt;text-align:center}.lg img{width:38pt;height:26pt;object-fit:contain;display:block;margin:auto}
.ice td{background:rgba(222,235,247,.92);font-size:12.5pt;line-height:13pt;padding:0}.ice td:first-child,.end td:first-child{padding-left:8pt}.end td{background:rgb(25,41,66);color:#fff;font-weight:700;font-size:14pt}`;
const x=(top,txt,st='',c='')=>`<div class="x ${c}" style="top:${top}pt;${st}">${txt}</div>`;
const info=[['DATUM','27.–28. 3. 2027'],['MÍSTO','Zimní stadion Vlašim'],['KATEGORIE','ročník 2017 a mladší, dívky ročník 2016'],['STARTOVNÉ','9500 Kč'],['STRAVOVÁNÍ','dle ubytování, případně oběd v restauraci'],['','na ZS – objednávky od 1. 3. 2027'],['POŘADATEL','Michal Holeš, tel. 601 155 545,'],['','michal.holes@hcvlasim.cz']];
const rules=[[485.9,'hraje se na celé hokejové hřiště podle pravidel ČSLH'],[514.3,'každý z týmů bude mít dvě sady dresů, světlé a tmavé'],[542.6,'tým uveden v zápase jako domácí bude mít světlé dresy'],[567.9,'a zaujímá levou střídačku'],[599.3,'všechna rozhodnutí jsou konečná, nejsou povoleny protesty'],[627.6,'v každém utkání (poločase) je povolen jeden oddechový čas'],[656,'hráči by měli mít zdravotní prohlídky'],[684.3,'poháry a medaile jsou určeny pro první tři týmy'],[712.7,'každý tým bude mít svého supervizora pro komunikaci'],[741,'do kabiny bude zajištěno malé občerstvení a pitný režim']];
const p2=x(188,'ZÁKLADNÍ INFORMACE','','h c')+info.map(([k,v],i)=>x(277+i*20.6,`<b>${k}</b>`,'right:444pt;font-size:18pt')+x(277+i*20.6,v,'left:184.6pt;font-size:18pt')).join('')+rules.map(([t,s])=>x(t,s,'left:76.6pt')).join('');
const cy=[263.4,353.4,443.4,534.6,624.6,715];
const p3=x(139,'ÚČASTNÍCI','','h c')+M.teams.map((t,i)=>{const two=t.code==='VES';
  return (i?`<img src="${logo(t)}" style="position:absolute;left:48.5pt;width:106pt;height:72pt;object-fit:contain;top:${cy[i]-36}pt">`:'')+x(cy[i]-(two?34:19),two?'LOKOMOTIVA<br>VESELÍ NAD LUŽNICÍ':t.name.toUpperCase(),`left:192pt;font-size:${two?29:37.9}pt;line-height:${two?34:37.9}pt`,'a')}).join('');
const rows=['VE SKUPINĚ SE HRAJE SYSTÉMEM KAŽDÝ S KAŽDÝM.','HRAJÍ SE VŽDY DVA POLOČASY PO 20 MINUTÁCH ČISTÉHO ČASU.','KAŽDÝ POLOČAS SE POČÍTÁ JAKO SAMOSTATNÝ ZÁPAS','(2 BODY ZA VÝHRU, 1 BOD ZA REMÍZU)','NÁSLEDUJÍ NÁJEZDY (3X), NÁSLEDNĚ NÁHLÁ SMRT,','KDY VÍTĚZ BERE BOD NAVÍC.'];
const p4=x(140,'HERNÍ SYSTÉM','','h c')+x(217,'<b>JEDNA SKUPINA - ŠEST TÝMŮ</b>','','c')+M.teams.map((t,i)=>x(252+i*23,`<b>${t.name.toUpperCase()}</b>`,'font-size:19pt','c')).join('')
 +rows.map((r,i)=>x(410+i*24,r,'','c')).join('')+x(576,'PO ODEHRÁNÍ VŠECH ZÁPASŮ SE URČUJE POŘADÍ PODLE BODŮ.','','c')
 +x(616,'<b>PŘI ROVNOSTI BODŮ ROZHODUJE POSTUPNĚ:</b>','','c')+[...TIE_CRITERIA.map((c)=>c.text),LOT_TEXT].map((t,i)=>x(642+i*20.5,`${i+1}. ${t}`,'font-size:17pt','c')).join('')
 +x(747,'Oddělí-li kritérium jen část týmů,<br>zbylé shodné týmy se posoudí znovu od bodu 1.','font-size:13pt;line-height:14.5pt','c');
const nm=(i)=>team(i).name.replace('Lokomotiva ','Lokomotiva<br>');
const L=(id)=>`<td class="lg"><img src="${logo(team(id))}"></td>`,span=(b)=>`${toHHMM(b.from)}–${toHHMM(b.to)}`;
const day=(d)=>{const so=d===SO,mh=so?43:41,ih=so?19:18,top=so?246:266;
 return x(141,'ROZLOSOVÁNÍ','font-size:48pt;line-height:48pt','h c')+x(203,dayText(d,true).toUpperCase(),'font-size:26pt;line-height:30pt','a c')+(so?'':x(239,DST_NOTICE,'font-size:15pt;line-height:18pt;font-weight:700;color:#b04a00','c'))+
 `<table style="top:${top}pt">${M.blocks.filter(b=>b.day===d).map(b=>{if(b.match){const m=match(b.match);return `<tr style="height:${mh}pt"><td class="tm">${span(b)}</td><td class="hm">${nm(m.home)}</td>${L(m.home)}${L(m.away)}<td class="aw">${nm(m.away)}</td></tr>`}
 return `<tr class="${b.kind==='ice'?'ice':'end'}" style="height:${b.kind==='ice'?ih:22}pt"><td>${span(b)}</td><td colspan="4">${b.title}</td></tr>`}).join('')}</table>`+x(757,'Domácí tým je uvedený vlevo (světlé dresy, levá střídačka).','font-size:13.5pt','c')};
writeFileSync(OUT+'propozice.html',`<!doctype html><meta charset=utf-8><style>${css}</style>${[p2,p3,p4,day(SO),day(NE)].map(b=>`<div class="p">${b}</div>`).join('')}`);
