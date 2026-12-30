// PDF souhrn obědů (A4) jako příloha e-mailu a ke stažení v Adminu.
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { portions, dayPortions, totalPrice, czk, deadlineText, dateText } from '../../shared/orders.js';
import { dayText, toHHMM } from '../../shared/schedule.js';

export async function lunchPdf({ rows, tournament: t, lunches, M }, fonts, stampText) {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const R = await pdf.embedFont(fonts.regular, { subset: true }), B = await pdf.embedFont(fonts.bold, { subset: true });
  const p = pdf.addPage([595.28, 841.89]), navy = rgb(0.082, 0.141, 0.29), grey = rgb(0.33, 0.44, 0.52), pale = rgb(0.93, 0.96, 0.98), X = 40, W = 515;
  pdf.setTitle('Souhrn obědů – Turnaj 4. tříd'); let y = 790;
  const put = (s, x, yy, size = 10, f = R, color = navy) => p.drawText(String(s), { x, y: yy, size, font: f, color });
  const mid = (s, x, w, yy, size = 10, f = R, color = navy) => put(s, x + (w - f.widthOfTextAtSize(String(s), size)) / 2, yy, size, f, color);
  put('Souhrn obědů', X, y, 22, B); y -= 18; put(`${t.name}, ${t.days.map((d) => dayText(d, true)).join(' a ')}`, X, y, 10, R, grey);
  y -= 14; put(`Stav k ${stampText} · uzávěrka ${deadlineText(t.lunch.closesAt)} · cena ${czk(t.lunch.price)} za oběd`, X, y, 10, R, grey); y -= 26;
  const C = [[X, 175], [X + 175, 55], [X + 230, 55], [X + 285, 55], [X + 340, 55], [X + 395, 45], [X + 440, 75]];
  const head = (a, dy, h) => { p.drawRectangle({ x: X, y: y - 6, width: W, height: h, color: navy }); a.forEach(([s, i, n = 1]) => mid(s, C[i][0], C.slice(i, i + n).reduce((q, c) => q + c[1], 0), y + dy, 9, B, rgb(1, 1, 1))); };
  head([['sobota', 1, 2], ['neděle', 3, 2]], 0, 18); y -= 17; head([['hráči', 1], ['real. tým', 2], ['hráči', 3], ['real. tým', 4], ['porcí', 5], ['cena', 6]], 0, 18); y -= 20;
  const sum = [0, 0, 0, 0];
  rows.forEach((r, i) => {
    if (i % 2) p.drawRectangle({ x: X, y: y - 6, width: W, height: 20, color: pale });
    put(r.name, X + 4, y, 9.5, B); const o = r.order;
    if (!o) put('NEOBJEDNÁNO', C[1][0] + 10, y, 9.5, B, rgb(0.64, 0.15, 0.1));
    else { ['sat_players', 'sat_staff', 'sun_players', 'sun_staff'].forEach((k, j) => { sum[j] += o[k]; mid(o[k], ...C[j + 1], y); }); mid(portions(o), ...C[5], y, 10, B); mid(czk(totalPrice(o, t.lunch.price)), ...C[6], y); }
    y -= 20;
  });
  p.drawLine({ start: { x: X, y: y + 13 }, end: { x: X + W, y: y + 13 }, thickness: 1.2, color: navy });
  const all = sum.reduce((a, b) => a + b); put('CELKEM', X + 4, y, 10, B); sum.forEach((n, j) => mid(n, ...C[j + 1], y, 10, B)); mid(all, ...C[5], y, 11, B); mid(czk(all * t.lunch.price), ...C[6], y, 10, B); y -= 34;
  t.days.forEach((d, i) => {
    put(`${dayText(d)[0].toUpperCase()}${dayText(d, true).slice(1)}`, X, y, 13, B); y -= 15; put(`Menu: ${t.lunch.menu[d] || 'zatím neurčeno'}`.slice(0, 95), X, y, 9.5, R, grey); y -= 18;
    for (const l of lunches.filter((x) => x.day === d)) { put(`${toHHMM(l.from)}–${toHHMM(l.to)}`, X, y, 10.5, B); put(l.teams.map((id) => { const r = rows.find((x) => x.id === id); return `${r.name} (${r.order ? `${dayPortions(r.order, i)} porcí` : 'neobjednáno'})`; }).join('  +  '), X + 82, y, 9.5); y -= 17; }
    y -= 12;
  });
  put('Časy obědů jsou předběžné, můžou se posunout podle průběhu zápasů. Obědvají vždy dva týmy najednou.', X, 48, 8.5, R, grey);
  put(`Kontakt: ${t.lunch.contact.name}, ${t.lunch.contact.phone}, ${t.lunch.contact.email}`, X, 36, 8.5, R, grey);
  return pdf.save();
}
