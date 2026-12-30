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
import { requireAdmin, login, logout, requestPasswordReset, resetPassword, signUpOwner } from './auth.js';

const PUBLIC_URL = new URL(web.customDomain ? `https://${web.customDomain}/` : web.publicUrl);
const ORIGINS = new Set([PUBLIC_URL.origin, new URL(web.publicUrl).origin]);
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000' };

function cors(request, env) {
  const o = request.headers.get('Origin');
  if (!o || !(ORIGINS.has(o) || (env.ENVIRONMENT === 'test' && /^http:\/\/localhost:\d+$/.test(o)))) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match, X-Test-Time',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'ETag', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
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
  const ttl = tournament.days.includes(pragueParts(new Date()).day) ? 2000 : 20000, at = Date.now();
  if (!fresh && cache && at - cache.at < ttl) return cache;
  const text = JSON.stringify(modelFromDb(await loadRaw(reader(env)), { tournament, streams, teamFiles }));
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const next = { at, text, etag: `"${[...new Uint8Array(d)].slice(0, 10).map((x) => x.toString(16).padStart(2, '0')).join('')}"` };
  if (!cache || cache.at <= at) cache = next;
  return next;
}

const ADMIN = [
  ['GET', /^\/state$/, async ({ q, now }) => ({ stays: await A.adminStays(q), undo: await A.undoInfo(q, now) })],
  ['GET', /^\/audit$/, async ({ q }) => ({ rows: await A.auditLog(q) })],
  ['PUT', /^\/matches\/(\d+)\/periods\/([12])$/, ({ q, m, b, who }) => A.savePeriod(q, +m[1], +m[2], b, who)],
  ['DELETE', /^\/matches\/(\d+)\/periods\/([12])$/, ({ q, m, who }) => A.deletePeriod(q, +m[1], +m[2], who)],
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
  ['PUT', /^\/logo\/(\d+)\/(web|stadium)$/, ({ q, m, bytes, who }) => A.saveLogo(q, +m[1], m[2], bytes, who), true],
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
    const h = { ETag: d.etag, 'Cache-Control': 'no-cache', ...SECURITY, ...cors(request, env) };
    if ((request.headers.get('If-None-Match') || '').includes(d.etag)) return new Response(null, { status: 304, headers: h });
    return new Response(d.text, { headers: { 'Content-Type': 'application/json; charset=utf-8', ...h } });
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
  if (p.startsWith('/api/admin/')) for (const [mt, re, fn, binary] of ADMIN) {
    const m = mt === method && p.slice(10).match(re);
    if (!m) continue;
    const who = (await requireAdmin(request, { ...env, PUBLIC_URL }, reader(env))).email;
    let b = null, bytes = null;
    if (binary) { if (Number(request.headers.get('Content-Length') || 0) > 1048576) throw new ApiError(413, 'Logo může mít nejvýš 1 MB.'); bytes = new Uint8Array(await request.arrayBuffer()); }
    else if (method === 'PUT' || method === 'POST') b = await body(request);
    return json(request, env, await withClient(env, ctx, (q) => fn({ q, m, b, bytes, who, now: nowOf(request, env) })));
  }
  throw new ApiError(404, 'Neznámá adresa.');
}

export default {
  async fetch(request, env, ctx) {
    try { return await handle(request, env, ctx); } catch (e) {
      if (e instanceof ApiError) return json(request, env, { error: e.message }, e.status);
      console.error(JSON.stringify({ msg: 'chyba', path: new URL(request.url).pathname, error: String(e?.message || e) }));
      return json(request, env, { error: 'Na serveru nastala chyba. Zkus to znovu.' }, 500);
    }
  },
};
