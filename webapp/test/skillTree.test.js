'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Patch the shell/receipt dependencies BEFORE loading skills.js (it destructures
// them at require time), so DB functions run against an in-memory fake save.
const validation = require('../utils/validation');
const paths = require('../services/save/paths');
const calls = [];
let handler = async () => [];
validation.runShell = async (db, key, commands) => { calls.push(commands); return handler(commands); };
validation.runIntegrityCheck = async () => ({ passed: true, raw: 'ok' });
validation.validateForeignKeys = async () => ({ passed: true, errors: 0 });
paths.getSavePaths = () => ['fake.dat', 'fake.knowngood.dat', 'fake.knowngood.old.dat'];
paths.getFileHashes = async () => ({});

const skills = require('../services/save/skills');
const { computePoints, buildSkillTree, planSkillTreeChange, loadModels, getSkillTree, setSkillTree, grantSkillPoints } = skills;
const DATA = require('../data/skills-v2.canonical.json');
const GIRL = DATA.characters.Girl;
const GUN = DATA.characters.Gunhead;
const tag = (key, name) => `Skill.SkillId.V2.${key}.${name}`;
const T1 = GIRL.tiers[0].skills[0].tag;
const T2 = GIRL.tiers[1].skills.map(s => s.tag);
const T3 = GIRL.tiers[2].skills.map(s => s.tag);
const T4 = GIRL.tiers[3].skills[0].tag;
const P = n => GIRL.passives[n - 1].tag;
const row = (name, state) => ({ name, state });
const clone = o => JSON.parse(JSON.stringify(o));

function rejectsWith(fn, status, re) {
  assert.throws(fn, err => err.status === status && re.test(err.message), `expected ${status} ${re}`);
}

test('canonical data: 6 characters, 4 tiers, 10 passives, valid costs', () => {
  assert.deepEqual(Object.keys(DATA.characters).sort(), ['BagMan', 'Girl', 'Gunhead', 'MaskMan', 'OldMan', 'Shaman']);
  assert.equal(skills.CHARACTER_KEYS.length, 6);
  const models = loadModels(DATA);
  for (const [key, m] of models) {
    assert.equal(m.tiers.length, 4, key);
    assert.equal(m.passives.length, 10, key);
  }
  assert.equal(models.get('Girl').fullTreeCost, 586);
  assert.deepEqual(GIRL.passives.map(p => p.cost), [5, 10, 10, 10, 10, 20, 20, 20, 20, 20]);
});

test('canonical data validation fails fast on malformed input', () => {
  const bad = fn => { const d = clone(DATA); fn(d); return () => loadModels(d); };
  assert.throws(bad(d => { delete d.characters.Girl; }), /malformed/);
  assert.throws(bad(d => { d.characters.Girl.tiers.pop(); }), /4 tiers/);
  assert.throws(bad(d => { d.characters.Girl.passives.pop(); }), /10 passives/);
  assert.throws(bad(d => { d.characters.Girl.tiers[1].skills[0].cost = -1; }), /invalid cost/);
  assert.throws(bad(d => { d.characters.Girl.tiers[1].skills[0].cost = 1.5; }), /invalid cost/);
  assert.throws(bad(d => { d.characters.Girl.tiers[1].skills[0].tag = 'Bogus.Tag'; }), /invalid tag/);
  assert.throws(bad(d => { d.characters.Girl.tiers[1].skills[1].tag = d.characters.Girl.tiers[1].skills[0].tag; }), /duplicate tag/);
  assert.throws(bad(d => { d.characters.Gunhead.extras[1].tag = 'PlayerSkill.Gunhead.Head.bad'; }), /invalid tag/);
  assert.throws(bad(d => { d.characters.Girl.passives[2].order = 9; }), /order/);
  assert.throws(bad(d => { d.characters.Girl.tiers[0].skills[0].tag = tag('BagMan', 'Fade'); }), /does not belong/);
});

test('computePoints uses the verified live values', () => {
  const live = { Girl: [570402, 11550, null, 49], Shaman: [500014, 16800, null, 29], BagMan: [283300, 26850, null, 10], MaskMan: [283300, 26850, null, 10], OldMan: [283300, 13650, null, 20], Gunhead: [287700, 26850, 30, 30] };
  for (const [k, [legacyXp, legacyRate, minPoints, want]] of Object.entries(live)) {
    const p = computePoints({ legacyXp, legacyRate, minPoints, persistentXp: legacyXp, spent: 0 });
    assert.equal(p.earned, want, k);
    assert.equal(p.newPoints, 0);
    assert.equal(p.migrated, true);
  }
  // Gunhead's raw 287700/26850 = 10 is raised to MinPoints 30.
  assert.equal(computePoints({ legacyXp: 287700, legacyRate: 26850, persistentXp: 287700 }).legacyPoints, 10);
});

