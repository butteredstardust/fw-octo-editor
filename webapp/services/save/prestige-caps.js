'use strict';

// Prestige-progress cap per level, from data/prestige-levels.canonical.json
// (DT_PrestigeLevels, build 27071276). `DataWindow.Limit` XP is capped at the
// current level's cap in-game ("TO NEXT PRESTIGE 560,400/560,400").
// Level 0 (no prestige yet) has no row of its own; it is treated as working
// toward level 1 and uses level 1's cap. Levels above 50 use level 50's cap.
const TABLE = require('../../data/prestige-levels.canonical.json');

const CAPS = new Map(TABLE.levels.map(row => [row.level, row.xpLimit]));
const MIN_LEVEL = Math.min(...CAPS.keys());
const MAX_LEVEL = Math.max(...CAPS.keys());

function prestigeXpCap(level) {
  const lvl = Number.isFinite(Number(level)) ? Math.trunc(Number(level)) : 0;
  return CAPS.get(Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, lvl)));
}

module.exports = { prestigeXpCap };
