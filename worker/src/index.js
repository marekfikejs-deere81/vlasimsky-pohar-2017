// Cloudflare Worker – HTTPS API turnaje Vlašimský pohár 2017.
// Veřejné čtení bez přihlášení; zápis jen ověřený správce (Neon Auth + admin_user) nebo tým přes svůj odkaz.
import { neon, Client } from '@neondatabase/serverless';
import { buildPublicModel } from '../../shared/public-model.js';
import { loadPublicRaw, TOURNAMENT_ID } from './queries.js';
import { ApiError } from './errors.js';
import { hashToken, isTokenShape, normalizeToken, teamOrderView, submitTeamOrder, adminSaveOrder, adminListOrders, adminGenerateLinks, adminSettings, tournamentInfo } from './orders.js';
import { addTeam, updateTeam, deleteTeam, addTip, updateTip, deleteTip, savePeriod, deletePeriod, auditLog } from './admin.js';
import { startOAuth, finishOAuth, gmailSend } from './gmail.js';
import { processOutbox, queueTest, mailStatus, adminMailAction } from './mail.js';
import { requireAdmin as requireAdminSession, login, logout, requestPasswordReset, resetPassword, signUpOwner } from './auth.js';

const requireAdmin = (request, env) => requireAdminSession(request, env, db(env));

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match, Idempotency-Key, X-Order-Token',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'ETag, X-Revision',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000' };
function json(request, env, status, body, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...corsHeaders(request, env), ...extra } });
}
async function sha1(text) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function db(env) {
  if (!env.DATABASE_URL) throw new ApiError(503, 'Databáze není nastavená.');
  const sql = neon(env.DATABASE_URL);
  return (text, params = []) => sql.query(text, params);
}
async function withClient(env, ctx, fn) {
  if (!env.DATABASE_URL) throw new ApiError(503, 'Databáze není nastavená.');
  const client = new Client(env.DATABASE_URL);
  await client.connect();
  try { return await fn(async (text, params = []) => (await client.query(text, params)).rows); }
  finally { ctx.waitUntil(client.end()); }
}
async function readJson(request) {
  if (Number(request.headers.get('Content-Length') || 0) > 10_000) throw new ApiError(413, 'Požadavek je příliš velký.');
  try { return await request.json(); } catch { throw new ApiError(400, 'Neplatná data formuláře.'); }
}

// ---------- brzdy proti hádání kódů ----------
async function orderRateLimit(request, env) {
  if (!env.ORDER_LIMIT) return;
  const { success } = await env.ORDER_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
  if (!success) throw new ApiError(429, 'Příliš mnoho pokusů. Zkus to prosím za minutu znovu.');
}
const ipHash = async (request) => (await hashToken(`ip:${request.headers.get('CF-Connecting-IP') || 'unknown'}`)).slice(0, 32);
async function withOrderFailLog(request, env, ctx, fn) {
  const [r] = await db(env)(`SELECT count(*)::int AS n FROM order_fail WHERE ip_hash = $1 AND at > now() - interval '10 minutes'`, [await ipHash(request)]);
  if (r.n >= 20) throw new ApiError(429, 'Příliš mnoho neplatných pokusů. Zkus to prosím za 10 minut znovu.');
  try { return await fn(); }
  catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      const h = await ipHash(request);
      ctx.waitUntil(db(env)(`INSERT INTO order_fail (ip_hash) VALUES ($1)`, [h]).catch(() => {}));
    }
    throw e;
  }
}
async function orderTokenHash(request, env) {
  await orderRateLimit(request, env);
  const token = normalizeToken(request.headers.get('X-Order-Token'));
  if (!isTokenShape(token)) throw new ApiError(404, 'Odkaz pro objednávku neplatí. Požádej pořadatele o nový.');
  return hashToken(token);
}

