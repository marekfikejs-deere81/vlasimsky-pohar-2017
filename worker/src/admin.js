// Správa týmů, tipů pro rodiče a zápis výsledků (třetiny).
import { ApiError } from './errors.js';
import { withTx } from './orders.js';
import { TOURNAMENT_ID } from './queries.js';

const bump = (q) => q(`UPDATE tournament SET revision = revision + 1 WHERE id = $1`, [TOURNAMENT_ID]);
const audit = (q, actor, action, before, after) =>
  q(`INSERT INTO audit_log (actor, action, before, after) VALUES ($1, $2, $3, $4)`, [actor, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]);

// ---------- týmy ----------
export const MAX_TEAMS = 8;

function teamInput(b) {
  const name = String(b?.name ?? '').trim().replace(/\s+/g, ' ');
  const code = String(b?.code ?? '').trim().toUpperCase();
  const line1 = String(b?.line1 ?? '').trim() || name;
  const line2 = String(b?.line2 ?? '').trim();
  const color = String(b?.color ?? '#6b7280').trim();
  const logo = String(b?.logo ?? '').trim() || 'loga/web/TBD.png';
  const bad = [];
  if (name.length < 2 || name.length > 80) bad.push('Název týmu 2–80 znaků.');
  if (!/^[A-Z]{2,4}$/.test(code)) bad.push('Zkratka 2–4 velká písmena bez diakritiky.');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) bad.push('Barva ve tvaru #rrggbb.');
  if (!/^(loga\/web\/[A-Za-z0-9_-]+\.(png|webp|jpg)|https:\/\/\S+)$/.test(logo)) bad.push('Logo: cesta loga/web/XXX.png nebo https adresa.');
  if (bad.length) throw new ApiError(422, bad.join(' '));
  return { name, code, line1, line2, color, logo };
}

export async function addTeam(q, body, actor) {
  const t = teamInput(body);
  return withTx(q, async () => {
    const [{ n }] = await q(`SELECT count(*)::int AS n FROM team`);
    if (n >= MAX_TEAMS) throw new ApiError(409, `Turnaj má nejvýše ${MAX_TEAMS} týmů.`);
    const [dup] = await q(`SELECT 1 FROM team WHERE code = $1`, [t.code]);
    if (dup) throw new ApiError(409, 'Tato zkratka už existuje.');
    const [row] = await q(
      `INSERT INTO team (code, name, line1, line2, color, web_logo, sort) VALUES ($1,$2,$3,$4,$5,$6,(SELECT COALESCE(max(sort),0)+1 FROM team)) RETURNING id`,
      [t.code, t.name, t.line1, t.line2, t.color, t.logo]);
    await audit(q, actor, 'team.add', null, { id: row.id, ...t });
    await bump(q);
    return { id: row.id, ...t };
  });
}

export async function updateTeam(q, id, body, actor) {
  const t = teamInput(body);
  return withTx(q, async () => {
    const [before] = await q(`SELECT * FROM team WHERE id = $1 FOR UPDATE`, [id]);
    if (!before) throw new ApiError(404, 'Neznámý tým.');
    const [dup] = await q(`SELECT 1 FROM team WHERE code = $1 AND id <> $2`, [t.code, id]);
    if (dup) throw new ApiError(409, 'Tato zkratka už existuje.');
    await q(`UPDATE team SET code=$2, name=$3, line1=$4, line2=$5, color=$6, web_logo=$7 WHERE id=$1`, [id, t.code, t.name, t.line1, t.line2, t.color, t.logo]);
    await audit(q, actor, 'team.update', before, t);
    await bump(q);
    return { id: Number(id), ...t };
  });
}

/** Tým lze smazat jen bez objednávky a bez zápasu v rozpisu. */
export async function deleteTeam(q, id, actor) {
  return withTx(q, async () => {
    const [t] = await q(`SELECT * FROM team WHERE id = $1 FOR UPDATE`, [id]);
    if (!t) throw new ApiError(404, 'Neznámý tým.');
    const [o] = await q(`SELECT 1 FROM team_order WHERE team_id = $1`, [id]);
    if (o) throw new ApiError(409, 'Tým už má objednávku – nejdřív ji vyřeš s pořadatelem.');
    const [m] = await q(`SELECT 1 FROM match WHERE home_team = $1 OR away_team = $1`, [id]);
    if (m) throw new ApiError(409, 'Tým je v rozpisu zápasů.');
    await q(`DELETE FROM team_access WHERE team_id = $1`, [id]);
    await q(`DELETE FROM team WHERE id = $1`, [id]);
    await audit(q, actor, 'team.delete', t, null);
    await bump(q);
    return { ok: true };
  });
}

