// Odstupy obědů od zápasů, vždy z aktuálního rozpisu.
/** Pro tým a obědové okno: minuty od konce posledního zápasu, do dalšího zápasu a případná kolize. */
export function lunchGaps(blocks, matches, teamId, lunch) {
  const mine = matches.filter((m) => m.home === teamId || m.away === teamId)
    .map((m) => blocks.find((b) => b.match === m.id)).filter((b) => b && b.day === lunch.day);
  const before = mine.filter((b) => b.to <= lunch.from).map((b) => lunch.from - b.to);
  const after = mine.filter((b) => b.from >= lunch.to).map((b) => b.from - lunch.to);
  return {
    before: before.length ? Math.min(...before) : null,
    after: after.length ? Math.min(...after) : null,
    collision: mine.some((b) => b.from < lunch.to && b.to > lunch.from),
  };
}
