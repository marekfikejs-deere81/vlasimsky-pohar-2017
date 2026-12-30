// API turnaje. Číst veřejná data smí každý, zapisovat jen přihlášený správce.
import { neon, Client } from '@neondatabase/serverless';
import web from '../../config/web.json';
import tournament from '../../data/turnaj.json';
import streams from '../../data/prenosy.json';
import teamFiles from '../../data/tymy.json';
import { loadRaw, modelFromDb } from '../../shared/db-model.js';
import { pragueParts, toMinutes } from '../../shared/schedule.js';
import { ApiError } from './errors.js';
import * as A from './actions.js';
import * as L from './lunch.js';
import * as P from './people.js';
import * as E from './extras.js';
import * as C from './scorer.js';
import { processOutbox, mailStatus, retryMail } from './mail.js';
import { startOAuth, finishOAuth, gmailSend } from './gmail.js';
import { lunchPdf } from './pdf.js';
import { stamp, dateText } from '../../shared/orders.js';
import fontRegular from '../fonts/DejaVuSans.ttf';
import fontBold from '../fonts/DejaVuSans-Bold.ttf';
import { requireAdmin, login, logout, requestPasswordReset, resetPassword, signUpOwner } from './auth.js';

const PUBLIC_URL = new URL(web.customDomain ? `https://${web.customDomain}/` : web.publicUrl);
const ORIGINS = new Set([PUBLIC_URL.origin, new URL(web.publicUrl).origin]);
const statics = { tournament, streams, teamFiles, url: PUBLIC_URL.href };
const page = (env, file, hash = '') => { const u = new URL(file, PUBLIC_URL); if (env.ENVIRONMENT === 'test') u.searchParams.set('api', 'test'); return u.href + (hash && `#${hash}`); };
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000' };

function cors(request, env) {
  const o = request.headers.get('Origin');
  if (!o || !(ORIGINS.has(o) || (env.ENVIRONMENT === 'test' && /^http:\/\/localhost:\d+$/.test(o)))) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match, X-Test-Time, X-Order-Token, X-Name',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'ETag, X-Server-Time', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
  };
}
const json = (request, env, body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY, ...cors(request, env), ...extra } });

const reader = (env) => { const sql = neon(env.DATABASE_URL); return (t, p = []) => sql.query(t, p); };
async function withClient(env, ctx, fn) {
  const c = new Client(env.DATABASE_URL);
  await c.connect();
  try { return await fn(async (t, p = []) => (await c.query(t, p)).rows); } finally { ctx.waitUntil(c.end()); }
}
async function body(request) {
  const s = await request.text();
  if (s.length > 20000) throw new ApiError(413, 'Požadavek je příliš velký.');
  try { return JSON.parse(s || '{}'); } catch { throw new ApiError(400, 'Neplatná data formuláře.'); }
}
/** Teď v Praze. Jen v testu jde čas podstrčit, aby šly zkoušet posuny před turnajem. */
function nowOf(request, env) {
  const t = env.ENVIRONMENT === 'test' && /^(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2})$/.exec(request.headers.get('X-Test-Time') || '');
  if (t) return { day: t[1], minute: toMinutes(t[2]) };
  const n = pragueParts(new Date());
  return { day: n.day, minute: Math.floor(n.minute) };
}

// Stovky telefonů se neptají databáze každý zvlášť. V den turnaje 2 s (web se ptá po 5 s), jinak 20 s.
let cache = null;
async function publicData(env, fresh) {
  const ttl = env.ENVIRONMENT === 'test' || tournament.days.includes(pragueParts(new Date()).day) ? 2000 : 20000, at = Date.now();
  if (!fresh && cache && at - cache.at < ttl) return cache;
  const text = JSON.stringify(modelFromDb(await loadRaw(reader(env)), statics));
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const next = { at, text, etag: `"${[...new Uint8Array(d)].slice(0, 10).map((x) => x.toString(16).padStart(2, '0')).join('')}"` };
  if (!cache || cache.at <= at) cache = next;
  return next;
}

