// Pure repair-bench logic (no DOM, no FW runtime) so it can be unit-tested in node.

// One bench state model: 'empty' | 'repairing' | 'finished'.
// Prefers the server's `state`; falls back to the legacy repair.ready flag.
export function benchState(data) {
  if (data && ['empty', 'repairing', 'finished'].includes(data.state)) return data.state;
  if (!data || !data.repair) return 'empty';
  return data.repair.ready ? 'finished' : 'repairing';
}

// "Finish now" only does something while the timer is still running.
export function canSkipTimer(state) {
  return state === 'repairing';
}

// Material readiness for one recipe, independent of the bench. `benchBusy` only
// changes the wording of an otherwise ready recipe.
//   status: 'ready' (materials ok, bench free) | 'ready-waiting' (materials ok,
//   bench occupied) | 'missing'
export function recipeReadiness(recipe, { iffQty = {}, brokenQty = {} } = {}, { benchBusy = false, iffName = recipe.iff } = {}) {
  const needBroken = recipe.brokenQty || 1;
  const haveBrokenQty = brokenQty[recipe.broken] || 0;
  const haveIffQty = iffQty[recipe.iff] || 0;
  const missingBroken = Math.max(0, needBroken - haveBrokenQty);
  const missingIff = Math.max(0, recipe.iffQty - haveIffQty);
  const materialsReady = missingBroken === 0 && missingIff === 0;
  const reasons = [];
  if (missingBroken) reasons.push(needBroken > 1 ? `Need ${missingBroken} more destroyed weapon${missingBroken > 1 ? 's' : ''}` : 'Missing destroyed weapon');
  if (missingIff) reasons.push(`Need ${missingIff} more ${iffName}`);
  const status = !materialsReady ? 'missing' : (benchBusy ? 'ready-waiting' : 'ready');
  const label = status === 'ready' ? 'Ready to repair' : status === 'ready-waiting' ? 'Ready when bench is free' : reasons.join(' · ');
  return { status, materialsReady, needBroken, haveBrokenQty, haveIffQty, missingBroken, missingIff, reasons, label };
}

// filter: 'all' | 'owned' | 'ready' | 'missing'. Materials-ready recipes sort first; the
// sort is stable so recipe order is kept inside each group.
export function arrangeRecipes(rows, filter = 'all') {
  const kept = rows.filter(r => {
    if (filter === 'owned') return r.haveBrokenQty > 0;
    if (filter === 'ready') return r.materialsReady;
    if (filter === 'missing') return !r.materialsReady;
    return true;
  });
  return kept
    .map((row, index) => ({ row, index }))
    .sort((a, b) => Number(b.row.materialsReady) - Number(a.row.materialsReady) || a.index - b.index)
    .map(x => x.row);
}
