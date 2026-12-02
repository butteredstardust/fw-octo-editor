// Pure weapon-level helpers for the browser. Mirrors services/weaponLevels.js
// (same algorithm; the curve itself comes from GET /api/weapon-levels, which
// serves data/weapon-levels.canonical.json - game build 27071276).
export const MAX_WEAPON_LEVEL = 50;
export const MAX_WEAPON_LEVEL_XP = 100000;

// levels = [{level, cumulativeXp, handlingMultiplier}] ascending. XP above the
// last level is capped (progress 1, nextLevelXp null).
export function levelForXp(xp, levels) {
  const value = Number.isFinite(Number(xp)) ? Math.max(0, Number(xp)) : 0;
  let idx = 0;
  while (idx + 1 < levels.length && value >= levels[idx + 1].cumulativeXp) idx++;
  const cur = levels[idx], next = levels[idx + 1] || null;
  return {
    level: cur.level,
    handlingMultiplier: cur.handlingMultiplier,
    nextLevelXp: next ? next.cumulativeXp : null,
    progress: next ? (value - cur.cumulativeXp) / (next.cumulativeXp - cur.cumulativeXp) : 1
  };
}

// 'Scope.Weapon.GRL01' -> 'GRL01'
export function weaponIdFromScope(scope) {
  return String(scope).replace(/^Scope\.Weapon\./, '');
}
