'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Patch the shell/receipt dependencies BEFORE loading characters.js (it
// destructures them at require time) so setPrestige runs against a fake save.
const validation = require('../utils/validation');
const paths = require('../services/save/paths');
const sqlLog = [];
const db = { level: 0, rows: new Map() };
validation.runIntegrityCheck = async () => ({ passed: true, raw: 'ok' });
validation.validateForeignKeys = async () => ({ passed: true, errors: 0 });
paths.getSavePaths = () => ['fake.dat', 'fake.knowngood.dat', 'fake.knowngood.old.dat'];
paths.getFileHashes = async () => ({});

const likeToTest = pattern => { const prefix = pattern.replace(/%$/, ''); return name => name.startsWith(prefix); };
// Minimal interpreter for exactly the statements setPrestige issues.
validation.runShell = async (_db, _key, commands) => {
  sqlLog.push(commands);
  const out = [];
  let last = 0;
  for (const raw of commands) {
    const sql = raw.trim();
    let m;
    if (/^(BEGIN IMMEDIATE|COMMIT)$/.test(sql)) continue;
    if (sql === 'SELECT changes()') { out.push(String(last)); continue; }
    if ((m = /^UPDATE Characters SET Level = (\d+) WHERE CharacterTypeID = 5$/.exec(sql))) { db.level = Number(m[1]); last = 1; continue; }
    if ((m = /^INSERT INTO CharacterSkills\(CharacterTypeID, SkillName, State\) VALUES\(5, '([^']+)', (\d)\)/.exec(sql))) { db.rows.set(m[1], Number(m[2])); last = 1; continue; }
    if ((m = /^DELETE FROM CharacterSkills WHERE CharacterTypeID = 5 AND SkillName LIKE '([^']+)'(?: AND SkillName NOT IN \((.*)\))?$/.exec(sql))) {
      const keep = m[2] ? new Set(m[2].split(', ').map(s => s.slice(1, -1))) : new Set();
      const match = likeToTest(m[1]);
      last = 0;
      for (const name of [...db.rows.keys()]) if (match(name) && !keep.has(name)) { db.rows.delete(name); last++; }
      continue;
    }
    if ((m = /^SELECT SkillName FROM CharacterSkills WHERE CharacterTypeID = 5 AND SkillName LIKE '([^']+)' ORDER BY SkillName$/.exec(sql))) {
      out.push(...[...db.rows.keys()].filter(likeToTest(m[1])).sort()); continue;
    }
    if (/^SELECT Level FROM Characters/.test(sql)) { out.push(String(db.level)); continue; }
    if ((m = /^SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = 5 AND SkillName LIKE '([^']+)' ORDER BY SkillName$/.exec(sql))) {
      out.push(...[...db.rows].filter(([n]) => likeToTest(m[1])(n)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, s]) => `${n}|${s}`)); continue;
    }
    throw new Error(`Unexpected SQL in fake: ${sql}`);
  }
  return out;
};

const { setPrestige } = require('../services/save/characters');
const rule = require('../services/save/prestige-rule');
const H = n => `PlayerSkill.Prestige.Health.${String(n).padStart(2, '0')}`;
const LEARNED = 'Skill.SkillId.V2.Girl.Fade';

function seed({ level = 0, health = [], speed = [], extra = [] } = {}) {
  db.level = level; db.rows = new Map(); sqlLog.length = 0;
  health.forEach(n => db.rows.set(H(n), 1));
  speed.forEach(n => db.rows.set(`PlayerSkill.Prestige.SpeedBuff.0${n}`, 1));
  extra.forEach(n => db.rows.set(n, 0));
}
const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
const prestigeNames = () => [...db.rows.keys()].filter(n => n.startsWith('PlayerSkill.Prestige.')).sort();
const expectedNames = L => range(2, L).map(H);

test('prestigeHealthRowNames follows the rule', () => {
  assert.deepEqual(rule.prestigeHealthRowNames(0), []);
  assert.deepEqual(rule.prestigeHealthRowNames(1), []);
  assert.deepEqual(rule.prestigeHealthRowNames(2), [H(2)]);
  assert.equal(rule.prestigeHealthRowNames(50).length, 49);
  assert.equal(rule.prestigeHealthRowNames(50)[48], 'PlayerSkill.Prestige.Health.50');
});

