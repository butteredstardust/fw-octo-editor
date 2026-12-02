const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deriveRepairState, buildRepairJob } = require('../services/save/repair');
const { dateToTicks } = require('../services/save/constants');

let model;
test.before(async () => {
  model = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'modules', 'features', 'repair-model.mjs')).href);
});

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);

test('deriveRepairState: empty / repairing / finished from NextOccurrence ticks', () => {
  assert.equal(deriveRepairState(0, NOW), 'empty');
  assert.equal(deriveRepairState(dateToTicks(new Date(NOW + 60000)), NOW), 'repairing');
  assert.equal(deriveRepairState(dateToTicks(new Date(NOW - 60000)), NOW), 'finished');
  assert.equal(deriveRepairState(dateToTicks(new Date(NOW)), NOW), 'finished');
});

test('buildRepairJob keeps legacy flags consistent with state and admits the weapon is unknown', () => {
  const job = buildRepairJob({ name: 'Recipe.RepairWeapon', ticks: dateToTicks(new Date(NOW - 5000)), period: 0, repeatCount: 0 }, NOW);
  assert.equal(job.state, 'finished');
  assert.equal(job.ready, true);
  assert.equal(job.active, false);
  assert.equal(job.weapon, null);
  assert.equal(job.weaponKnown, false);
  const running = buildRepairJob({ name: 'x', ticks: dateToTicks(new Date(NOW + 90000)), period: 0, repeatCount: 0 }, NOW);
  assert.equal(running.state, 'repairing');
  assert.equal(running.remainingMs, 90000);
  assert.equal(buildRepairJob({ name: 'x', ticks: 0, period: 0, repeatCount: 0 }, NOW).state, 'empty');
});

test('benchState prefers the server state and falls back to legacy flags', () => {
  assert.equal(model.benchState({ state: 'finished', repair: null }), 'finished');
  assert.equal(model.benchState({ repair: null }), 'empty');
  assert.equal(model.benchState({ repair: { ready: true } }), 'finished');
  assert.equal(model.benchState({ repair: { ready: false } }), 'repairing');
  assert.equal(model.canSkipTimer('repairing'), true);
  assert.equal(model.canSkipTimer('finished'), false);
  assert.equal(model.canSkipTimer('empty'), false);
});

test('recipeReadiness is independent of the bench and words the shortfall', () => {
  const recipe = { product: 'XM25', broken: 'GRL02_Broken', iff: 'IFF_Eurasia_03', iffQty: 3 };
  const free = model.recipeReadiness(recipe, { iffQty: { IFF_Eurasia_03: 3 }, brokenQty: { GRL02_Broken: 1 } });
  assert.equal(free.status, 'ready');
  const busy = model.recipeReadiness(recipe, { iffQty: { IFF_Eurasia_03: 3 }, brokenQty: { GRL02_Broken: 1 } }, { benchBusy: true });
  assert.equal(busy.status, 'ready-waiting');
  assert.equal(busy.label, 'Ready when bench is free');
  assert.equal(busy.materialsReady, true);
  const noWeapon = model.recipeReadiness(recipe, { iffQty: { IFF_Eurasia_03: 3 }, brokenQty: {} }, { benchBusy: true });
  assert.equal(noWeapon.status, 'missing');
  assert.equal(noWeapon.label, 'Missing destroyed weapon');
  const noChips = model.recipeReadiness(recipe, { iffQty: { IFF_Eurasia_03: 1 }, brokenQty: { GRL02_Broken: 1 } }, { iffName: 'Eurasian IFF Chip LVL3' });
  assert.equal(noChips.label, 'Need 2 more Eurasian IFF Chip LVL3');
  const two = model.recipeReadiness({ ...recipe, brokenQty: 2 }, { iffQty: { IFF_Eurasia_03: 3 }, brokenQty: { GRL02_Broken: 1 } });
  assert.equal(two.label, 'Need 1 more destroyed weapon');
});

test('arrangeRecipes puts materials-ready first (stable) and filters', () => {
  const rows = [
    { id: 'a', materialsReady: false, haveBrokenQty: 0 },
    { id: 'b', materialsReady: true, haveBrokenQty: 1 },
    { id: 'c', materialsReady: false, haveBrokenQty: 1 },
    { id: 'd', materialsReady: true, haveBrokenQty: 2 }
  ];
  assert.deepEqual(model.arrangeRecipes(rows).map(r => r.id), ['b', 'd', 'a', 'c']);
  assert.deepEqual(model.arrangeRecipes(rows, 'ready').map(r => r.id), ['b', 'd']);
  assert.deepEqual(model.arrangeRecipes(rows, 'missing').map(r => r.id), ['a', 'c']);
  assert.deepEqual(model.arrangeRecipes(rows, 'owned').map(r => r.id), ['b', 'd', 'c']);
});