// ---------- tipy pro rodiče ----------
function tipInput(b) {
  const s = (k, max) => String(b?.[k] ?? '').trim().slice(0, max);
  const t = { title: s('title', 120), body: s('body', 600), address: s('address', 200), url: s('url', 400), web: s('web', 400) };
  if (t.title.length < 2) throw new ApiError(422, 'Vyplň název.');
  for (const u of [t.url, t.web]) if (u && !/^https?:\/\//.test(u)) throw new ApiError(422, 'Odkaz musí začínat https://');
  return t;
}
export async function addTip(q, body, actor) {
  const t = tipInput(body);
  const [r] = await q(`INSERT INTO parent_tip (title, body, address, url, web_url, sort) VALUES ($1,$2,$3,$4,$5,(SELECT COALESCE(max(sort),0)+1 FROM parent_tip)) RETURNING id`,
    [t.title, t.body, t.address, t.url, t.web]);
  await audit(q, actor, 'tip.add', null, t); await bump(q);
  return { id: r.id, ...t };
}
export async function updateTip(q, id, body, actor) {
  const t = tipInput(body);
  const r = await q(`UPDATE parent_tip SET title=$2, body=$3, address=$4, url=$5, web_url=$6 WHERE id=$1 RETURNING id`, [id, t.title, t.body, t.address, t.url, t.web]);
  if (!r.length) throw new ApiError(404, 'Tip nenalezen.');
  await audit(q, actor, 'tip.update', null, t); await bump(q);
  return { id: Number(id), ...t };
}
export async function deleteTip(q, id, actor) {
  await q(`DELETE FROM parent_tip WHERE id = $1`, [id]);
  await audit(q, actor, 'tip.delete', { id }, null); await bump(q);
  return { ok: true };
}

// ---------- výsledky ----------
/** Zapíše/opraví třetinu. body = { home, away, shootout: 'home'|'away'|null } */
export async function savePeriod(q, matchId, no, body, actor) {
  const g = (v) => (Number.isInteger(v) && v >= 0 && v <= 99 ? v : NaN);
  const home = g(body?.home), away = g(body?.away);
  const shootout = body?.shootout === 'home' || body?.shootout === 'away' ? body.shootout : null;
  if (Number.isNaN(home) || Number.isNaN(away)) throw new ApiError(422, 'Skóre musí být celé číslo 0–99.');
  if (home !== away && shootout) throw new ApiError(422, 'Nájezdy jen při remíze ve třetině.');
  if (home === away && !shootout) throw new ApiError(422, 'Při remíze vyber vítěze nájezdů (bod navíc).');
  return withTx(q, async () => {
    const [m] = await q(`SELECT id FROM match WHERE id = $1`, [matchId]);
    if (!m) throw new ApiError(404, 'Neznámé utkání.');
    const [before] = await q(`SELECT home_goals, away_goals, shootout FROM period WHERE match_id = $1 AND no = $2 FOR UPDATE`, [matchId, no]);
    await q(`INSERT INTO period (match_id, no, home_goals, away_goals, shootout, confirmed_by) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (match_id, no) DO UPDATE SET home_goals = EXCLUDED.home_goals, away_goals = EXCLUDED.away_goals,
               shootout = EXCLUDED.shootout, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now()`,
      [matchId, no, home, away, shootout, actor]);
    await audit(q, actor, 'period.save', before ? { matchId, no, ...before } : null, { matchId, no, home, away, shootout });
    await bump(q);
    return { ok: true };
  });
}
export async function deletePeriod(q, matchId, no, actor) {
  await q(`DELETE FROM period WHERE match_id = $1 AND no = $2`, [matchId, no]);
  await audit(q, actor, 'period.delete', { matchId, no }, null); await bump(q);
  return { ok: true };
}

export async function auditLog(q) {
  return q(`SELECT id, at, actor, action, before, after FROM audit_log ORDER BY id DESC LIMIT 200`);
}
