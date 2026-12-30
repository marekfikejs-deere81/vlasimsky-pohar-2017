// Tiskoviny jako PDF, skládají se v prohlížeči z aktuálních dat. Míry v mm od levého horního rohu.
import { toHHMM, dayText } from './shared/schedule.js';
import { periodPoints, flipPeriod } from './shared/ranking.js';

const MM = 72 / 25.4, NAVY = '#15244a', BLUE = '#3d8fd1', PALE = '#eaf2f9', GREY = '#51657a', LINE = '#c9d5e0', WHITE = '#ffffff';
const A4 = [210, 297], A4L = [297, 210], A3L = [420, 297], A5 = [148, 210];
const cap = (s) => s[0].toUpperCase() + s.slice(1), span = (b) => `${toHHMM(b.from)}–${toHHMM(b.to)}`;
let lib = null;
const bytes = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Nepodařilo se načíst ${u.split('?')[0]}`); return r.arrayBuffer(); });
const load = () => (lib ||= Promise.all([import('./vendor/pdf.bundle.js'), bytes('fonts/anton.ttf'), bytes('fonts/DejaVuSans.ttf'), bytes('fonts/DejaVuSans-Bold.ttf')]).catch((e) => { lib = null; throw e; }));

/** Obrázek (i SVG) → PNG na plátně. Vrací { png, w, h }. */
async function raster(src, max = 1100) {
  const blob = await fetch(src).then((r) => { if (!r.ok) throw new Error('Logo se nepodařilo načíst.'); return r.blob(); }), u = URL.createObjectURL(blob), i = new Image();
  try {
    await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(new Error('Logo se nepodařilo načíst.')); i.src = u; });
    const svg = blob.type.includes('svg'), k = svg ? max / Math.max(i.naturalWidth, i.naturalHeight) : Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    return { png: await new Promise((r) => c.toBlob(r, 'image/png')).then((b) => b.arrayBuffer()), data: c.toDataURL('image/png'), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(u); }
}
export { raster };

async function open(title) {
  const [{ PDFDocument, rgb, fontkit }, a, r, b] = await load(), pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit); pdf.setTitle(title); pdf.setAuthor('HC Rytíři Vlašim');
  const F = { h: await pdf.embedFont(a, { subset: true }), r: await pdf.embedFont(r, { subset: true }), b: await pdf.embedFont(b, { subset: true }) };
  const col = (h) => rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)), pics = new Map();
  const image = async (src, max) => { if (!pics.has(src)) { const p = await raster(src, max); pics.set(src, { im: await pdf.embedPng(p.png), w: p.w, h: p.h }); } return pics.get(src); };
  const jpg = async (src) => { if (!pics.has(src)) { const im = await pdf.embedJpg(await bytes(src)); pics.set(src, { im, w: im.width, h: im.height }); } return pics.get(src); };
  const page = ([W, H]) => {
    const p = pdf.addPage([W * MM, H * MM]), Y = (y) => (H - y) * MM;
    const o = {
      W, H, width: (s, z, f = 'r') => F[f].widthOfTextAtSize(String(s), z) / MM,
      /** Text: y = účaří. w = šířka pole pro zarovnání a případné zmenšení. */
      text(s, x, y, { z = 10, f = 'r', c = NAVY, a = 'l', w = 0, min = 5 } = {}) { s = String(s); if (w) while (z > min && o.width(s, z, f) > w) z -= 0.25; const t = o.width(s, z, f); p.drawText(s, { x: (a === 'c' ? x + (w - t) / 2 : a === 'r' ? x + w - t : x) * MM, y: Y(y), size: z, font: F[f], color: col(c) }); return z; },
      rect(x, y, w, h, { fill, line, t = 0.2 } = {}) { p.drawRectangle({ x: x * MM, y: Y(y + h), width: w * MM, height: h * MM, ...(fill ? { color: col(fill) } : {}), ...(line ? { borderColor: col(line), borderWidth: t * MM } : {}) }); },
      line(x1, y1, x2, y2, { c = LINE, t = 0.2, dash } = {}) { p.drawLine({ start: { x: x1 * MM, y: Y(y1) }, end: { x: x2 * MM, y: Y(y2) }, thickness: t * MM, color: col(c), ...(dash ? { dashArray: dash.map((d) => d * MM) } : {}) }); },
      circle(x, y, r, { fill, line, t = 1 } = {}) { p.drawCircle({ x: x * MM, y: Y(y), size: r * MM, ...(fill ? { color: col(fill) } : {}), ...(line ? { borderColor: col(line), borderWidth: t * MM } : {}) }); },
      path(d, x, y, k, fill) { p.drawSvgPath(d, { x: x * MM, y: Y(y), scale: k * MM, color: col(fill) }); },
      fit(g, x, y, w, h) { const k = Math.min(w / g.w, h / g.h), a = g.w * k, b = g.h * k; p.drawImage(g.im, { x: (x + (w - a) / 2) * MM, y: Y(y + (h + b) / 2), width: a * MM, height: b * MM }); },
      cover(g) { const k = Math.max(W / g.w, H / g.h), a = g.w * k, b = g.h * k; p.drawImage(g.im, { x: ((W - a) / 2) * MM, y: ((H - b) / 2) * MM, width: a * MM, height: b * MM }); },
      para(s, x, y, w, { z = 10, lh = 1.4, ...q } = {}) { let l = ''; for (const t of String(s).split(' ')) { const n = l ? `${l} ${t}` : t; if (l && o.width(n, z, q.f) > w) { o.text(l, x, y, { z, ...q, ...(q.a ? { w } : {}) }); y += z * lh / MM; l = t; } else l = n; } o.text(l, x, y, { z, ...q, ...(q.a ? { w } : {}) }); return y + z * lh / MM; },
    };
    return o;
  };
  return { pdf, page, image, jpg, done: async (name) => ({ name, blob: new Blob([await pdf.save()], { type: 'application/pdf' }) }) };
}
export function download({ blob, name }) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

/** ctx = { M, logo(team, variant) → adresa, url } */
const now = () => new Date().toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
async function sheet(D, ctx, size, title, n = 0, sub = '27.–28. 3. 2027 · Zimní stadion Vlašim · ročník 2017 a mladší, dívky ročník 2016') {
  const p = D.page(size), hc = await D.image(ctx.logo(ctx.M.teams[0], 'web')), cup = await D.image('loga/turnaj/turnaj.svg'), m = 12;
  p.fit(hc, m, 8, 24, 21); p.fit(cup, p.W - m - 24, 8, 24, 21); p.text(title.toUpperCase(), 40, 20, { z: 24, f: 'h', a: 'c', w: p.W - 80 }); p.text(sub, 38, 26.5, { z: 9, a: 'c', w: p.W - 76, c: GREY });
  p.line(m, 32, p.W - m, 32, { c: NAVY, t: 1 }); p.line(m, p.H - 11, p.W - m, p.H - 11);
  p.text(`HC Rytíři Vlašim · Turnaj 4. tříd · ročník 2017`, m, p.H - 7, { z: 7.5, c: GREY }); p.text(`Stav k ${now()}${n ? ` · strana ${n}` : ''}`, m, p.H - 7, { z: 7.5, c: GREY, a: 'r', w: p.W - 2 * m });
  return p;
}
const team = (M, id) => M.teams.find((t) => t.id === id), matchOf = (M, b) => M.matches.find((m) => m.id === b.match);
const head = (p, y, h, cols) => { p.rect(cols[0][1], y, cols.reduce((a, c) => a + c[2], 0), h, { fill: NAVY }); for (const [s, x, w, a = 'l'] of cols) p.text(s, a === 'l' ? x + 2 : x, y + h - 1.8, { z: 8, f: 'b', c: WHITE, a, w: a === 'l' ? w - 2 : w }); };

export async function rozpis(ctx) {
  const { M } = ctx, D = await open('Rozpis zápasů – Turnaj 4. tříd 2017'), L = Object.fromEntries(await Promise.all(M.teams.map(async (t) => [t.id, await D.image(ctx.logo(t, 'web'), 400)])));
  const p = await sheet(D, ctx, A4, 'Rozpis zápasů', 1); let y = 40;
  for (const d of M.tournament.days) {
    p.text(cap(dayText(d, true)).toUpperCase(), 12, y, { z: 14, f: 'h' }); y += 2;
    if (d === M.tournament.days[1]) { p.rect(12, y, 186, 6, { fill: '#fff1e6', line: '#e8833a' }); p.text('V noci se mění čas, v neděli se hraje od 8:00 letního času.', 15, y + 4.2, { z: 9, f: 'b', c: '#7a3400' }); y += 7.5; }
    head(p, y, 5.5, [['Č.', 12, 12, 'c'], ['Čas', 24, 32], ['Domácí (světlé dresy)', 56, 71], ['Hosté (tmavé dresy)', 127, 71]]); y += 5.5;
    for (const b of M.blocks.filter((x) => x.day === d)) {
      const m = b.match != null && matchOf(M, b), h = m ? 7.4 : b.kind === 'ice' ? 4.3 : 6.4;
      if (!m) p.rect(12, y, 186, h, { fill: b.kind === 'ice' ? PALE : '#ffefd0' });
      if (m) { p.text(m.id, 12, y + 5, { z: 10, f: 'b', a: 'c', w: 12 }); p.text(span(b), 26, y + 5, { z: 10, f: 'b' }); [[m.home, 58], [m.away, 129]].forEach(([id, x]) => { p.fit(L[id], x, y + 0.7, 9, 6); p.text(team(M, id).name, x + 11, y + 5, { z: 10, f: 'b', w: 56 }); }); }
      else { const o = { z: b.kind === 'ice' ? 8 : 9.5, f: b.kind === 'ice' ? 'r' : 'b', c: b.kind === 'ice' ? GREY : NAVY }; p.text(span(b), 26, y + h - 1.4, o); p.text(b.title, 58, y + h - 1.4, o); }
      y += h; p.line(12, y, 198, y);
    }
    y += 8;
  }
  p.text('Zápas: 2 × 20 minut čistého času. Domácí mají levou střídačku.', 12, y - 2, { z: 8.5, c: GREY });
  const q = await sheet(D, ctx, A4, 'Přehled podle týmů', 2); y = 40; head(q, y, 6, [['Tým', 12, 74], ['Sobota 27. 3.', 86, 56], ['Neděle 28. 3.', 142, 56]]); y += 6;
  for (const t of M.teams) {
    q.fit(L[t.id], 14, y + 5, 16, 11); q.text(t.name, 33, y + 12, { z: 11, f: 'b', w: 52 });
    M.tournament.days.forEach((d, i) => M.blocks.filter((b) => b.day === d && b.match != null && [matchOf(M, b).home, matchOf(M, b).away].includes(t.id)).forEach((b, k) => { const m = matchOf(M, b), home = m.home === t.id; q.text(toHHMM(b.from), 88 + i * 56, y + 6 + k * 6, { z: 10.5, f: 'b' }); q.text(`${home ? 'D' : 'H'} – ${team(M, home ? m.away : m.home).short}`, 102 + i * 56, y + 6 + k * 6, { z: 10.5 }); }));
    y += 22; q.line(12, y, 198, y);
  }
  q.text('D = domácí (světlé dresy, levá střídačka), H = hosté (tmavé dresy).', 12, y + 6, { z: 8.5, c: GREY });
  return D.done('Turnaj2017_rozpis_zapasu.pdf');
}

export async function obedy(ctx) {
  const { M, orders } = ctx, D = await open('Obědová okna – Turnaj 4. tříd 2017'), p = await sheet(D, ctx, A4, 'Obědová okna', 1), L = M.tournament.lunch; let y = 41;
  for (const [i, d] of M.tournament.days.entries()) {
    p.text(cap(dayText(d, true)).toUpperCase(), 12, y, { z: 15, f: 'h' }); if (L.menu[d]) p.text(`Menu: ${L.menu[d]}`, 80, y, { z: 9, w: 118, a: 'r', c: GREY }); y += 2.5;
    head(p, y, 6, [['Oběd', 12, 36], ['Tým', 48, 64], ['Porce', 112, 22, 'c'], ['Dohraje', 134, 32], ['Další zápas', 166, 32]]); y += 6;
    for (const l of M.lunches.filter((x) => x.day === d)) {
      p.text(span(l), 13, y + 14.5, { z: 16, f: 'h', w: 34 });
      for (const id of l.teams) {
        const mine = M.blocks.filter((b) => b.day === d && b.match != null && [matchOf(M, b).home, matchOf(M, b).away].includes(id)), a = mine.filter((b) => b.to <= l.from).at(-1), n = mine.find((b) => b.from >= l.to), o = orders?.find((x) => x.team_id === id && x.version), tight = n && n.from - l.to <= 50;
        if (tight) p.rect(166, y, 32, 11, { fill: '#ffefd0' });
        p.fit(await D.image(ctx.logo(team(M, id), 'web'), 400), 49, y + 1.5, 12, 8); p.text(team(M, id).name, 64, y + 7, { z: 10, f: 'b', w: 47 });
        p.text(o ? `${o[i ? 'sun_players' : 'sat_players']} + ${o[i ? 'sun_staff' : 'sat_staff']}` : M.orders?.[id] ? M.orders[id][d] : '–', 112, y + 7, { z: 11, f: 'b', a: 'c', w: 22 });
        p.text(a ? `${toHHMM(a.to)} (${l.from - a.to} min)` : 'ještě nehrál', 136, y + 7, { z: 9, w: 29 }); p.text(n ? `${toHHMM(n.from)} (${n.from - l.to} min)` : 'už nehraje', 168, y + 7, { z: 9, f: tight ? 'b' : 'r', w: 29 });
        y += 11; p.line(48, y, 198, y);
      }
      p.line(12, y, 198, y, { c: NAVY, t: 0.4 });
    }
    y += 11;
  }
  y = p.para(`${orders ? 'Porce = hráči + realizační tým. ' : ''}V závorce jsou minuty mezi zápasem a obědem. Žlutě: do zápasu zbývá 50 minut nebo méně, tyto týmy prosíme obsloužit přednostně. Obědvají vždy dva týmy najednou, časy se můžou posunout podle průběhu zápasů.`, 12, y - 3, 186, { z: 9 });
  p.text(`Kontakt ke stravování: ${L.contact.name}, ${L.contact.phone}`, 12, y + 1, { z: 9, f: 'b' });
  return D.done('Turnaj2017_obedova_okna.pdf');
}

/** Křížová tabulka. filled = vyplnit zapsané výsledky, jinak prázdný formulář. */
async function cross(D, ctx, p, y, filled) {
  const { M } = ctx, x0 = 12, N = 46, S = 54, cw = (p.W - 24 - N - S) / 6, H = Math.min(24, (p.H - y - 24 - 14) / 6), w3 = S / 3;
  p.rect(x0, y, p.W - 24, 14, { fill: PALE });
  for (const [i, t] of M.teams.entries()) p.fit(await D.image(ctx.logo(t, 'web'), 400), x0 + N + i * cw + 2, y + 1.5, cw - 4, 11);
  ['Skóre', 'Body', 'Pořadí'].forEach((s, i) => p.text(s, x0 + N + 6 * cw + i * w3, y + 8.5, { z: 9, f: 'b', a: 'c', w: w3 })); y += 14;
  for (const [r, t] of M.teams.entries()) {
    const top = y + r * H; p.fit(await D.image(ctx.logo(t, 'web'), 400), x0 + 1, top + H / 2 - 5, 13, 10); p.text(t.lines[0], x0 + 16, top + H / 2 - 0.5, { z: 9.5, f: 'b', w: N - 17 }); if (t.lines[1]) p.text(t.lines[1], x0 + 16, top + H / 2 + 4, { z: 9.5, f: 'b', w: N - 17 });
    for (const [c, u] of M.teams.entries()) {
      const x = x0 + N + c * cw;
      if (t.id === u.id) { p.rect(x, top, cw, H, { fill: '#dfe6ee' }); continue; }
      const m = M.matches.find((k) => [k.home, k.away].includes(t.id) && [k.home, k.away].includes(u.id)), b = M.blocks.find((k) => k.match === m.id), ps = filled ? m.periods.map((q) => (m.home === t.id ? q : flipPeriod(q))) : [];
      if (!ps.length) p.text(`${dayText(b.day).slice(0, 2)} ${toHHMM(b.from)}`, x + 1, top + 3, { z: 6.5, c: GREY });
      for (const i of [0, 1]) {
        const yy = top + (i + 1) * H / 2 - 2.4, q = ps[i];
        if (q) { p.text(`${q.home}:${q.away}${q.home === q.away && q.shootout ? ' sn' : ''}`, x, yy, { z: 12, f: 'b', a: 'c', w: cw * 0.66 }); p.text(`${periodPoints(q)[0]} b.`, x + cw * 0.6, yy, { z: 9, a: 'c', w: cw * 0.36 }); }
        else if (!filled) { p.text(':', x, yy, { z: 13, f: 'b', a: 'c', w: cw * 0.66 }); p.rect(x + cw - 8, top + (i + 1) * H / 2 - 7.3, 6.5, 6, { line: GREY }); }
      }
      p.line(x, top + H / 2, x + cw, top + H / 2, { dash: [1, 1] });
    }
    if (filled) { const q = M.table.rows.find((k) => k.id === t.id); [`${q.goalsFor}:${q.goalsAgainst}`, q.points, M.table.started ? `${q.rank}.` : '–'].forEach((s, i) => p.text(s, x0 + N + 6 * cw + i * w3, top + H / 2 + 2, { z: 13, f: 'b', a: 'c', w: w3 })); }
  }
  for (let r = 0; r <= 6; r++) p.line(x0, y + r * H, p.W - 12, y + r * H, { c: GREY, t: 0.3 });
  for (const x of [x0, ...Array.from({ length: 7 }, (_, i) => x0 + N + i * cw), ...[1, 2, 3].map((i) => x0 + N + 6 * cw + i * w3)]) p.line(x, y - 14, x, y + 6 * H, { c: GREY, t: 0.3 });
  return y + 6 * H;
}
export async function zapis(ctx) {
  const { M } = ctx, D = await open('Ruční zápis – Turnaj 4. tříd 2017');
  for (const [n, d] of M.tournament.days.entries()) {
    const p = await sheet(D, ctx, A4, `Zápis výsledků, ${dayText(d)}`, n + 1); let y = 36; const list = M.blocks.filter((b) => b.day === d && b.match != null), h = 29.5;
    for (const b of list) {
      const m = matchOf(M, b), t = [team(M, m.home), team(M, m.away)]; p.rect(12, y, 186, h - 2.5, { line: GREY, t: 0.3 }); p.rect(12, y, 23, h - 2.5, { fill: NAVY });
      p.text(toHHMM(b.from), 12, y + 12, { z: 16, f: 'h', c: WHITE, a: 'c', w: 23 }); p.text(`zápas č. ${m.id}`, 12, y + 18, { z: 7.5, c: WHITE, a: 'c', w: 23 });
      for (const i of [0, 1]) { p.fit(await D.image(ctx.logo(t[i], 'web'), 400), 37, y + 1.6 + i * 12.5, 14, 10); p.text(t[i].short, 53, y + 8.2 + i * 12.5, { z: 11, f: 'b', w: 30 }); }
      [0, 1].forEach((k) => { const x = 85 + k * 41; p.line(x - 2, y, x - 2, y + h - 2.5, { c: GREY }); p.text(`${k + 1}. poločas`, x, y + 4, { z: 7.5, f: 'b' }); p.text('nájezdy', x + 20, y + 4, { z: 7, c: GREY }); for (const i of [0, 1]) { p.rect(x, y + 5.3 + i * 10.5, 15, 9.5, { line: NAVY, t: 0.4 }); p.rect(x + 22.5, y + 7.5 + i * 10.5, 5, 5, { line: GREY }); } });
      p.line(165, y, 165, y + h - 2.5, { c: GREY }); p.text('podpis domácí', 167, y + 4, { z: 7, c: GREY }); p.text('podpis hosté', 167, y + 16.5, { z: 7, c: GREY }); p.line(165, y + 13, 198, y + 13);
      y += h;
    }
    p.text('Remíza: 3 nájezdy, pak náhlá smrt. U vítěze nájezdů zaškrtni čtvereček. Góly z nájezdů se do skóre nepíšou.', 12, y + 3.5, { z: 8.5, f: 'b' });
  }
  const p = await sheet(D, ctx, A4L, 'Křížová tabulka', 3), y = await cross(D, ctx, p, 36, false);
  p.text('Horní řádek 1. poločas, spodní 2. poločas, čtvereček = body. Výhra 2, remíza 1 (vítěz nájezdů +1), prohra 0. Skóre zapisuj z pohledu týmu v řádku.', 12, y + 5, { z: 8.5, f: 'b', w: 273 });
  return D.done('Turnaj2017_rucni_zapis.pdf');
}
export async function vysledky(ctx) {
  const { M } = ctx, D = await open('Výsledky – Turnaj 4. tříd 2017'), p = await sheet(D, ctx, A4, M.table.finished ? 'Konečné výsledky' : 'Průběžné výsledky', 1); let y = 37;
  const C = [['Poř.', 12, 16, 'c'], ['Tým', 28, 74], ['Poločasů', 102, 15, 'c'], ['V', 117, 11, 'c'], ['R', 128, 11, 'c'], ['P', 139, 11, 'c'], ['Nájezdy', 150, 16, 'c'], ['Skóre', 166, 17, 'c'], ['Body', 183, 15, 'c']]; head(p, y, 6.5, C); y += 6.5;
  for (const r of M.table.rows) {
    const c = M.table.finished ? { 1: '#ffe39a', 2: '#e3e9ef', 3: '#f3d3b5' }[r.rank] : null; if (c) p.rect(12, y, 186, 12, { fill: c });
    p.text(M.table.started ? `${r.rank}.` : '–', 12, y + 8.4, { z: 16, f: 'h', a: 'c', w: 16 }); p.fit(await D.image(ctx.logo(team(M, r.id), 'web'), 400), 29, y + 1.5, 13, 9); p.text(team(M, r.id).name, 45, y + 7.8, { z: 11, f: 'b', w: 56 });
    [r.periods, r.wins, r.draws, r.losses, r.shootoutWins, `${r.goalsFor}:${r.goalsAgainst}`, r.points].forEach((s, i) => p.text(s, C[i + 2][1], y + 7.8, { z: 11, f: i > 4 ? 'b' : 'r', a: 'c', w: C[i + 2][2] })); y += 12; p.line(12, y, 198, y);
  }
  y += 8; p.text('VÝSLEDKY ZÁPASŮ', 12, y, { z: 14, f: 'h' }); y += 2; head(p, y, 6, [['Č.', 12, 10, 'c'], ['Kdy', 22, 26], ['Zápas', 48, 88], ['1. poločas', 136, 31, 'c'], ['2. poločas', 167, 31, 'c']]); y += 6;
  for (const b of M.blocks.filter((x) => x.match != null)) {
    const m = matchOf(M, b); p.text(m.id, 12, y + 5, { z: 9, f: 'b', a: 'c', w: 10 }); p.text(`${dayText(b.day).slice(0, 2)} ${toHHMM(b.from)}`, 24, y + 5, { z: 9 }); p.text(`${team(M, m.home).name} – ${team(M, m.away).name}`, 50, y + 5, { z: 9, f: 'b', w: 85 });
    [0, 1].forEach((i) => { const q = m.periods[i]; p.text(q ? `${q.home}:${q.away}${q.shootout ? ` sn ${team(M, m[q.shootout]).code}` : ''}` : '–', 136 + i * 31, y + 5, { z: 10, f: 'b', a: 'c', w: 31 }); }); y += 7.3; p.line(12, y, 198, y);
  }
  p.text('sn = vítěz nájezdů. Každý poločas se počítá jako samostatný zápas.', 12, y + 5, { z: 8.5, c: GREY });
  await cross(D, ctx, await sheet(D, ctx, A4L, 'Křížová tabulka', 2), 38, true);
  return D.done('Turnaj2017_vysledky.pdf');
}

const PERSON = 'M0,-46 a11,11 0 1,1 0.1,0 Z M-14,-20 h28 a7,7 0 0,1 7,7 v30 a4.5,4.5 0 0,1 -9,0 v-24 h-2 v58 a5,5 0 0,1 -10,0 v-34 h-2 v34 a5,5 0 0,1 -10,0 v-58 h-2 v24 a4.5,4.5 0 0,1 -9,0 v-30 a7,7 0 0,1 7,-7 Z';
export async function cedule(ctx, a3) {
  const D = await open('Zákaz vstupu rodičů na střídačky'), p = D.page(a3 ? A3L : A4L), k = p.W / 297; p.cover(await D.jpg('grafika/pozadi.jpg'));
  p.rect(12 * k, 12 * k, 273 * k, 186 * k, { fill: WHITE, line: NAVY, t: 1.5 * k });
  const cx = 72 * k, cy = 88 * k, r = 45 * k; p.circle(cx, cy, r, { fill: WHITE, line: '#c8102e', t: 9 * k }); p.path(PERSON, cx, cy + 3 * k, 0.62 * k, NAVY);
  const q = r * 0.707; p.line(cx - q, cy - q, cx + q, cy + q, { c: '#c8102e', t: 9 * k });
  [['ZÁKAZ VSTUPU', '#c8102e', 82], ['RODIČŮ', NAVY, 82], ['NA STŘÍDAČKY', NAVY, 82]].forEach(([s, c, z], i) => p.text(s, 128 * k, (56 + i * 39) * k, { z: z * k, f: 'h', c, w: 150 * k }));
  p.rect(12 * k, 150 * k, 273 * k, 48 * k, { fill: NAVY }); p.text('Vstup jen pro hráče a realizační tým.', 55 * k, 172 * k, { z: 27 * k, f: 'b', c: WHITE, a: 'c', w: 187 * k }); p.text('Děkujeme.', 55 * k, 187 * k, { z: 27 * k, f: 'b', c: WHITE, a: 'c', w: 187 * k });
  for (const [x, s] of [[18, ctx.logo(ctx.M.teams[0], 'web')], [243, 'loga/turnaj/turnaj.svg']]) { p.rect(x * k, 156 * k, 36 * k, 36 * k, { fill: WHITE }); p.fit(await D.image(s), (x + 2) * k, 158 * k, 32 * k, 32 * k); }
  return D.done(`Turnaj2017_cedule_stridacky_${a3 ? 'A3' : 'A4'}.pdf`);
}
export async function kabiny(ctx, bg) {
  const D = await open('Loga na dveře kabin');
  for (const t of ctx.M.teams) { const p = D.page(A4); if (bg) { p.cover(await D.jpg('grafika/pozadi.jpg')); p.rect(14, 50, 182, 180, { fill: WHITE }); } p.fit(await D.image(ctx.logo(t, 'web'), 2000), bg ? 24 : 12, bg ? 60 : 30, bg ? 162 : 186, bg ? 160 : 200); if (bg) p.rect(0, 246, 210, 34, { fill: NAVY }); p.text(t.name.toUpperCase(), 10, bg ? 268 : 262, { z: 46, f: 'h', c: bg ? WHITE : NAVY, a: 'c', w: 190 }); }
  return D.done(`Turnaj2017_loga_na_kabiny${bg ? '_s_pozadim' : ''}.pdf`);
}
export async function letak(ctx, two) {
  const [D, { default: qr }] = await Promise.all([open('Leták s QR kódem'), import('./vendor/qr.bundle.js')]), Q = qr(0, 'M'); Q.addData(`${ctx.url}?z=qr`); Q.make();
  const hc = await D.image(ctx.logo(ctx.M.teams[0], 'web')), cup = await D.image('loga/turnaj/turnaj.svg'), L = ctx.M.tournament.lunch;
  const draw = (p, x) => {
    p.rect(x, 0, 148, 46, { fill: NAVY }); for (const [g, u] of [[hc, 6], [cup, 112]]) { p.rect(x + u, 8, 30, 30, { fill: WHITE }); p.fit(g, x + u + 1.5, 9.5, 27, 27); }
    p.text('TURNAJ 4. TŘÍD', x + 38, 22, { z: 26, f: 'h', c: WHITE, a: 'c', w: 72 }); p.text('ročník 2017', x + 38, 29, { z: 11, c: WHITE, a: 'c', w: 72 }); p.text('27.–28. 3. 2027 · Vlašim', x + 38, 36, { z: 10, f: 'b', c: WHITE, a: 'c', w: 72 }); p.rect(x, 46, 148, 2, { fill: BLUE });
    p.text('VÝSLEDKY ŽIVĚ V MOBILU', x + 8, 62, { z: 24, f: 'h', a: 'c', w: 132 });
    const n = Q.getModuleCount(), s = 84, c = s / n; for (let r = 0; r < n; r++) for (let a = 0, e; a < n; a = e + 1) { e = a; if (!Q.isDark(r, a)) continue; while (e + 1 < n && Q.isDark(r, e + 1)) e++; p.rect(x + 32 + a * c, 70 + r * c, (e - a + 1) * c + 0.02, c + 0.02, { fill: '#000000' }); }
    p.text(ctx.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), x + 6, 162, { z: 15, f: 'b', a: 'c', w: 136 });
    ['Program a výsledky po poločasech', 'Křížová tabulka a průběžné pořadí', 'Časy obědů, ubytování a tipy v okolí'].forEach((t, i) => { p.circle(x + 32, 172.8 + i * 8, 1.3, { fill: BLUE }); p.text(t, x + 37, 174 + i * 8, { z: 12 }); });
    p.text('Namiř fotoaparát telefonu na kód.', x + 8, 203, { z: 10, c: GREY, a: 'c', w: 132 });
  };
  const p = D.page(two ? A4L : A5); draw(p, two ? 0.25 : 0); if (two) { draw(p, 148.75); p.line(148.5, 0, 148.5, 210, { c: '#999999', dash: [3, 2] }); }
  return D.done(two ? 'Turnaj2017_letak_2xA5_na_A4.pdf' : 'Turnaj2017_letak_A5.pdf');
}