test('computePoints: Scav Girl 49 earned - 1 - 5 spent = 43; new XP and unmigrated saves', () => {
  const p = computePoints({ legacyXp: 570402, legacyRate: 11550, persistentXp: 570402, spent: 6, fullTreeCost: 586 });
  assert.equal(p.available, 43);
  const more = computePoints({ legacyXp: 570402, legacyRate: 11550, persistentXp: 570402 + 25000 });
  assert.equal(more.newXp, 25000);
  assert.equal(more.newPoints, 2);
  assert.equal(more.earned, 51);
  assert.equal(computePoints({ legacyXp: 570402, legacyRate: 11550, persistentXp: 100 }).newXp, 0);
  const raw = computePoints({ persistentXp: 35000 });
  assert.equal(raw.migrated, false);
  assert.equal(raw.legacyPoints, 0);
  assert.equal(raw.earned, 3);
});

test('buildSkillTree merges canonical tree with rows', () => {
  const rows = [row(T1, 0), row(P(1), 1), row('PlayerSkill.Prestige.Health.02', 1), row('PlayerSkill.Girl.v3', 1)];
  const tree = buildSkillTree('Girl', rows, { characterId: 5, gameplayTag: 'Pawn.Player.Girl', xp: { legacyXp: 570402, legacyRate: 11550, persistentXp: 570402 } });
  assert.equal(tree.points.spent, 6);
  assert.equal(tree.points.available, 43);
  assert.equal(tree.points.fullTreeCost, 586);
  assert.equal(tree.tiers.length, 4);
  const [t1, t2, t3] = tree.tiers;
  assert.deepEqual([t1.unlocked, t2.unlocked, t3.unlocked], [true, true, false]);
  assert.deepEqual([t1.skills[0].owned, t1.skills[0].enabled], [true, false]);
  assert.equal(t2.skills[0].owned, false);
  assert.deepEqual(tree.passives.map(p => p.unlocked), [true, true, false, false, false, false, false, false, false, false]);
  assert.deepEqual([tree.passives[0].owned, tree.passives[0].enabled], [true, true]);
  assert.deepEqual(tree.extras, []);
  assert.deepEqual(tree.prestigeRows, [{ name: 'PlayerSkill.Prestige.Health.02', state: 1 }]);
  assert.deepEqual(tree.otherRows, [{ name: 'PlayerSkill.Girl.v3', state: 1 }]);
});

test('buildSkillTree: Gunhead heads, equipped flag and tier II unlock', () => {
  const SMG = 'PlayerSkill.Gunhead.Head.SMG05';
  const tree = buildSkillTree('Gunhead', [row(SMG, 1)], { activeSkill: SMG });
  assert.equal(tree.extras.length, 4);
  const smg = tree.extras.find(e => e.tag === SMG);
  assert.deepEqual([smg.free, smg.owned, smg.enabled, smg.equipped], [true, true, true, true]);
  assert.equal(tree.extras.find(e => e.tag.endsWith('RFL01')).owned, false);
  assert.equal(tree.tiers[0].skills.length, 0);
  assert.equal(tree.tiers[1].unlocked, true);
  assert.equal(tree.activeSkill, SMG);
  assert.equal(tree.otherRows.length, 0);
  // free head counts as owned even without a row
  assert.equal(buildSkillTree('Gunhead', [], {}).extras[0].owned, true);
  assert.equal(tree.points.fullTreeCost, GUN.totalTreeCost + 11);
});

