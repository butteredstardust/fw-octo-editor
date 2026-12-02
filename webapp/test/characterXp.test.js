'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const validation = require('../utils/validation');
const paths = require('../services/save/paths');
validation.runIntegrityCheck = async () => ({ passed: true, raw: 'ok' });
validation.validateForeignKeys = async () => ({ passed: true, errors: 0 });
paths.getSavePaths = () => ['fake.dat', 'fake.knowngood.dat', 'fake.knowngood.old.dat'];
paths.getFileHashes = async () => ({});

// Fake save: Girl (id 5, level 30) and Shaman (id 3, level 12) plus a Gunhead (id 6, level 0).
const db = {
  limit: { Girl: 560400, Shaman: 482614, Gunhead: 0 },
  settings: [
    'SkillV2.LegacyXP.Pawn.Player.Girl|570402', 'SkillV2.Updater.LegacyRate.Pawn.Player.Girl|11550',
    'SkillV2.LegacyXP.Pawn.Player.Gunhead|287700', 'SkillV2.Updater.LegacyRate.Pawn.Player.Gunhead|26850', 'SkillV2.MinPoints.Pawn.Player.Gunhead|30'
  ],
  skills: ['5|Skill.SkillId.V2.Girl.Fade|0', '5|Skill.SkillId.V2.Girl.P01|1', '5|PlayerSkill.Prestige.Health.02|1']
};
const sqlLog = [];
validation.runShell = async (_db, _key, commands) => {
  sqlLog.push(...commands);
  const out = [];
  let last = 0;
  for (const raw of commands) {
    const sql = raw.replace(/\s+/g, ' ').trim();
    let m;
    if (/^(BEGIN IMMEDIATE|COMMIT)$/.test(sql)) continue;
    if (sql === 'SELECT changes()') { out.push(String(last)); continue; }
    if (/^SELECT c\.CharacterTypeID, c\.CharacterGameplayTag, c\.Level,/.test(sql)) {
      // Persistent | Limit | TugOfWar. Gunhead has no Limit row (empty), Shaman no TugOfWar.
      out.push('5|Pawn.Player.Girl|30|570402|' + db.limit.Girl + '|570402');
      out.push('3|Pawn.Player.Shaman|12|500014|' + db.limit.Shaman + '|');
      out.push('6|Pawn.Player.Gunhead|0|287700||287700');
      continue;
    }
    if (/FROM UserSettings WHERE Key LIKE 'SkillV2\.%'/.test(sql)) { out.push(...db.settings); continue; }
    if (/^SELECT CharacterTypeID, SkillName, State FROM CharacterSkills/.test(sql)) { out.push(...db.skills); continue; }
    if ((m = /^SELECT CharacterGameplayTag FROM Characters WHERE CharacterTypeID = (\d+)$/.exec(sql))) { out.push(m[1] === '5' ? 'Pawn.Player.Girl' : m[1] === '3' ? 'Pawn.Player.Shaman' : ''); continue; }
    if ((m = /^SELECT Level FROM Characters WHERE CharacterTypeID = (\d+)$/.exec(sql))) { out.push(m[1] === '5' ? '30' : '12'); continue; }
    if (/^SELECT NameID FROM Names WHERE Name = 'Scope\.Character\./.test(sql)) { out.push('77'); continue; }
    if (/^UPDATE ScopedCounterValues SET Value = (\d+) .*DataWindow\.Limit/.test(sql)) { db.limit.Girl = Number(/Value = (\d+)/.exec(sql)[1]); last = 1; continue; }
    if (/^SELECT Value FROM ScopedCounterValues WHERE ScopeID=77 AND WindowID=\(SELECT NameID FROM Names WHERE Name='DataWindow\.Limit'\)/.test(sql)) { out.push(String(db.limit.Girl)); continue; }
    if (/^SELECT wc.Name, s.Value FROM ScopedCounterValues/.test(sql)) { out.push('DataWindow.Persistent|570402', 'DataWindow.TugOfWar|570402', 'DataWindow.Limit|' + db.limit.Girl); continue; }
    if (/^SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = 5/.test(sql)) { out.push('PlayerSkill.Prestige.Health.02|1'); continue; }
    throw new Error(`Unexpected SQL in fake: ${sql}`);
  }
  return out;
};

const { listCharacters, listCharacterDetails, setCharacterXp } = require('../services/save/characters');
const { prestigeXpCap } = require('../services/save/prestige-caps');
const { summarizePoints, hasAffordableSkill, buildSkillTree } = require('../services/save/skills');

test('listCharacters reports lifetime (Persistent) and prestige (Limit) XP separately', async () => {
  const list = await listCharacters('k');
  const girl = list.find(c => c.name === 'Pawn.Player.Girl');
  assert.equal(girl.lifetimeXp, 570402);
  assert.equal(girl.prestigeXp, 560400);
  assert.equal(girl.prestigeCap, 560400);
  assert.equal(girl.xp, girl.lifetimeXp, 'xp is a deprecated alias of lifetimeXp');
  const shaman = list.find(c => c.name === 'Pawn.Player.Shaman');
  assert.equal(shaman.lifetimeXp, 500014);
  assert.equal(shaman.prestigeXp, 482614);
  const gunhead = list.find(c => c.name === 'Pawn.Player.Gunhead');
  assert.equal(gunhead.prestigeXp, 0, 'a missing Limit row reads as 0');
  assert.equal(gunhead.prestigeCap, 8000, 'level 0 uses the level 1 cap');
});

test('listCharacters attaches batched points summaries with two extra queries', async () => {
  sqlLog.length = 0;
  const list = await listCharacters('k');
  assert.equal(sqlLog.filter(q => /UserSettings/.test(q)).length, 1);
  assert.equal(sqlLog.filter(q => /FROM CharacterSkills/.test(q)).length, 1);
  const girl = list.find(c => c.name === 'Pawn.Player.Girl').points;
  assert.equal(girl.earned, 49);
  assert.equal(girl.spent, 6);
  assert.equal(girl.available, 43);
  assert.equal(girl.skillAvailable, true);
  const gunhead = list.find(c => c.name === 'Pawn.Player.Gunhead').points;
  assert.equal(gunhead.earned, 30, 'MinPoints floor applies');
  assert.equal(gunhead.minPoints, 30);
  // Shaman has no SkillV2 settings: unmigrated, earns from raw XP only (50 points).
  const shaman = list.find(c => c.name === 'Pawn.Player.Shaman').points;
  assert.equal(shaman.migrated, false);
  assert.equal(shaman.earned, 50);
});

test('listCharacterDetails separates lifetimeXp from prestigeXp', async () => {
  const details = await listCharacterDetails('k', '5');
  assert.equal(details.lifetimeXp, 570402);
  assert.equal(details.prestigeXp, 560400);
  assert.equal(details.prestigeCap, 560400);
  assert.equal(details.xp, 570402);
  assert.deepEqual(details.skills, [{ name: 'PlayerSkill.Prestige.Health.02', state: 1 }]);
});

test('skillAvailable needs points AND an affordable unowned unlocked skill', () => {
  const xp = { legacyXp: 570402, legacyRate: 11550, minPoints: null, persistentXp: 570402 };
  assert.equal(summarizePoints('Girl', [], xp).skillAvailable, true);
  assert.equal(summarizePoints('Girl', [], { ...xp, legacyXp: 0, persistentXp: 0 }).skillAvailable, false, 'zero points');
  // 1 point, tier I skills cost 1 -> affordable; 1 point after owning Fade with only locked/expensive options left is not.
  const oneLeft = { legacyXp: 11550, legacyRate: 11550, persistentXp: 11550 };
  assert.equal(summarizePoints('Girl', [], oneLeft).skillAvailable, true);
  const tree = buildSkillTree('Girl', [{ name: 'Skill.SkillId.V2.Girl.Fade', state: 0 }], { xp: oneLeft });
  assert.equal(tree.points.available, 0);
  assert.equal(hasAffordableSkill(tree), false);
});

test('setCharacterXp rejects values above the current level cap with a 422', async () => {
  assert.equal(prestigeXpCap(30), 560400);
  assert.equal(prestigeXpCap(0), 8000);
  assert.equal(prestigeXpCap(50), 5405100);
  await assert.rejects(() => setCharacterXp('k', '5', 570402), err => err.status === 422 && /capped at 560,400/.test(err.message));
  await assert.rejects(() => setCharacterXp('k', '5', -1), /xp/);
});

test('setCharacterXp accepts 0..cap and writes DataWindow.Limit only', async () => {
  sqlLog.length = 0;
  const receipt = await setCharacterXp('k', '5', 560400);
  assert.equal(receipt.targetVerification.value, 560400);
  assert.equal(receipt.targetVerification.window, 'DataWindow.Limit');
  assert.ok(sqlLog.some(q => /DataWindow\.Limit/.test(q)));
  assert.ok(!sqlLog.some(q => /DataWindow\.Persistent/.test(q)));
  await setCharacterXp('k', '5', 0);
  assert.equal(db.limit.Girl, 0);
});
