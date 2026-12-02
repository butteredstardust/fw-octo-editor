'use strict';

// Prestige row rule for the Nov 2026 game update (Steam build 27071276).
//
// Provenance: derived from a diff of a real save before/after the game's
// one-time SkillV2 migration (all six characters at prestige Level 30):
//   BEFORE: 28 rows = PlayerSkill.Prestige.Health.02..25 + SpeedBuff.01..04
//   AFTER:  29 rows = PlayerSkill.Prestige.Health.02..Health.30, all State 1
// The game deleted every SpeedBuff row itself (UserSettings
// `SkillV2.Updater.LegacyRemoved.* = 28` = 24 legacy skill rows + 4 SpeedBuff).
// Its tag table defines Health.01..50 and SpeedBuff.01..50, but the migration
// grants only Health.02..Health.<Level>; Health.01 is never granted.
// The game keeps no State-0 prestige rows, so rows above the level are absent.
//
// Rule for target level L (0..50):
//   - Health.02..Health.L exist with State 1 (none for L < 2)
//   - Health rows above L do not exist
//   - SpeedBuff rows never exist (existing ones are deleted, which brings a
//     pre-migration save in line with what the game itself does)
const PRESTIGE_MAX_LEVEL = 50;
const PRESTIGE_PREFIX = 'PlayerSkill.Prestige.';
const PRESTIGE_HEALTH_PREFIX = `${PRESTIGE_PREFIX}Health.`;
const PRESTIGE_SPEED_PREFIX = `${PRESTIGE_PREFIX}SpeedBuff.`;

function prestigeHealthRowNames(level) {
  const names = [];
  for (let n = 2; n <= level; n++) names.push(`${PRESTIGE_HEALTH_PREFIX}${String(n).padStart(2, '0')}`);
  return names;
}

module.exports = {
  PRESTIGE_MAX_LEVEL,
  PRESTIGE_PREFIX,
  PRESTIGE_HEALTH_PREFIX,
  PRESTIGE_SPEED_PREFIX,
  prestigeHealthRowNames
};