const summaryPdf = async (q, now) => lunchPdf(await L.summaryData(q, statics), { regular: fontRegular, bold: fontBold }, `${dateText(now.day)} ${stamp(now).slice(11).replace(/^0/, '')}`);
/** Souhrny, na které přišel čas, a odeslání fronty. Běží po každém zápisu a každou hodinu z cronu. */
async function runMail(env, ctx) {
  try {
    await withClient(env, ctx, async (q) => {
      const n = pragueParts(new Date()), now = { day: n.day, minute: Math.floor(n.minute) };
      await L.queueDueSummary(q, now, statics);
      if (!env.GOOGLE_CLIENT_ID || !env.TOKEN_ENCRYPTION_KEY || !(await q('SELECT 1 FROM oauth_account')).length) return;
      await processOutbox(q, env, (m) => gmailSend(env, q, m), async () => [{ filename: 'souhrn-obedu.pdf', mime: 'application/pdf', data: await summaryPdf(q, now) }]);
    });
  } catch (e) { console.error(JSON.stringify({ msg: 'pošta', error: String(e?.message || e) })); }
}
/** Hádání týmových kódů: 20 špatných z jedné adresy za 10 minut a dost. Ukládá se jen otisk adresy, na den. */
async function guarded(request, env, ctx, fn) {
  const ip = (await L.sha256(`ip:${request.headers.get('CF-Connecting-IP') || '-'}`)).slice(0, 32), q = reader(env);
  if ((await q(`SELECT count(*)::int AS n FROM link_fail WHERE ip_hash = $1 AND at > now() - interval '10 minutes'`, [ip]))[0].n >= 20) throw new ApiError(429, 'Příliš mnoho neplatných pokusů. Zkus to za 10 minut.');
  try { return await fn(); } catch (e) { if (e instanceof ApiError && e.status === 404) ctx.waitUntil(q('INSERT INTO link_fail (ip_hash) VALUES ($1)', [ip]).catch(() => {})); throw e; }
}

