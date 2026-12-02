'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const prestigeTable = require('../data/prestige-levels.canonical.json');
const weaponLevelsData = require('../data/weapon-levels.canonical.json');
const weaponLevels = require('../services/weaponLevels');
const gameData = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'modules', 'game-data.mjs')).href);

test('PRESTIGE_XP_CAP matches the extracted DT_PrestigeLevels table (build 27071276)', async () => {
  const { PRESTIGE_XP_CAP } = await gameData();
  assert.equal(prestigeTable.gameBuild, '27071276');
  assert.equal(prestigeTable.levels.length, 50);
  for (const row of prestigeTable.levels) assert.equal(PRESTIGE_XP_CAP[row.level], row.xpLimit, `prestige level ${row.level}`);
  assert.equal(Object.keys(PRESTIGE_XP_CAP).length, 50);
});

test('CHARACTER_META base health matches the extracted BP_Player health components', async () => {
  const { CHARACTER_META } = await gameData();
  const health = Object.fromEntries(Object.entries(CHARACTER_META).map(([tag, m]) => [tag.replace('Pawn.Player.', ''), m.health]));
  assert.deepEqual(health, { Gunhead: 2250, BagMan: 1500, OldMan: 1000, MaskMan: 1150, Shaman: 900, Girl: 800 });
  const sprint = Object.fromEntries(Object.entries(CHARACTER_META).map(([tag, m]) => [tag.replace('Pawn.Player.', ''), m.sprint]));
  assert.deepEqual(sprint, { Gunhead: 4.06, BagMan: 3.56, OldMan: 4.75, MaskMan: 4.28, Shaman: 5.46, Girl: 5.7 });
  assert.equal(CHARACTER_META['Pawn.Player.Gunhead'].health, Math.max(...Object.values(health)));
});

test('weapon level curve is validated and exposed', () => {
  const api = weaponLevels.getWeaponLevels();
  assert.equal(api.levels.length, 50);
  assert.equal(api.levels[0].cumulativeXp, 0);
  assert.equal(api.levels[49].cumulativeXp, 100000);
  assert.equal(api.levels[1].cumulativeXp, 550);
  assert.equal(api.levels[0].handlingMultiplier, 1);
  assert.equal(api.levels[49].handlingMultiplier, 0.75);
  assert.deepEqual(api.flatHandlingWeapons, ['GRL00', 'GRL01', 'GRL02', 'PST07']);
  assert.doesNotThrow(() => weaponLevels.validateWeaponLevels(weaponLevelsData));
  const broken = JSON.parse(JSON.stringify(weaponLevelsData));
  broken.levels[10].cumulativeXp = broken.levels[9].cumulativeXp;
  assert.throws(() => weaponLevels.validateWeaponLevels(broken), /strictly increasing/);
  broken.levels = broken.levels.slice(0, 49);
  assert.throws(() => weaponLevels.validateWeaponLevels(broken), /50 levels/);
});

test('levelForXp resolves level, handling, next threshold and progress', async () => {
  const { levels } = weaponLevels.getWeaponLevels();
  assert.deepEqual(weaponLevels.levelForXp(0), { level: 1, handlingMultiplier: 1, nextLevelXp: 550, progress: 0 });
  assert.equal(weaponLevels.levelForXp(549).level, 1);
  const l2 = weaponLevels.levelForXp(550);
  assert.equal(l2.level, 2);
  assert.equal(l2.handlingMultiplier, 0.9978);
  assert.equal(l2.nextLevelXp, 1100);
  assert.equal(weaponLevels.levelForXp(825).progress, 0.5);
  const max = weaponLevels.levelForXp(100000);
  assert.deepEqual(max, { level: 50, handlingMultiplier: 0.75, nextLevelXp: null, progress: 1 });
  assert.equal(weaponLevels.levelForXp(505000).level, 50);
  assert.equal(weaponLevels.levelForXp(-5).level, 1);
  assert.equal(weaponLevels.levelForXp('junk').level, 1);
  // The browser mirror must agree with the backend helper on every threshold.
  const browser = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'modules', 'weapon-levels.mjs')).href);
  for (const xp of [0, 1, 549, 550, 551, 12345, 99999, 100000, 250000]) {
    assert.deepEqual(browser.levelForXp(xp, levels), weaponLevels.levelForXp(xp), `xp ${xp}`);
  }
});
