'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const service=require('../services/weaponBuildService');const data=require('../data/weapon-builds.canonical.json');const audit=require('../data/weapon-build-audit.json');
const weapon=name=>data.weapons.find(item=>item.name===name);
test('generated snapshot is versioned, attributed, uniquely mapped, and audited',()=>{assert.equal(data.schemaVersion,1);assert.ok(data.source.fetchedAt);assert.match(data.source.attribution,/Wiki contributors/);assert.ok(data.weapons.length>=45);assert.equal(new Set(data.weapons.map(w=>w.id)).size,data.weapons.length);assert.ok(audit.counts.mappedParts>=320);for(const w of data.weapons)for(const p of w.parts)assert.ok(p.itemId);});
test('AK build is deterministic, suppressed, and has one part per functional slot',()=>{const first=service.selectBuild(weapon('AK')),second=service.selectBuild(weapon('AK'));assert.deepEqual(first,second);assert.equal(first.suppressed,true);assert.ok(first.parts.some(p=>p.suppressed));const slots=first.parts.map(p=>/optic|scope/i.test(p.slot)?'optic':p.slot.toLowerCase());assert.equal(new Set(slots).size,slots.length);assert.ok(first.parts.some(p=>/barrel/i.test(p.slot)));assert.ok(first.parts.some(p=>/upper/i.test(p.slot)));assert.ok(first.parts.some(p=>/foregrip/i.test(p.slot)));});
test('role optics and no-suppressor fallback are explicit',()=>{const shotgun=service.selectBuild(weapon('AA12'));assert.equal(shotgun.suppressed,false);assert.equal(shotgun.suppressionMessage,'No compatible suppressor.');assert.ok(shotgun.parts.some(p=>/optic|scope/i.test(p.slot)));});
test('unknown mappings fail closed',()=>{assert.throws(()=>service.getWeapon('../RFL01'),/Invalid weaponId/);assert.throws(()=>service.getWeapon('UNKNOWN'),/Unsupported weapon mapping/);});

test('AK attachment gates read XP from the current family scope or the legacy weapon scope', async t => {
  t.mock.method(require('../services/gvasService'), 'listInventoryItems', async () => []);
  const rows = [
    { weapon: 'Scope.Weapon.RFL01', xp: 550 },
    { weapon: 'Scope.Weapon.RFL01.AKFamily', xp: 98384 },
    { weapon: 'Scope.Weapon.GunHead.RFL01', xp: 100000 }
  ];
  t.mock.method(require('../services/saveService'), 'listWeaponXp', async () => rows);
  const readAk = async () => (await service.listBuilds('fixture')).weapons.find(row => row.id === 'RFL01');
  const ak = await readAk();
  assert.equal(ak.currentXp, 98384);
  assert.ok(ak.build.parts.some(part => part.requiredXp > 0 && part.requirementMet));

  rows.splice(1, 1);
  assert.equal((await readAk()).currentXp, 550);
  rows.shift();
  assert.equal((await readAk()).currentXp, 0);
});