// ---------- veřejné ----------
async function publicModel(request, env) {
  const model = buildPublicModel(await loadPublicRaw(db(env)));
  const body = JSON.stringify(model);
  const etag = `"${model.revision}-${(await sha1(body)).slice(0, 16)}"`;
  const headers = { ETag: etag, 'X-Revision': String(model.revision), 'Cache-Control': 'no-cache' };
  const inm = (request.headers.get('If-None-Match') || '').split(',').map((s) => s.trim().replace(/^W\//, ''));
  if (inm.includes(etag)) return new Response(null, { status: 304, headers: { ...SECURITY_HEADERS, ...corsHeaders(request, env), ...headers } });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...corsHeaders(request, env), ...headers } });
}
async function health(request, env) {
  const started = Date.now();
  const [r] = await db(env)('SELECT revision::text AS revision, (SELECT count(*)::int FROM team) AS teams FROM tournament WHERE id = $1', [TOURNAMENT_ID]);
  return json(request, env, 200, { ok: true, env: env.ENVIRONMENT || 'unknown', revision: Number(r?.revision ?? -1), teams: r?.teams ?? 0, dbMs: Date.now() - started, auth: Boolean(env.NEON_AUTH_URL), time: new Date().toISOString() });
}

async function runMail(env, ctx) {
  try {
    await withClient(env, ctx, async (q) => {
      await q(`DELETE FROM order_fail WHERE at < now() - interval '1 day'`);
      if (!env.GOOGLE_CLIENT_ID || !env.TOKEN_ENCRYPTION_KEY) return;
      const [acc] = await q(`SELECT 1 FROM oauth_account WHERE provider = 'google'`);
      if (!acc) return;
      await processOutbox(q, env, (msg) => gmailSend(env, q, msg));
    });
  } catch (e) {
    console.error(JSON.stringify({ msg: 'mail run failed', error: String(e?.message || e) }));
  }
}

