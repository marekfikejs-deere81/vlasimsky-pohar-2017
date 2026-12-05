// Bodování a pořadí – systém každý s každým (jedna skupina, 6–8 týmů).
// Podle propozic: utkání = 2 třetiny po 20 min čistého času, každá třetina je samostatný zápas.
// Třetina: výhra 2 b., remíza 1 b. každému; po remíze nájezdy (3×) a náhlá smrt – vítěz bere 1 bod navíc.
// Góly z nájezdů se do skóre nepočítají.
//
// Pořadí při rovnosti bodů (NÁVRH – v propozicích zatím není, potvrdí pořadatel):
//   1. body ze vzájemných zápasů týmů se stejným počtem bodů (minitabulka)
//   2. rozdíl skóre ze všech zápasů
//   3. více vstřelených gólů
//   4. los pořadatele (zatím pořadí podle `sort`)

/** Body obou stran za jednu třetinu. p = { home, away, shootout: 'home'|'away'|null } */
export function periodPoints(p) {
  if (p.home > p.away) return [2, 0];
  if (p.home < p.away) return [0, 2];
  return [1 + (p.shootout === 'home' ? 1 : 0), 1 + (p.shootout === 'away' ? 1 : 0)];
}

function emptyRow(id) {
  return { id, periods: 0, wins: 0, draws: 0, losses: 0, soWins: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
}

/** Sečte třetiny pro zadané týmy (jen zápasy mezi nimi, pokud `only`). */
function tally(teamIds, matches, only = null) {
  const rows = new Map(teamIds.map((id) => [id, emptyRow(id)]));
  for (const m of matches) {
    if (only && !(only.has(m.home) && only.has(m.away))) continue;
    const h = rows.get(m.home), a = rows.get(m.away);
    if (!h || !a) continue;
    for (const p of m.periods) {
      const [ph, pa] = periodPoints(p);
      h.periods++; a.periods++;
      h.goalsFor += p.home; h.goalsAgainst += p.away;
      a.goalsFor += p.away; a.goalsAgainst += p.home;
      h.points += ph; a.points += pa;
      if (p.home > p.away) { h.wins++; a.losses++; }
      else if (p.home < p.away) { a.wins++; h.losses++; }
      else { h.draws++; a.draws++; if (p.shootout === 'home') h.soWins++; if (p.shootout === 'away') a.soWins++; }
    }
  }
  return rows;
}

/**
 * Tabulka. teams = [{ id, sort }], matches = [{ id, home, away, periods: [{home, away, shootout}] }].
 * Vrací { rows: [...s rank], started, finished }.
 */
export function standings(teams, matches) {
  const ids = teams.map((t) => t.id);
  const sortOf = new Map(teams.map((t, i) => [t.id, t.sort ?? i]));
  const all = tally(ids, matches);
  const started = matches.some((m) => m.periods.length > 0);
  const finished = matches.length > 0 && matches.every((m) => m.periods.length === 2);

  const groups = new Map();
  for (const r of all.values()) {
    if (!groups.has(r.points)) groups.set(r.points, []);
    groups.get(r.points).push(r.id);
  }
  const ordered = [];
  for (const pts of [...groups.keys()].sort((a, b) => b - a)) {
    const tied = groups.get(pts);
    if (tied.length === 1) { ordered.push(tied[0]); continue; }
    const mini = tally(tied, matches, new Set(tied));
    tied.sort((x, y) => {
      const mx = mini.get(x), my = mini.get(y), ax = all.get(x), ay = all.get(y);
      return (my.points - mx.points)
        || ((ay.goalsFor - ay.goalsAgainst) - (ax.goalsFor - ax.goalsAgainst))
        || (ay.goalsFor - ax.goalsFor)
        || (sortOf.get(x) - sortOf.get(y));
    });
    ordered.push(...tied);
  }
  // Shodné pořadí jen u úplné shody všech kritérií (pak rozhodne los).
  const key = (id) => { const r = all.get(id); return `${r.points}|${r.goalsFor - r.goalsAgainst}|${r.goalsFor}`; };
  const rows = [];
  ordered.forEach((id, i) => {
    const prev = rows[i - 1];
    const rank = prev && started && key(prev.id) === key(id) && tallyEqualMini(prev.id, id, matches, all) ? prev.rank : i + 1;
    rows.push({ ...all.get(id), rank });
  });
  return { rows, started, finished };
}

function tallyEqualMini(a, b, matches, all) {
  if (all.get(a).points !== all.get(b).points) return false;
  const mini = tally([a, b], matches, new Set([a, b]));
  return mini.get(a).points === mini.get(b).points;
}

/** Všechny dvojice každý s každým (pro kontrolu rozpisu). */
export function roundRobinPairs(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i], ids[j]]);
  return out;
}