const ADMIN = [
  ['GET', /^\/state$/, async ({ q, now }) => ({ stays: await A.adminStays(q), undo: await A.undoInfo(q, now), requests: await P.adminRequests(q), scorer: await C.adminInfo(q), lunch: await L.adminOrders(q) })],
  ['GET', /^\/audit$/, async ({ q }) => ({ rows: await A.auditLog(q) })],
  ['GET', /^\/mail$/, ({ q, env }) => mailStatus(q, env)],
  ['POST', /^\/mail\/test$/, async ({ q, who }) => { await L.enqueue(q, 'test', `test:${Date.now()}`, who, null, { subject: 'Zkušební e-mail – Turnaj 4. tříd', body: 'Odesílání pošty z webu turnaje funguje.' }); return { ok: true }; }],
  ['POST', /^\/mail\/(\d+)\/retry$/, ({ q, m }) => retryMail(q, +m[1])],
  ['POST', /^\/gmail\/start$/, ({ q, env, request }) => startOAuth(env, q, request.url)],
  ['PUT', /^\/orders\/(\d+)$/, ({ q, m, b, who }) => L.adminSaveOrder(q, +m[1], b, who, statics)],
  ['DELETE', /^\/orders\/(\d+)$/, ({ q, m, who }) => L.deleteOrder(q, +m[1], who)],
  ['PUT', /^\/lunch-settings$/, ({ q, b, who }) => L.lunchSettings(q, b, who)],
  ['PUT', /^\/lunch-windows\/(\d+)$/, ({ q, m, b, who }) => L.lunchWindow(q, +m[1], b, who, statics)],
  ['POST', /^\/links$/, ({ q, b, who }) => L.makeLinks(q, b, who)],
  ['POST', /^\/summary$/, ({ q, who }) => L.queueSummaryNow(q, statics, who)],
  ['POST', /^\/requests\/(\d+)$/, ({ q, m, b, who }) => P.decide(q, +m[1], b, who, statics)],
  ['PUT', /^\/matches\/(\d+)\/periods\/([12])$/, ({ q, m, b, who }) => A.savePeriod(q, +m[1], +m[2], b, who)],
  ['DELETE', /^\/matches\/(\d+)\/periods\/([12])$/, ({ q, m, who }) => A.deletePeriod(q, +m[1], +m[2], who)],
  ['POST', /^\/scorer$/, ({ q, who }) => C.newLink(q, who)],
  ['DELETE', /^\/scorer$/, ({ q, who }) => C.revoke(q, who)],
  ['POST', /^\/scorer\/return\/(\d+)$/, ({ q, m, who, now }) => C.giveBack(q, +m[1], who, now)],
  ['PUT', /^\/order$/, ({ q, b, who }) => A.setManualOrder(q, b, who)],
  ['PUT', /^\/lots$/, ({ q, b, who }) => A.setLots(q, b, who)],
  ['DELETE', /^\/lots$/, ({ q, who }) => A.clearLots(q, who)],
  ['POST', /^\/schedule$/, ({ q, b, who, now }) => A.applySchedule(q, b, who, now)],
  ['POST', /^\/schedule\/undo$/, ({ q, b, who, now }) => A.undoSchedule(q, b, who, now)],
  ['PUT', /^\/teams\/(\d+)$/, ({ q, m, b, who }) => A.updateTeam(q, +m[1], b, who)],
  ['PUT', /^\/stays\/(\d+)$/, ({ q, m, b, who }) => A.updateStay(q, +m[1], b, who)],
  ['PUT', /^\/stays-sample$/, ({ q, b, who }) => A.setStaysSample(q, b, who)],
  ['POST', /^\/tips$/, ({ q, b, who }) => A.saveTip(q, null, b, who)],
  ['PUT', /^\/tips\/(\d+)$/, ({ q, m, b, who }) => A.saveTip(q, +m[1], b, who)],
  ['DELETE', /^\/tips\/(\d+)$/, ({ q, m, who }) => A.deleteTip(q, +m[1], who)],
  ['POST', /^\/tips\/(\d+)\/move$/, ({ q, m, b, who }) => A.moveTip(q, +m[1], Number(b.dir), who)],
  ['GET', /^\/visits$/, async ({ q }) => ({ rows: await E.visits(q) })],
  ['POST', /^\/sponsors$/, ({ q, bytes, who, request }) => E.addSponsor(q, bytes, decodeURIComponent(request.headers.get('X-Name') || ''), who), E.MAX_SPONSOR],
  ['PUT', /^\/sponsors\/(\d+)$/, ({ q, m, b, who }) => E.updateSponsor(q, +m[1], b, who)],
  ['PUT', /^\/sponsors\/(\d+)\/(logo|led)$/, ({ q, m, bytes, who }) => E.sponsorLogo(q, +m[1], m[2] === 'led', bytes, who), E.MAX_SPONSOR],
  ['DELETE', /^\/sponsors\/(\d+)$/, ({ q, m, who }) => E.deleteSponsor(q, +m[1], who)],
  ['POST', /^\/sponsors\/(\d+)\/move$/, ({ q, m, b, who }) => E.moveSponsor(q, +m[1], Number(b.dir), who)],
  ['PUT', /^\/stadium$/, ({ q, b, who }) => E.stadiumSettings(q, b, who)],
  ['PUT', /^\/streams$/, ({ q, b, who }) => E.setStreams(q, b, who)],
  ['PUT', /^\/propozice$/, ({ q, bytes, who }) => E.savePropozice(q, bytes, who), E.MAX_PDF],
  ['DELETE', /^\/propozice$/, ({ q, who }) => E.resetPropozice(q, who)],
  ['PUT', /^\/logo\/(\d+)\/(web|stadium)$/, ({ q, m, bytes, who }) => A.saveLogo(q, +m[1], m[2], bytes, who), 1048576],
  ['DELETE', /^\/logo\/(\d+)\/(web|stadium)$/, ({ q, m, who }) => A.resetLogo(q, +m[1], m[2], who)],
];