for (const L of [0, 1, 2, 30, 50]) {
  test(`setPrestige level ${L} from an empty set grants exactly Health.02..${L}`, async () => {
    seed({ extra: [LEARNED] });
    const result = await setPrestige('k', 5, L);
    assert.equal(db.level, L);
    assert.deepEqual(prestigeNames(), expectedNames(L));
    assert.ok([...db.rows].filter(([n]) => n.startsWith('PlayerSkill.Prestige.')).every(([, s]) => s === 1));
    assert.equal(db.rows.get(LEARNED), 0, 'learned skills untouched');
    assert.equal(result.skillsUpdated, Math.max(0, L - 1));
    assert.equal(result.skillsDeleted, 0);
    assert.equal(result.targetVerification.passed, true);
  });
}

test('setPrestige lowering 30 -> 10 deletes Health.11..30 and keeps Health.02..10', async () => {
  seed({ level: 30, health: range(2, 30), extra: [LEARNED] });
  const result = await setPrestige('k', 5, 10);
  assert.deepEqual(prestigeNames(), expectedNames(10));
  assert.equal(result.skillsDeleted, 20);
  assert.equal(result.speedBuffRemoved, 0);
  assert.equal(db.rows.has(LEARNED), true);
  const mutation = sqlLog.find(c => c[0] === 'BEGIN IMMEDIATE');
  assert.equal(mutation[0], 'BEGIN IMMEDIATE');
  assert.equal(mutation[mutation.length - 1], 'COMMIT');
  assert.match(mutation[1], /^UPDATE Characters SET Level = 10 /);
  assert.equal(mutation.filter(s => s.startsWith('INSERT INTO CharacterSkills')).length, 9);
  assert.equal(mutation.filter(s => s.startsWith('DELETE FROM CharacterSkills')).length, 2);
  assert.ok(!mutation.some(s => /INSERT.*SpeedBuff/.test(s)));
});

test('setPrestige removes pre-migration SpeedBuff rows and never inserts them', async () => {
  seed({ level: 25, health: range(2, 25), speed: [1, 2, 3, 4], extra: [LEARNED] });
  const result = await setPrestige('k', 5, 30);
  assert.deepEqual(prestigeNames(), expectedNames(30));
  assert.equal(result.speedBuffRemoved, 4);
  assert.equal(result.skillsDeleted, 4);
  assert.ok(!prestigeNames().some(n => n.includes('SpeedBuff')));
});

test('setPrestige resets stale State 0 rows to State 1', async () => {
  seed({ level: 5, health: range(2, 5) });
  db.rows.set(H(3), 0);
  await setPrestige('k', 5, 5);
  assert.equal(db.rows.get(H(3)), 1);
});

test('setPrestige rejects out-of-range levels', async () => {
  seed();
  await assert.rejects(() => setPrestige('k', 5, 51));
  await assert.rejects(() => setPrestige('k', 5, -1));
  assert.equal(sqlLog.length, 0);
});

test('setPrestige fails verification when a foreign prestige row is present', async () => {
  seed({ extra: ['PlayerSkill.Prestige.Mystery.01'] });
  await assert.rejects(() => setPrestige('k', 5, 3), /verification failed/);
});

test('prestigeHealthBonus matches the extracted game values', async () => {
  const { prestigeHealthBonus, prestigeBonus } = await import('../public/modules/game-data.mjs');
  const expected = { 0: 0, 1: 0, 2: 40, 24: 920, 25: 1000, 30: 1200, 50: 2000 };
  for (const [lvl, hp] of Object.entries(expected)) assert.equal(prestigeHealthBonus(lvl), hp, `level ${lvl}`);
  assert.equal(prestigeHealthBonus(99), 2000);
  assert.equal(prestigeHealthBonus('x'), 0);
  assert.deepEqual(prestigeBonus(30), { health: 1200 });
});