test('buildSkillTree: equipped head comes from State 1, never ActiveSkill', () => {
  const SMG = 'PlayerSkill.Gunhead.Head.SMG05';
  const AK = 'PlayerSkill.Gunhead.Head.RFL01';
  // Verified in-game diff: AK bought + equipped, APC9 row flipped to State 0, ActiveSkill unchanged.
  const tree = buildSkillTree('Gunhead', [row(AK, 1), row(SMG, 0)], { activeSkill: SMG });
  const by = tag => tree.extras.find(e => e.tag === tag);
  assert.deepEqual([by(AK).owned, by(AK).enabled, by(AK).equipped], [true, true, true]);
  assert.deepEqual([by(SMG).owned, by(SMG).enabled, by(SMG).equipped], [true, false, false]);
  assert.equal(tree.extras.filter(e => e.equipped).length, 1);
  assert.equal(tree.activeSkill, SMG); // raw info only
  // Owned, State 0 head with no State 1 anywhere: SMG05 is the default equipped head.
  const dflt = buildSkillTree('Gunhead', [row(AK, 0), row(SMG, 0)], {});
  assert.deepEqual(dflt.extras.filter(e => e.equipped).map(e => e.tag), [SMG]);
  assert.deepEqual(buildSkillTree('Gunhead', [], {}).extras.filter(e => e.equipped).map(e => e.tag), [SMG]);
});

const earned = 49;
const plan = (rows, req, extra = {}) => planSkillTreeChange('Girl', rows, req, { earned, ...extra });

test('plan: buy, enable, and diff categories', () => {
  const p = plan([row(T1, 0), row(P(1), 1)], [
    { tag: T1, owned: true, enabled: true },
    { tag: T2[0], owned: true, enabled: true },
    { tag: P(2), owned: true }
  ]);
  assert.deepEqual(p.inserts, [{ tag: T2[0], state: 1 }, { tag: P(2), state: 1 }]);
  assert.deepEqual(p.updates, [{ tag: T1, state: 1, from: 0 }]);
  assert.deepEqual(p.deletes, []);
  assert.equal(p.spent, 1 + 10 + 5 + 10);
  assert.equal(p.available, 49 - 26);
});

test('plan: unlisted tags are untouched and no-ops produce nothing', () => {
  const p = plan([row(T1, 1), row(P(1), 1)], [{ tag: T1, owned: true, enabled: true }]);
  assert.equal(p.inserts.length + p.updates.length + p.deletes.length, 0);
});

test('plan: refund deletes the row and frees points', () => {
  const p = plan([row(T1, 0), row(T2[0], 0), row(P(1), 1)], [{ tag: T2[0], owned: false }]);
  assert.deepEqual(p.deletes, [{ tag: T2[0] }]);
  assert.equal(p.spent, 6);
});

test('plan: tier gating on the final state', () => {
  rejectsWith(() => plan([], [{ tag: T2[0], owned: true }]), 422, /tier 2.*tier 1/);
  rejectsWith(() => plan([row(T1, 0)], [{ tag: T3[0], owned: true }]), 422, /tier 3/);
  // buying a tier and its prerequisite together is fine
  assert.doesNotThrow(() => plan([], [{ tag: T1, owned: true }, { tag: T2[0], owned: true }]));
  // un-owning a prerequisite that other owned skills depend on is rejected
  rejectsWith(() => plan([row(T1, 0), row(T2[0], 0)], [{ tag: T1, owned: false }]), 422, /requires/);
  rejectsWith(() => plan([row(T1, 0), row(T2[0], 0), row(T3[0], 0)], [{ tag: T2[0], owned: false }]), 422, /tier 3/);
  assert.doesNotThrow(() => plan([row(T1, 0), row(T2[0], 0), row(T3[0], 0)], [{ tag: T2[0], owned: false }, { tag: T3[0], owned: false }]));
  assert.ok(T4);
});

test('plan: passives must be bought in order', () => {
  rejectsWith(() => plan([], [{ tag: P(2), owned: true }]), 422, /passive 2.*passive 1/);
  rejectsWith(() => plan([row(P(1), 1), row(P(2), 1)], [{ tag: P(1), owned: false }]), 422, /passive 2/);
  assert.doesNotThrow(() => plan([], [{ tag: P(1), owned: true }, { tag: P(2), owned: true }]));
});

test('plan: at most one enabled skill per tier', () => {
  rejectsWith(() => plan([row(T1, 0)], [{ tag: T2[0], owned: true, enabled: true }, { tag: T2[1], owned: true, enabled: true }]), 422, /Only one skill can be enabled/);
  rejectsWith(() => plan([row(T1, 0), row(T2[0], 1)], [{ tag: T2[1], owned: true, enabled: true }]), 422, /Only one/);
  // owning both is fine when only one is enabled
  const p = plan([row(T1, 0), row(T2[0], 1)], [{ tag: T2[0], owned: true, enabled: false }, { tag: T2[1], owned: true, enabled: true }]);
  assert.equal(p.updates.length, 1);
  assert.equal(p.inserts[0].state, 1);
});