async function handle(request, env, ctx) {
  const { pathname: p } = new URL(request.url), method = request.method;
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request, env) });
  if (!env.DATABASE_URL) throw new ApiError(503, 'Databáze není nastavená.');
  if (method === 'GET' && p === '/api/health') {
    const [r] = await reader(env)('SELECT revision::int AS revision, (SELECT count(*)::int FROM team) AS teams, (SELECT count(*)::int FROM admin_user) AS admins FROM tournament');
    return json(request, env, { ok: true, env: env.ENVIRONMENT, ...r });
  }
  if (method === 'GET' && p === '/api/public') {
    const d = await publicData(env, request.headers.has('Authorization')); // správce vidí svůj zápis hned
    const h = { ETag: d.etag, 'X-Server-Time': String(Date.now()), 'Cache-Control': 'no-cache', ...SECURITY, ...cors(request, env) };
    if ((request.headers.get('If-None-Match') || '').includes(d.etag)) return new Response(null, { status: 304, headers: h });
    return new Response(d.text, { headers: { 'Content-Type': 'application/json; charset=utf-8', ...h } });
  }
  const img = method === 'GET' && p.match(/^\/api\/sponzor\/(\d+)(\/led)?$/);
  if (img || (method === 'GET' && p === '/api/propozice.pdf')) {
    const [r] = img ? await reader(env)(`SELECT ${img[2] ? 'led_mime' : 'mime'} AS mime, encode(${img[2] ? 'led_bytes' : 'bytes'}, 'base64') AS b FROM sponsor WHERE id = $1`, [+img[1]]) : await reader(env)(`SELECT 'application/pdf' AS mime, encode(bytes, 'base64') AS b FROM document WHERE id = 'propozice'`);
    if (!r?.b) throw new ApiError(404, 'Soubor nenalezen.');
    return new Response(Uint8Array.from(atob(r.b.replace(/\s/g, '')), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': r.mime, ...SECURITY, ...cors(request, env), ...(img ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" } : { 'Content-Disposition': 'inline; filename="Turnaj2017_propozice.pdf"' }), 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public, max-age=86400' } });
  }
  if (method === 'POST' && p === '/api/navsteva') { // jen počítadlo dne; kdo nechce být počítaný, se nepočítá
    const k = (await request.text()).slice(0, 10), o = cors(request, env);
    if (['web', 'qr', 'stadion'].includes(k) && o['Access-Control-Allow-Origin'] && request.headers.get('Sec-GPC') !== '1' && request.headers.get('DNT') !== '1' && (!env.STAT_LIMIT || (await env.STAT_LIMIT.limit({ key: 'stat' })).success))
      ctx.waitUntil(E.countVisit(reader(env), pragueParts(new Date()).day, k).catch(() => {}));
    return new Response(null, { status: 204, headers: o });
  }
  const logo = method === 'GET' && p.match(/^\/api\/logo\/(\d+)\/(web|stadium)$/);
  if (logo) {
    const [r] = await reader(env)(`SELECT mime, encode(bytes, 'base64') AS b FROM team_logo WHERE team_id = $1 AND variant = $2`, [+logo[1], logo[2]]);
    if (!r) throw new ApiError(404, 'Logo nenalezeno.');
    return new Response(Uint8Array.from(atob(r.b.replace(/\s/g, '')), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': r.mime, ...SECURITY, ...cors(request, env), 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public, max-age=86400' } });
  }
  if (method === 'POST' && p.startsWith('/api/auth/')) {
    const e = { ...env, PUBLIC_URL }, what = p.slice(10);
    if (what === 'logout') { await logout(e, (request.headers.get('Authorization') || '').replace(/^Bearer /, '')).catch(() => {}); return json(request, env, { ok: true }); }
    if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || '-' })).success) throw new ApiError(429, 'Příliš mnoho pokusů. Zkus to za minutu.');
    const b = await body(request);
    if (what === 'login') return json(request, env, await login(e, reader(env), b));
    if (what === 'signup-owner') return json(request, env, await signUpOwner(e, reader(env), b));
    if (what === 'password-reset/request') return json(request, env, await requestPasswordReset(e, b));
    if (what === 'password-reset') return json(request, env, await resetPassword(e, b));
  }
  if (method === 'POST' && p === '/api/scorer/pair') { const b = await body(request); return json(request, env, await guarded(request, env, ctx, () => withClient(env, ctx, (q) => C.pair(q, b, nowOf(request, env))))); }
  if (p === '/api/scorer') {
    const device = request.headers.get('X-Order-Token');
    if (method === 'GET') return json(request, env, await withClient(env, ctx, (q) => C.state(q, device, nowOf(request, env))));
    if (method === 'POST') { const b = await body(request), r = await withClient(env, ctx, (q) => C.op(q, device, b, nowOf(request, env))); cache = null; return json(request, env, r); }
  }
  if (p === '/api/order') {
    const token = request.headers.get('X-Order-Token'), now = nowOf(request, env);
    if (method === 'GET') return json(request, env, await guarded(request, env, ctx, () => withClient(env, ctx, (q) => L.orderView(q, token, now, statics))));
    if (method === 'POST') {
      const b = await body(request), r = await guarded(request, env, ctx, () => withClient(env, ctx, (q) => L.submitOrder(q, token, b, now, statics)));
      cache = null; ctx.waitUntil(runMail(env, ctx)); return json(request, env, r);
    }
  }
  const pr = method === 'POST' && p.match(/^\/api\/people\/(\d+)$/);
  if (pr) {
    if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: `p:${request.headers.get('CF-Connecting-IP') || '-'}` })).success) throw new ApiError(429, 'Příliš mnoho pokusů. Zkuste to za minutu.');
    const b = await body(request), r = await withClient(env, ctx, (q) => P.requestChange(q, +pr[1], b, nowOf(request, env), { tournament, link: (t) => page(env, 'potvrzeni.html', t) }));
    ctx.waitUntil(runMail(env, ctx)); return json(request, env, r);
  }
  if (p === '/api/people/confirm') {
    const token = request.headers.get('X-Order-Token');
    if (method === 'GET') return json(request, env, await guarded(request, env, ctx, () => withClient(env, ctx, (q) => P.requestView(q, token))));
    if (method === 'POST') { const r = await guarded(request, env, ctx, () => withClient(env, ctx, (q) => P.confirmRequest(q, token, { tournament, adminUrl: page(env, 'admin.html'), notify: env.OWNER_EMAIL }))); ctx.waitUntil(runMail(env, ctx)); return json(request, env, r); }
  }
  if (method === 'GET' && p === '/api/admin/gmail/callback') { // návrat z Google, chrání ho jednorázový state
    const u = new URL(page(env, 'admin.html'));
    try { await withClient(env, ctx, (q) => finishOAuth(env, q, request.url)); u.searchParams.set('gmail', 'ok'); ctx.waitUntil(runMail(env, ctx)); } catch (e) { u.searchParams.set('gmail', e instanceof ApiError ? e.message : 'Párování se nepovedlo.'); }
    return Response.redirect(u.href, 302);
  }
  if (method === 'GET' && p === '/api/admin/souhrn.pdf') {
    await requireAdmin(request, { ...env, PUBLIC_URL }, reader(env));
    return new Response(await withClient(env, ctx, (q) => summaryPdf(q, nowOf(request, env))), { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', ...SECURITY, ...cors(request, env) } });
  }
  if (p.startsWith('/api/admin/')) for (const [mt, re, fn, binary] of ADMIN) {
    const m = mt === method && p.slice(10).match(re);
    if (!m) continue;
    const who = (await requireAdmin(request, { ...env, PUBLIC_URL }, reader(env))).email;
    let b = null, bytes = null;
    if (binary) { if (Number(request.headers.get('Content-Length') || 0) > binary) throw new ApiError(413, `Soubor může mít nejvýš ${Math.round(binary / 1048576)} MB.`); bytes = new Uint8Array(await request.arrayBuffer()); }
    else if (method === 'PUT' || method === 'POST') b = await body(request);
    const r = await withClient(env, ctx, (q) => fn({ q, m, b, bytes, who, env, request, now: nowOf(request, env) }));
    if (method !== 'GET') { cache = null; if (/orders|summary|requests|mail/.test(p)) ctx.waitUntil(runMail(env, ctx)); }
    return json(request, env, r);
  }
  throw new ApiError(404, 'Neznámá adresa.');
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runMail(env, ctx));
    ctx.waitUntil(withClient(env, ctx, async (q) => { await q(`DELETE FROM link_fail WHERE at < now() - interval '1 day'`); await q('SELECT smazat_emaily()'); }).catch((e) => console.error(JSON.stringify({ msg: 'úklid', error: String(e?.message || e) }))));
  },
  async fetch(request, env, ctx) {
    try { return await handle(request, env, ctx); } catch (e) {
      if (e instanceof ApiError) return json(request, env, { error: e.message, ...(e.data || {}) }, e.status);
      console.error(JSON.stringify({ msg: 'chyba', path: new URL(request.url).pathname, error: String(e?.message || e) }));
      return json(request, env, { error: 'Na serveru nastala chyba. Zkus to znovu.' }, 500);
    }
  },
};
