'use strict';
// Weapon level curve (levels 1-50), extracted from the game's
// DT_<wpn>_WeaponPartUnlocks tables (build 27071276). See
// data/weapon-levels.canonical.json for provenance. Loaded and validated at
// require time so a corrupt data file fails the boot, not a request.
const data = require('../data/weapon-levels.canonical.json');

const MAX_LEVEL = 50;
const MAX_LEVEL_XP = 100000;

function validateWeaponLevels(d) {
  const fail = msg => { throw new Error(`weapon-levels.canonical.json invalid: ${msg}`); };
  if (!d || !Array.isArray(d.levels) || d.levels.length !== MAX_LEVEL) fail(`expected ${MAX_LEVEL} levels`);
  d.levels.forEach((row, i) => {
    if (row.level !== i + 1) fail(`level ${i + 1} out of order`);
    if (!Number.isFinite(row.cumulativeXp) || !Number.isFinite(row.handlingMultiplier)) fail(`level ${row.level} has a non-numeric value`);
    if (i > 0 && !(row.cumulativeXp > d.levels[i - 1].cumulativeXp)) fail(`cumulativeXp not strictly increasing at level ${row.level}`);
  });
  if (d.levels[0].cumulativeXp !== 0) fail('level 1 must be 0 XP');
  if (d.levels[MAX_LEVEL - 1].cumulativeXp !== MAX_LEVEL_XP) fail(`level ${MAX_LEVEL} must be ${MAX_LEVEL_XP} XP`);
  if (!Array.isArray(d.flatHandlingWeapons)) fail('flatHandlingWeapons missing');
  return d;
}

validateWeaponLevels(data);

// Pure: level, handling multiplier, next-level threshold and 0..1 progress for
// a weapon XP total. XP above level 50 is capped (progress 1, nextLevelXp null).
function levelForXp(xp, levels = data.levels) {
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

function getWeaponLevels() {
  return {
    schemaVersion: data.schemaVersion,
    gameBuild: data.gameBuild,
    maxLevel: MAX_LEVEL,
    maxLevelXp: MAX_LEVEL_XP,
    levels: data.levels.map(l => ({ ...l })),
    flatHandlingWeapons: [...data.flatHandlingWeapons]
  };
}

module.exports = { levelForXp, getWeaponLevels, validateWeaponLevels, MAX_LEVEL, MAX_LEVEL_XP };