test('plan: omitted enabled keeps the current state; passives are forced to State 1', () => {
  const keep = plan([row(T1, 1)], [{ tag: T1, owned: true }]);
  assert.equal(keep.updates.length, 0);
  const passive = plan([row(P(1), 0)], [{ tag: P(1), owned: true, enabled: false }]);
  assert.deepEqual(passive.updates, [{ tag: P(1), state: 1, from: 0 }]);
  const fresh = plan([], [{ tag: P(1), owned: true, enabled: false }]);
  assert.equal(fresh.inserts[0].state, 1);
});

const SMG = 'PlayerSkill.Gunhead.Head.SMG05';
const RFL = 'PlayerSkill.Gunhead.Head.RFL01';
const byTag = rows => [...rows].sort((a, b) => a.tag.localeCompare(b.tag));
const gplan = (rows, req, opts) => planSkillTreeChange('Gunhead', rows, req, { earned: 30, ...opts });

test('plan: head purchase defaults to State 0; auto-equips SMG05 when nothing would be equipped', () => {
  const p = gplan([], [{ tag: RFL, owned: true }]);
  assert.deepEqual(byTag(p.inserts), byTag([{ tag: RFL, state: 0 }, { tag: SMG, state: 1 }]));
  const withRow = gplan([row(SMG, 1)], [{ tag: RFL, owned: true }]);
  assert.deepEqual(withRow.inserts, [{ tag: RFL, state: 0 }]);
  assert.deepEqual(withRow.updates, []);
});

test('plan: equip swap flips the old and new head rows', () => {
  const p = gplan([row(SMG, 1), row(RFL, 0)], [{ tag: RFL, owned: true, enabled: true }, { tag: SMG, owned: true, enabled: false }]);
  assert.deepEqual(byTag(p.updates), byTag([{ tag: SMG, state: 0, from: 1 }, { tag: RFL, state: 1, from: 0 }]));
  // buy and equip in one request, replacing an equipped free head with no row
  const buy = gplan([], [{ tag: RFL, owned: true, enabled: true }, { tag: SMG, owned: true, enabled: false }]);
  assert.deepEqual(buy.inserts.map(r => [r.tag, r.state]).sort(), [[RFL, 1], [SMG, 0]].sort());
});

test('plan: two equipped heads are rejected', () => {
  rejectsWith(() => gplan([row(SMG, 1), row(RFL, 0)], [{ tag: RFL, owned: true, enabled: true }]), 422, /Only one head can be equipped/);
  rejectsWith(() => gplan([row(SMG, 1), row(RFL, 1)], [{ tag: RFL, owned: true }]), 422, /Only one head/);
});

test('plan: unequipping the only equipped head auto-equips SMG05', () => {
  const p = gplan([row(SMG, 0), row(RFL, 1)], [{ tag: RFL, owned: true, enabled: false }]);
  assert.deepEqual(byTag(p.updates), byTag([{ tag: SMG, state: 1, from: 0 }, { tag: RFL, state: 0, from: 1 }]));
  assert.equal(p.finalRows.get(SMG), 1);
  const noSmgRow = gplan([row(RFL, 1)], [{ tag: RFL, owned: true, enabled: false }]);
  assert.deepEqual(noSmgRow.inserts, [{ tag: SMG, state: 1 }]);
});

test('plan: SMG05 and the equipped head cannot be refunded', () => {
  rejectsWith(() => gplan([row(SMG, 1)], [{ tag: SMG, owned: false }]), 422, /free default head/);
  rejectsWith(() => gplan([row(SMG, 0), row(RFL, 1)], [{ tag: RFL, owned: false }]), 422, /equipped head.*equipping another head/);
  // Active head is not derived from ActiveSkill: a State 0 head can be refunded.
  const ok = gplan([row(SMG, 1), row(RFL, 0)], [{ tag: RFL, owned: false }], { activeSkill: RFL });
  assert.deepEqual(ok.deletes, [{ tag: RFL }]);
  // Equip another head and refund the old one in the same request.
  const swap = gplan([row(SMG, 0), row(RFL, 1)], [{ tag: SMG, owned: true, enabled: true }, { tag: RFL, owned: false }]);
  assert.deepEqual(swap.deletes, [{ tag: RFL }]);
  assert.equal(swap.finalRows.get(SMG), 1);
});