// ---------- správce: tabulka tras ----------
const ADMIN_ROUTES = [
  ['GET', /^\/api\/admin\/me$/, async (q, a) => ({ email: a.email })],
  ['GET', /^\/api\/admin\/orders$/, async (q) => ({ orders: await adminListOrders(q), settings: await tournamentInfo(q, new Date().toISOString()) })],
  ['PUT', /^\/api\/admin\/orders\/(\d+)$/, (q, a, m, b) => adminSaveOrder(q, Number(m[1]), b, a.actor, new Date().toISOString()), true],
  ['POST', /^\/api\/admin\/order-links$/, async (q, a, m, b) => ({ links: await adminGenerateLinks(q, Array.isArray(b?.teamIds) ? b.teamIds.map(Number).filter(Number.isInteger) : null, a.actor, new Date().toISOString()) })],
  ['PUT', /^\/api\/admin\/settings$/, (q, a, m, b) => adminSettings(q, b, a.actor)],
  ['POST', /^\/api\/admin\/teams$/, (q, a, m, b) => addTeam(q, b, a.actor)],
  ['PUT', /^\/api\/admin\/teams\/(\d+)$/, (q, a, m, b) => updateTeam(q, Number(m[1]), b, a.actor)],
  ['DELETE', /^\/api\/admin\/teams\/(\d+)$/, (q, a, m) => deleteTeam(q, Number(m[1]), a.actor)],
  ['POST', /^\/api\/admin\/tips$/, (q, a, m, b) => addTip(q, b, a.actor)],
  ['PUT', /^\/api\/admin\/tips\/(\d+)$/, (q, a, m, b) => updateTip(q, Number(m[1]), b, a.actor)],
  ['DELETE', /^\/api\/admin\/tips\/(\d+)$/, (q, a, m) => deleteTip(q, Number(m[1]), a.actor)],
  ['PUT', /^\/api\/admin\/matches\/(\d+)\/periods\/([12])$/, (q, a, m, b) => savePeriod(q, Number(m[1]), Number(m[2]), b, a.actor)],
  ['DELETE', /^\/api\/admin\/matches\/(\d+)\/periods\/([12])$/, (q, a, m) => deletePeriod(q, Number(m[1]), Number(m[2]), a.actor)],
  ['GET', /^\/api\/admin\/audit$/, async (q) => ({ rows: await auditLog(q) })],
  ['GET', /^\/api\/admin\/mail$/, (q) => mailStatus(q)],
  ['POST', /^\/api\/admin\/mail\/test$/, async (q, a) => { await queueTest(q, a.email); return { ok: true }; }, true],
  ['POST', /^\/api\/admin\/mail\/(\d+)\/(retry|mark-sent)$/, async (q, a, m) => {
    const r = await adminMailAction(q, Number(m[1]), m[2], a.actor);
    if (!r.ok) throw new ApiError(409, 'Tuto zprávu teď nelze takto změnit.');
    return r;
  }, true],
];

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(runMail(env, ctx)); },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });
      if (p === '/api/health' && request.method === 'GET') return await health(request, env);
      if (p === '/api/public' && request.method === 'GET') return await publicModel(request, env);

      // objednávka týmu (token v hlavičce, ne v URL)
      if (p === '/api/order' && request.method === 'GET') {
        const view = await withOrderFailLog(request, env, ctx, async () => {
          const h = await orderTokenHash(request, env);
          return withClient(env, ctx, (q) => teamOrderView(q, h, new Date().toISOString()));
        });
        return json(request, env, 200, view, { 'Cache-Control': 'no-store' });
      }
      if (p === '/api/order' && request.method === 'POST') {
        const body = await readJson(request);
        const idem = request.headers.get('Idempotency-Key');
        const res = await withOrderFailLog(request, env, ctx, async () => {
          const h = await orderTokenHash(request, env);
          return withClient(env, ctx, (q) => submitTeamOrder(q, h, body, idem, new Date().toISOString()));
        });
        ctx.waitUntil(runMail(env, ctx));
        return json(request, env, 200, res, { 'Cache-Control': 'no-store' });
      }

      // přihlášení správce (proxy na Neon Auth)
      if (p === '/api/auth/login' && request.method === 'POST') return json(request, env, 200, await login(env, db(env), await readJson(request)), { 'Cache-Control': 'no-store' });
      if (p === '/api/auth/logout' && request.method === 'POST') {
        const a = request.headers.get('Authorization') || '';
        await logout(env, a.startsWith('Bearer ') ? a.slice(7).trim() : '').catch(() => {});
        return json(request, env, 200, { ok: true });
      }
      if (p === '/api/auth/signup-owner' && request.method === 'POST') return json(request, env, 200, await signUpOwner(env, db(env), await readJson(request)));
      if (p === '/api/auth/password-reset/request' && request.method === 'POST') return json(request, env, 200, await requestPasswordReset(env, await readJson(request)));
      if (p === '/api/auth/password-reset' && request.method === 'POST') return json(request, env, 200, await resetPassword(env, await readJson(request)));

      // Gmail
      if (p === '/api/admin/gmail/callback' && request.method === 'GET') {
        const admin = `${env.PUBLIC_ORIGIN || env.AUTH_ORIGIN}${env.ADMIN_PATH}`;
        try {
          const r = await withClient(env, ctx, (q) => finishOAuth(env, q, request.url));
          return Response.redirect(`${admin}?gmail=ok&email=${encodeURIComponent(r.email)}`, 302);
        } catch (e) {
          const msg = e instanceof ApiError ? e.message : 'Párování Gmailu se nepovedlo.';
          return Response.redirect(`${admin}?gmail=error&msg=${encodeURIComponent(msg)}`, 302);
        }
      }
      if (p === '/api/admin/gmail/start' && request.method === 'POST') {
        await requireAdmin(request, env);
        return json(request, env, 200, await withClient(env, ctx, (q) => startOAuth(env, q, request.url)));
      }

      if (p.startsWith('/api/admin/')) {
        for (const [method, re, fn, mail] of ADMIN_ROUTES) {
          const m = p.match(re);
          if (!m || request.method !== method) continue;
          const admin = await requireAdmin(request, env);
          const body = ['PUT', 'POST'].includes(method) ? await readJson(request) : null;
          const res = await withClient(env, ctx, (q) => fn(q, { ...admin, actor: `admin:${admin.email}` }, m, body));
          if (mail) ctx.waitUntil(runMail(env, ctx));
          return json(request, env, 200, res, { 'Cache-Control': 'no-store' });
        }
        await requireAdmin(request, env);
        throw new ApiError(404, 'Neznámá akce.');
      }
      throw new ApiError(404, 'Stránka neexistuje.');
    } catch (e) {
      if (e instanceof ApiError) return json(request, env, e.status, { error: e.message, ...(e.data || {}) });
      console.error(JSON.stringify({ msg: 'unhandled', path: p, error: String(e?.message || e) }));
      return json(request, env, 500, { error: 'Na serveru došlo k chybě. Zkus to prosím znovu.' });
    }
  },
};
