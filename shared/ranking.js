// Jediná implementace bodování a pořadí. Čisté funkce bez závislostí.
// Poločas = { home, away, shootout: 'home' | 'away' | null }. V poli jsou jen ZAPSANÉ poločasy (nezapsaný není 0:0).
// Rozehraný poločas má navíc live: true a do pořadí se počítá hned po každém gólu (Marek 30. 12. 2026).

/** Kritéria při rovnosti bodů. Z tohoto pole bere pořadí výpočet i text propozic (web i PDF). Schválil Marek 29. 12. 2026. */
export const TIE_CRITERIA = [
  { id: 'mutualPoints', podle: 'bodů ze vzájemných zápasů', text: 'body ze vzájemných zápasů dotčených týmů', value: (all, mini) => mini.points },
  { id: 'mutualDiff', podle: 'rozdílu branek ze vzájemných zápasů', text: 'rozdíl branek ze vzájemných zápasů', value: (all, mini) => mini.goalsFor - mini.goalsAgainst },
  { id: 'diff', podle: 'rozdílu branek ze všech zápasů', text: 'rozdíl branek ze všech zápasů', value: (all) => all.goalsFor - all.goalsAgainst },
  { id: 'goalsFor', podle: 'vstřelených branek', text: 'více vstřelených branek', value: (all) => all.goalsFor },
];
export const LOT_TEXT = 'los pořadatele';

/** Body [domácí, hosté] za poločas: výhra 2:0, remíza 1:1, po nájezdech 2:1. */
export function periodPoints(p) {
  if (p.home !== p.away) return p.home > p.away ? [2, 0] : [0, 2];
  return [1 + (p.shootout === 'home' ? 1 : 0), 1 + (p.shootout === 'away' ? 1 : 0)];
}
/** Remíza bez zapsaného vítěze nájezdů. Rozehraný poločas (live) na nájezdy ještě nečeká. */
export const awaitsShootout = (p) => !p.live && p.home === p.away && !p.shootout;
/** Zápas je uzavřený: oba poločasy zapsané a nájezdy rozhodnuté. */
export const matchFinished = (m) => m.periods.length === 2 && !m.periods.some((p) => p.live || awaitsShootout(p));
export const flipPeriod = (p) => ({ home: p.away, away: p.home, shootout: p.shootout === 'home' ? 'away' : p.shootout === 'away' ? 'home' : null, ...(p.live ? { live: true } : {}) });

/** Statistiky týmů `ids` ze zápasů, kde jsou oba soupeři v `ids`. */
export function stats(ids, matches) {
  const rows = new Map(ids.map((id) => [id, { id, periods: 0, wins: 0, draws: 0, losses: 0, shootoutWins: 0, goalsFor: 0, goalsAgainst: 0, points: 0 }]));
  const add = (r, p, pts) => {
    r.periods++; r.goalsFor += p.home; r.goalsAgainst += p.away; r.points += pts;
    if (p.home > p.away) r.wins++; else if (p.home < p.away) r.losses++; else { r.draws++; if (p.shootout === 'home') r.shootoutWins++; }
  };
  for (const m of matches) {
    const h = rows.get(m.home), a = rows.get(m.away);
    if (!h || !a) continue;
    for (const p of m.periods) { const [x, y] = periodPoints(p); add(h, p, x); add(a, flipPeriod(p), y); }
  }
  return rows;
}

function splitBy(ids, value) {
  const buckets = new Map();
  for (const id of ids) { const k = value(id); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(id); }
  return [...buckets.keys()].sort((a, b) => b - a).map((k) => buckets.get(k));
}

/**
 * Pořadí skupiny. teamIds v pořadí nasazení, lots = { teamId: číslo losu, 1 = nejlepší }.
 * Když kritérium oddělí jen část týmů, zbylá shodná skupina se posoudí znovu od prvního kritéria.
 */
export function rank(teamIds, matches, lots = {}) {
  const all = stats(teamIds, matches), ties = []; // ties = která shoda bodů se čím rozhodla, pro vysvětlení pod tabulkou
  const resolve = (ids) => {
    if (ids.length === 1) return [ids];
    const mini = stats(ids, matches), points = all.get(ids[0]).points;
    for (const c of TIE_CRITERIA) {
      const b = splitBy(ids, (id) => c.value(all.get(id), mini.get(id)));
      if (b.length > 1) {
        ties.push({ points, by: c.id, teams: b.flat().map((id) => ({ id, value: c.value(all.get(id), mini.get(id)) })) });
        return b.flatMap(resolve);
      }
    }
    const nums = ids.map((id) => lots[id]);
    const drawn = nums.every(Number.isInteger) && new Set(nums).size === ids.length;
    const groups = drawn ? splitBy(ids, (id) => -lots[id]) : [ids];
    ties.push({ points, by: drawn ? 'lot' : null, teams: groups.flat().map((id) => ({ id, value: null })) });
    return groups;
  };
  let pos = 1;
  const rows = splitBy(teamIds, (id) => all.get(id).points).flatMap(resolve).flatMap((ids) => {
    const r = pos; pos += ids.length;
    return ids.map((id) => ({ ...all.get(id), rank: r, tie: ids.length > 1 }));
  });
  return {
    rows, ties,
    started: matches.some((m) => m.periods.length > 0),
    finished: matches.length > 0 && matches.every(matchFinished),
  };
}

/**
 * Věty pod tabulku: čím se rozhodla rovnost bodů. Název týmu dodá nameOf(id).
 * Mlčí při ručním pořadí a dokud některý z dotčených týmů ještě nehrál.
 */
export function tieNotes(table, nameOf) {
  if (table.manual || !table.started) return [];
  const played = new Map(table.rows.map((r) => [r.id, r.periods]));
  const signed = (id, v) => (id !== 'mutualPoints' && id !== 'goalsFor' && v > 0 ? `+${v}` : `${v}`.replace('-', '−'));
  return (table.ties || []).filter((t) => t.teams.every((x) => played.get(x.id) > 0)).map((t) => {
    const names = t.teams.map((x) => nameOf(x.id)).join(', '), c = TIE_CRITERIA.find((x) => x.id === t.by);
    if (c) return `Shoda na ${t.points} b., pořadí podle ${c.podle}: ${t.teams.map((x) => `${nameOf(x.id)} ${signed(c.id, x.value)}`).join(', ')}.`;
    if (t.by === 'lot') return `Shoda na ${t.points} b., rozhodl ${LOT_TEXT}: ${names}.`;
    return `Úplná shoda na ${t.points} b.: ${names}. ${table.finished ? `O pořadí rozhodne ${LOT_TEXT}.` : 'Rozhodnou další zápasy, jinak los.'}`;
  });
}

/** Ruční pořadí pořadatele: příčky podle zadání, statistiky dál ze zápisů. */
export function applyManualOrder(rows, order) {
  if (!Array.isArray(order) || order.length !== rows.length || new Set(order).size !== rows.length || !order.every((id) => rows.some((r) => r.id === id))) {
    throw new Error('Ruční pořadí musí obsahovat každý tým právě jednou.');
  }
  return order.map((id, i) => ({ ...rows.find((r) => r.id === id), rank: i + 1, tie: false }));
}