test('plan: Gunhead tier II is unlocked by the free head', () => {
  const t2 = GUN.tiers[1].skills[0].tag;
  assert.doesNotThrow(() => planSkillTreeChange('Gunhead', [], [{ tag: t2, owned: true, enabled: true }], { earned: 30 }));
});

test('plan: budget', () => {
  rejectsWith(() => plan([], [{ tag: T1, owned: true }, { tag: T2[0], owned: true }, { tag: T3[0], owned: true }]), 422, /Not enough skill points \(need 51, have 49\)/);
  assert.doesNotThrow(() => plan([], [{ tag: T1, owned: true }, { tag: T2[0], owned: true }, { tag: T3[0], owned: true }], { earned: 51 }));
  // refunds are allowed even when already over budget
  const over = planSkillTreeChange('Girl', [row(T1, 0), row(T2[0], 0)], [{ tag: T2[0], owned: false }], { earned: 0 });
  assert.equal(over.deletes.length, 1);
});

test('plan: request shape and unknown tags', () => {
  rejectsWith(() => plan([], [{ tag: tag('BagMan', 'Overflow'), owned: true }]), 422, /Unknown skill tag/);
  rejectsWith(() => plan([], [{ tag: 'PlayerSkill.Prestige.Health.02', owned: true }]), 422, /Unknown skill tag/);
  rejectsWith(() => plan([], [{ tag: T1, owned: false, enabled: true }]), 400, /without being owned/);
  rejectsWith(() => plan([], [{ tag: P(1), owned: false, enabled: true }]), 400, /without being owned/);
  rejectsWith(() => plan([], [{ tag: T1 }]), 400, /boolean owned/);
  rejectsWith(() => plan([], [{ tag: T1, owned: true, enabled: 'yes' }]), 400, /enabled/);
  rejectsWith(() => plan([], [{ tag: T1, owned: true }, { tag: T1, owned: false }]), 400, /Duplicate/);
  rejectsWith(() => plan([], []), 400, /1 to 60/);
  rejectsWith(() => plan([], Array.from({ length: 61 }, () => ({ tag: T1, owned: true }))), 400, /1 to 60/);
  rejectsWith(() => plan([], 'x'), 400, /1 to 60/);
  rejectsWith(() => planSkillTreeChange('Nobody', [], [{ tag: T1, owned: true }], {}), 422, /No SkillV2 tree/);
});

// ---- DB functions against a fake save ---------------------------------------

function fakeSave({ rows, tag = 'Pawn.Player.Girl', active = '', settings = {} }) {
  const table = new Map(rows.map(r => [r.name, r.state]));
  const h = async commands => {
    const sql = commands.join(';\n');
    if (/^SELECT CharacterGameplayTag/.test(sql)) return [`${tag}|${active}`];
    if (/FROM ScopedCounterValues/.test(sql)) return ['570402.0'];
    if (/SELECT Key, Value FROM UserSettings WHERE Key IN/.test(sql)) return Object.entries(settings).map(([k, v]) => `${k}|${v}`);
    if (/^SELECT SkillName, State/.test(sql)) return [...table].map(([n, s]) => `${n}|${s}`);
    if (/^BEGIN IMMEDIATE/.test(sql)) {
      const out = [];
      for (const c of commands) {
        let m;
        if ((m = /^INSERT INTO CharacterSkills\(CharacterTypeID, SkillName, State\) VALUES\(5, '(.*)', (\d)\)$/.exec(c))) { table.set(m[1].replace(/''/g, "'"), +m[2]); out.push('1'); }
        else if ((m = /^UPDATE CharacterSkills SET State = (\d) WHERE CharacterTypeID = 5 AND SkillName = '(.*)'$/.exec(c))) { out.push(table.has(m[2]) ? '1' : '0'); table.set(m[2], +m[1]); }
        else if ((m = /^DELETE FROM CharacterSkills WHERE CharacterTypeID = 5 AND SkillName = '(.*)'$/.exec(c))) { out.push(table.delete(m[1]) ? '1' : '0'); }
      }
      return out;
    }
    return [];
  };
  return { table, h };
}
const LIVE_SETTINGS = { 'SkillV2.LegacyXP.Pawn.Player.Girl': 570402, 'SkillV2.Updater.LegacyRate.Pawn.Player.Girl': 11550 };

