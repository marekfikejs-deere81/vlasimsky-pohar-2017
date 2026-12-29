import { writeFileSync, readFileSync } from 'node:fs';
// Rozpis zápasů a obědová okna jako HTML pro tisk. Spouští vytvor.py.
const R=new URL('../../',import.meta.url).pathname, OUT=process.argv[2]+'/';
const { loadModel } = await import(R+'scripts/model.mjs');
const { toHHMM, dayText, DST_NOTICE } = await import(R+'shared/schedule.js');
const M=loadModel(), [SO,NE]=M.tournament.days;
const mime={png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const uri=(p)=>`data:${mime[p.split('.').pop()]};base64,${readFileSync(R+p).toString('base64')}`;
const L=Object.fromEntries(M.teams.map(t=>[t.id,uri(t.logo.web)]));
const team=(id)=>M.teams.find(t=>t.id===id), match=(id)=>M.matches.find(m=>m.id===id);
const T=(id)=>`<span class="t"><img src="${L[id]}">${team(id).name}</span>`;
const short=(t)=>({VLA:'Vlašim',MIL:'Milevsko',VES:'Veselí n. L.',FRY:'Frýdlant',SPA:'Sparta',MBL:'Ml. Boleslav'}[t.code]);
const span=(b)=>`${toHHMM(b.from)}–${toHHMM(b.to)}`;
const cap=(s)=>s[0].toUpperCase()+s.slice(1);
const css=`@font-face{font-family:Anton;src:url(${uri('web/fonts/anton-latin.woff2')})}@font-face{font-family:Anton;src:url(${uri('web/fonts/anton-latin-ext.woff2')});unicode-range:U+0100-02BA}
*{box-sizing:border-box;-webkit-print-color-adjust:exact}body{margin:0;font:10.5pt/1.3 Inter,"DejaVu Sans",sans-serif;color:#15244a}
.p{page-break-after:always;padding:9mm 12mm 8mm;position:relative;overflow:hidden}.p:last-child{page-break-after:auto}
.a4{width:210mm;height:297mm}
header{display:grid;grid-template-columns:22mm 1fr 22mm;align-items:center;text-align:center;border-bottom:1.2mm solid #15244a;padding-bottom:3mm}header img{width:21mm;height:21mm;object-fit:contain}
h1{font:400 25pt/1.1 Anton;text-transform:uppercase;margin:0}header p{margin:1mm 0 0;font-size:10pt}
h2{font:400 15pt/1.1 Anton;text-transform:uppercase;margin:4mm 0 1.5mm}
table{width:100%;border-collapse:collapse}th{background:#15244a;color:#fff;text-align:left;font-size:9pt;padding:1mm 2mm}td{padding:0 2mm;border-bottom:.2mm solid #c9d5e0}
.t{display:flex;align-items:center;gap:2mm;font-weight:600;white-space:nowrap}.t img{width:6mm;height:6mm;object-fit:contain}
footer{position:absolute;left:12mm;right:12mm;bottom:7mm;font-size:8.5pt;color:#51657a;border-top:.2mm solid #c9d5e0;padding-top:1.5mm;display:flex;justify-content:space-between}
.rz{table-layout:fixed}.rz .t{font-size:10.5pt;gap:2mm}.rz th{white-space:nowrap}.rz th.c{padding:1mm 0}.rz td{height:7.5mm}.rz tr.ice td{height:4.5mm;background:#eaf2f9;color:#456079;font-size:9pt}.rz tr.end td{background:#ffefd0;font-weight:700;height:6.5mm}
.c{text-align:center!important}.b{font-weight:700;white-space:nowrap}.bx{border-left:.2mm solid #c9d5e0}
.note{margin:3mm 0 0;font-size:9pt;line-height:1.4}.dst{background:#fff1e6;border:.4mm solid #e8833a;color:#7a3400;font-weight:700;padding:1.2mm 3mm;margin:0 0 1.5mm;font-size:9.5pt}
.po td{height:16.5mm;font-size:10.5pt}.po td.v{line-height:1.5}.rs{table-layout:fixed}.rs th{padding:1mm 0}.rs th:first-child,.rs td:first-child{padding-left:2mm;width:27mm}.rs th,.rs td{border:.25mm solid #b9c8d6}.rs td{height:13mm}.rs .x{background:#dfe6ee}
.ob{table-layout:fixed}.ob td{padding:2mm;vertical-align:middle;height:11mm}.ob tr.first td{border-top:.5mm solid #15244a}.ob .win{font:400 17pt Anton;white-space:nowrap}.ob .tight{background:#ffefd0;font-weight:700}`;
const foot=(n)=>`<footer><span>HC Rytíři Vlašim · Turnaj 4. tříd · ročník 2017 · Zimní stadion Vlašim</span><span>Stav k ${new Date().toLocaleDateString('cs-CZ',{timeZone:'Europe/Prague'})} · ${n}</span></footer>`;
const head=(t,s)=>`<header><img src="${uri('loga/web/VLA.png')}"><div><h1>${t}</h1><p>${s}</p></div><img src="${uri('loga/turnaj/turnaj.svg')}"></header>`;
const page=(b)=>`<!doctype html><meta charset=utf-8><style>${css}@page{size:A4;margin:0}</style>${b}`;
const day=(d)=>`<h2>${cap(dayText(d,true))}</h2>${d===NE?`<div class="dst">${DST_NOTICE}</div>`:''}<table class="rz"><colgroup><col style="width:12mm"><col style="width:32mm"><col style="width:71mm"><col style="width:71mm"></colgroup><tr><th class="c">Č.</th><th>Čas</th><th>Domácí (světlé dresy)</th><th>Hosté (tmavé dresy)</th></tr>${M.blocks.filter(b=>b.day===d).map(b=>{
  if(b.match){const m=match(b.match);return `<tr><td class="c b">${m.id}</td><td class="b">${span(b)}</td><td>${T(m.home)}</td><td>${T(m.away)}</td></tr>`}
  return `<tr class="${b.kind==='ice'?'ice':'end'}"><td></td><td style="white-space:nowrap">${span(b)}</td><td colspan="2">${b.title}</td></tr>`}).join('')}</table>`;
const sub='27.–28. 3. 2027 · Zimní stadion Vlašim · ročník 2017 a mladší, dívky ročník 2016';
const games=(t,d)=>M.matches.filter(m=>(m.home===t.id||m.away===t.id)).map(m=>[m,M.blocks.find(b=>b.match===m.id)]).filter(([,b])=>b.day===d).map(([m,b])=>`<b>${toHHMM(b.from)}</b> ${m.home===t.id?'D':'H'} – ${short(team(m.home===t.id?m.away:m.home))}`).join('<br>');
writeFileSync(OUT+'rozpis.html',page(`<div class="p a4">${head('Rozpis zápasů',sub)}${day(SO)}${day(NE)}<p class="note">Zápas: 2 × 20 minut čistého času, každá třetina je samostatný zápas (výhra 2 b., remíza 1 b., vítěz nájezdů +1 b.). Domácí mají levou střídačku.</p>${foot('strana 1 ze 2')}</div>
<div class="p a4">${head('Přehled podle týmů',sub)}<h2>Zápasy týmů</h2><table class="po"><tr><th>Tým</th><th>Sobota 27. 3.</th><th>Neděle 28. 3.</th></tr>${M.teams.map(t=>`<tr><td>${T(t.id)}</td><td class="v">${games(t,SO)}</td><td class="v">${games(t,NE)}</td></tr>`).join('')}</table><p class="note">D = domácí (světlé dresy, levá střídačka), H = hosté (tmavé dresy).</p>${foot('strana 2 ze 2')}</div>`));
const info=(t,l)=>{const g=M.matches.filter(m=>m.home===t||m.away===t).map(m=>M.blocks.find(b=>b.match===m.id)).filter(b=>b.day===l.day);const p=g.filter(b=>b.to<=l.from).at(-1),n=g.find(b=>b.from>=l.to);
  return `<td>${p?`<b>${toHHMM(p.to)}</b> (${l.from-p.to} min)`:'ještě nehrál'}</td><td class="${n&&n.from-l.to<=50?'tight':''}">${n?`<b>${toHHMM(n.from)}</b> (${n.from-l.to} min)`:'už nehraje'}</td>`};
writeFileSync(OUT+'obedy.html',page(`<div class="p a4">${head('Obědová okna',sub)}${M.tournament.days.map(d=>`<h2>${cap(dayText(d,true))}</h2><table class="ob"><colgroup><col style="width:36mm"><col style="width:68mm"><col style="width:41mm"><col style="width:41mm"></colgroup><tr><th>Oběd</th><th>Tým</th><th>Dohraje (do oběda)</th><th>Další zápas (po obědě)</th></tr>${M.lunches.filter(l=>l.day===d).map(l=>l.teams.map((t,i)=>`<tr class="${i?'':'first'}">${i?'':`<td rowspan="${l.teams.length}" class="win">${span(l)}</td>`}<td>${T(t)}</td>${info(t,l)}</tr>`).join('')).join('')}</table>`).join('')}
<p class="note">V závorce je počet minut mezi zápasem a obědem.<br><b>Předběžné časy</b>, čekají na potvrzení restaurace. Obědvají vždy dva týmy najednou v restauraci na zimním stadionu.<br>Žlutě: nejkratší odstup do dalšího zápasu (50 minut), tyto týmy prosíme obsloužit přednostně.<br>Cena 170 Kč za oběd. Objednávky od 1. 3. do 17. 3. 2027 včetně.<br>Kontakt ke stravování: Marek Fikejs, 605 088 308, marek.fikejs@gmail.com</p>${foot('strana 1 z 1')}</div>`));
