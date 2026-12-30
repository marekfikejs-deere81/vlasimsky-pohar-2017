// Prezentace (PPTX) na stadionovou obrazovku 960 × 576, černý podklad: vyhlášení a sponzoři.
import { raster } from './tisk.js';
const PX = 1 / 96, W = 960, H = 576, COLOR = { 1: 'FFCF62', 2: 'D3DCE6', 3: 'E39A5C' };
const lib = () => (window.PptxGenJS ? Promise.resolve(window.PptxGenJS) : new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/pptxgen.bundle.js'; s.onload = () => ok(window.PptxGenJS); s.onerror = () => no(new Error('Nepodařilo se načíst knihovnu pro prezentace.')); document.head.append(s); }));
async function start(title) {
  const P = new (await lib())(); P.defineLayout({ name: 'LED', width: W * PX, height: H * PX }); P.layout = 'LED'; P.title = title; P.author = 'HC Rytíři Vlašim';
  const slide = () => { const s = P.addSlide(); s.background = { color: '000000' }; return s; };
  const put = (s, g, x, y, w, h) => { const k = Math.min(w / g.w, h / g.h); s.addImage({ data: g.data, x: (x + (w - g.w * k) / 2) * PX, y: (y + (h - g.h * k) / 2) * PX, w: g.w * k * PX, h: g.h * k * PX }); };
  const text = (s, t, x, y, w, h, size, color = 'FFFFFF') => s.addText(t, { x: x * PX, y: y * PX, w: w * PX, h: h * PX, align: 'center', valign: 'middle', margin: 0, fontFace: 'Arial', bold: true, fontSize: size, color });
  return { slide, put, text, done: async (name) => ({ name, blob: await P.write({ outputType: 'blob' }) }) };
}
/** Od 6. do 1. místa. Ostrá verze až po posledním zápase a rozhodnutých shodách. */
export async function vyhlaseni({ M, logo }, test) {
  if (!test && (!M.table.finished || M.table.rows.some((r) => r.tie))) throw new Error(M.table.finished ? 'Některé týmy jsou nerozhodně. Zapiš los v záložce Pořadí a los.' : 'Prezentace půjde stáhnout, až budou zapsané všechny zápasy včetně nájezdů. Zatím použij zkušební verzi.');
  const S = await start('Vyhlášení – Turnaj 4. tříd 2017'), order = test ? M.teams.map((t, i) => ({ id: t.id, rank: i + 1 })) : M.table.rows, hc = await raster(logo(M.teams[0], 'stadium')), cup = await raster('loga/turnaj/turnaj.svg');
  const mark = (s) => test && s.addText('ZKOUŠKA', { x: 0.12, y: 5.55, w: 2, h: 0.35, margin: 0, fontFace: 'Arial', bold: true, fontSize: 16, color: 'FF6B6B' });
  const white = (s, x, y, w, h) => s.addShape('rect', { x: x * PX, y: y * PX, w: w * PX, h: h * PX, fill: { color: 'FFFFFF' } });
  let s = S.slide(); S.put(s, hc, 24, 150, 250, 276); white(s, 690, 150, 250, 276); S.put(s, cup, 700, 160, 230, 256); S.text(s, 'VYHLÁŠENÍ VÝSLEDKŮ', 280, 130, 400, 160, 44, 'FFCF62'); S.text(s, 'Turnaj 4. tříd\nročník 2017', 280, 300, 400, 110, 30); S.text(s, '27.–28. 3. 2027', 280, 420, 400, 50, 24, 'BFE3FF'); mark(s);
  for (const r of [...order].reverse()) { const t = M.teams.find((x) => x.id === r.id); s = S.slide(); S.text(s, `${r.rank}. MÍSTO`, 0, 8, W, 96, 60, COLOR[r.rank] || 'BFE3FF'); S.put(s, await raster(logo(t, 'stadium')), 40, 112, 880, 360); S.text(s, t.name, 20, 484, 920, 80, 40); mark(s); }
  s = S.slide(); S.put(s, hc, 330, 24, 300, 220); S.text(s, 'DĚKUJEME!', 0, 260, W, 90, 60, 'FFCF62'); S.text(s, 'Všem hráčům, trenérům, rodičům a sponzorům.', 60, 360, 840, 130, 34); mark(s);
  return S.done(`Turnaj2017_vyhlaseni${test ? '_ZKOUSKA' : ''}.pptx`);
}
export async function sponzori({ M, api }) {
  if (!M.sponsors.length) throw new Error('Zatím není zadaný žádný sponzor.');
  const S = await start('Sponzoři – Turnaj 4. tříd 2017');
  for (const x of M.sponsors) S.put(S.slide(), await raster(api + x.led), 20, 20, 920, 536);
  return S.done('Turnaj2017_sponzori.pptx');
}