test('getSkillTree reads the live-shaped save and derives 43 available points', async () => {
  const f = fakeSave({ rows: [row(T1, 0), row(P(1), 1)], settings: LIVE_SETTINGS });
  handler = f.h;
  const tree = await getSkillTree('k', '5');
  assert.equal(tree.characterId, 5);
  assert.equal(tree.characterKey, 'Girl');
  assert.equal(tree.points.earned, 49);
  assert.equal(tree.points.available, 43);
  assert.equal(tree.points.persistentXp, 570402);
});

test('getSkillTree rejects an invalid id and an unknown character', async () => {
  handler = async () => [];
  await assert.rejects(getSkillTree('k', 'abc'), err => err.status === 400);
  await assert.rejects(getSkillTree('k', '99'), err => err.status === 404);
  handler = fakeSave({ rows: [], tag: 'Pawn.Player.Ghost' }).h;
  await assert.rejects(getSkillTree('k', '5'), err => err.status === 422);
});

test('setSkillTree writes one transaction with changes() checks and verifies', async () => {
  const f = fakeSave({ rows: [row(T1, 0), row(T2[0], 0), row(P(1), 1)], settings: LIVE_SETTINGS });
  handler = f.h;
  calls.length = 0;
  const res = await setSkillTree('k', 5, [
    { tag: T1, owned: true, enabled: true },
    { tag: P(2), owned: true },
    { tag: T2[1], owned: true, enabled: true }
  ]);
  assert.equal(res.success, true);
  assert.deepEqual([res.inserted, res.updated, res.deleted, res.changedRows], [2, 1, 0, 3]);
  assert.equal(res.points.spent, 1 + 10 + 10 + 5 + 10);
  assert.equal(res.targetVerification.passed, true);
  assert.deepEqual(res.targetVerification.skills.map(s => [s.tag, s.owned, s.state]), [[T1, true, 1], [P(2), true, 1], [T2[1], true, 1]]);
  const tx = calls.find(c => c[0] === 'BEGIN IMMEDIATE');
  assert.equal(tx[tx.length - 1], 'COMMIT');
  assert.equal(tx.filter(c => c === 'SELECT changes()').length, 3);
  assert.equal(f.table.get(P(2)), 1);
});

test('setSkillTree refund deletes rows; empty diff and rule violations reject before any write', async () => {
  const f = fakeSave({ rows: [row(T1, 0), row(T2[0], 0)], settings: LIVE_SETTINGS });
  handler = f.h;
  const res = await setSkillTree('k', 5, [{ tag: T2[0], owned: false }]);
  assert.equal(res.deleted, 1);
  assert.equal(f.table.has(T2[0]), false);
  assert.equal(res.targetVerification.skills[0].owned, false);

  calls.length = 0;
  await assert.rejects(setSkillTree('k', 5, [{ tag: T1, owned: true }]), err => err.status === 400 && /No skill changes/.test(err.message));
  await assert.rejects(setSkillTree('k', 5, [{ tag: T3[0], owned: true }, { tag: T4, owned: true }]), err => err.status === 422);
  assert.equal(calls.some(c => c[0] === 'BEGIN IMMEDIATE'), false);
});

test('setSkillTree escapes SQL and treats a failed changes() check as an error', async () => {
  // A tag with a quote never reaches SQL: it is rejected as unknown.
  handler = fakeSave({ rows: [], settings: LIVE_SETTINGS }).h;
  await assert.rejects(setSkillTree('k', 5, [{ tag: "Skill.SkillId.V2.Girl.x'; DROP TABLE CharacterSkills;--", owned: true }]), err => err.status === 422);

  const f = fakeSave({ rows: [], settings: LIVE_SETTINGS });
  calls.length = 0;
  handler = async commands => (commands[0] === 'BEGIN IMMEDIATE' ? ['0'] : f.h(commands));
  await assert.rejects(setSkillTree('k', 5, [{ tag: T1, owned: true }]), err => err.status === 422 && /changed 0 rows/.test(err.message));
  const tx = calls.find(c => c[0] === 'BEGIN IMMEDIATE');
  assert.match(tx[1], /^INSERT INTO CharacterSkills\(CharacterTypeID, SkillName, State\) VALUES\(5, 'Skill\.SkillId\.V2\.Girl\.Fade', 0\)$/);
});

// ---- grantSkillPoints --------------------------------------------------------

function fakeXpSave({ persistent = 570402, tug = 570402, limit = 12345, tag = 'Pawn.Player.Girl', failPersistentChanges = false } = {}) {
  const v = { Persistent: persistent, TugOfWar: tug, Limit: limit };
  const log = [];
  const window = sql => /DataWindow\.(\w+)'/.exec(sql)[1];
  const h = async commands => {
    const sql = commands.join(';\n');
    log.push(commands);
    if (/^SELECT CharacterGameplayTag/.test(sql)) return [`${tag}|`];
    if (/^SELECT Key, Value FROM UserSettings/.test(sql)) return Object.entries(LIVE_SETTINGS).map(([k, val]) => `${k}|${val}`);
    if (/^SELECT SkillName, State/.test(sql)) return [`${T1}|0`];
    if (/FROM ScopedCounterValues/.test(sql)) {
      const w = window(sql);
      return v[w] == null ? [] : [`${v[w]}.0`];
    }
    if (/^BEGIN IMMEDIATE/.test(sql)) {
      const out = [];
      for (const c of commands) {
        const m = /^UPDATE ScopedCounterValues SET Value = Value \+ (\d+) WHERE/.exec(c);
        if (!m) continue;
        const w = window(c);
        if (v[w] == null || (failPersistentChanges && w === 'Persistent')) out.push('0');
        else { v[w] += +m[1]; out.push('1'); }
      }
      return out;
    }
    return [];
  };
  return { v, h, log };
}

test('grantSkillPoints adds points x 10,000 to Persistent and TugOfWar only, in one transaction', async () => {
  const f = fakeXpSave();
  handler = f.h;
  calls.length = 0;
  const res = await grantSkillPoints('k', 5, 10);
  assert.equal(res.success, true);
  assert.equal(res.pointsGranted, 10);
  assert.equal(res.xpAdded, 100000);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.changedRows, 2);
  assert.equal(f.v.Persistent, 670402);
  assert.equal(f.v.TugOfWar, 670402);
  assert.equal(f.v.Limit, 12345);
  assert.deepEqual(res.targetVerification.persistent, { before: 570402, after: 670402 });
  assert.equal(res.targetVerification.passed, true);
  // Girl: legacy 49 + floor(100000/10000) = 59 earned, 1 spent.
  assert.equal(res.points.newPoints, 10);
  assert.equal(res.points.earned, 59);
  const tx = calls.find(c => c[0] === 'BEGIN IMMEDIATE');
  assert.equal(tx[tx.length - 1], 'COMMIT');
  assert.equal(tx.filter(c => c === 'SELECT changes()').length, 2);
  assert.equal(tx.filter(c => /^UPDATE/.test(c)).length, 2);
  for (const c of tx.filter(c => /^UPDATE/.test(c))) {
    assert.match(c, /SET Value = Value \+ 100000 WHERE ScopeID = \(SELECT NameID FROM Names WHERE Name = 'Scope\.Character\.Girl'\)/);
    assert.doesNotMatch(c, /DataWindow\.Limit|Scope\.Player/);
  }
});

test('grantSkillPoints warns and updates only Persistent when the TugOfWar row is missing', async () => {
  const f = fakeXpSave({ tug: null });
  handler = f.h;
  calls.length = 0;
  const res = await grantSkillPoints('k', 5, 1);
  assert.equal(f.v.Persistent, 580402);
  assert.equal(res.changedRows, 1);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /TugOfWar.*missing/);
  assert.equal(res.targetVerification.tugOfWar, null);
  const tx = calls.find(c => c[0] === 'BEGIN IMMEDIATE');
  assert.equal(tx.filter(c => /^UPDATE/.test(c)).length, 1);
});

test('grantSkillPoints validates input and refuses before any write', async () => {
  for (const bad of [0, -1, 601, 1.5, 'abc', undefined, null]) {
    handler = fakeXpSave().h;
    await assert.rejects(grantSkillPoints('k', 5, bad), err => err.status === 400, String(bad));
  }
  calls.length = 0;
  handler = fakeXpSave({ persistent: null }).h;
  await assert.rejects(grantSkillPoints('k', 5, 1), err => err.status === 422 && /No Persistent XP row/.test(err.message));
  handler = fakeXpSave({ failPersistentChanges: true }).h;
  await assert.rejects(grantSkillPoints('k', 5, 1), err => err.status === 422 && /changed 0 rows/.test(err.message));
  handler = fakeXpSave().h;
  assert.equal((await grantSkillPoints('k', 5, 600)).xpAdded, 6000000);
});
