const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const canonical = require('../data/recipes.canonical.json');
const audit = require('../data/recipe-audit.json');
const hub = require('../data/hub-upgrades.json');
const gameHub = require('../data/game-hub-upgrades.snapshot.json');
const gameRecipes = require('../data/game-recipes.snapshot.json');
const repairs = require('../data/repair-recipes.canonical.json');
const catalog = require('../public/catalog.json');
let recipePlannerTotals;

test.before(async () => {
  ({ recipePlannerTotals } = await import('../public/modules/recipe-planner.mjs'));
});

const frontendSource = () => {
  const root = require('node:path').join(__dirname, '..', 'public', 'modules');
  const read = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? read(require('node:path').join(directory, entry.name)) : entry.name.endsWith('.mjs') ? [fs.readFileSync(require('node:path').join(directory, entry.name), 'utf8')] : []);
  return read(root).join('\n');
};

test('canonical recipe snapshot covers all three implemented stations', () => {
  assert.equal(canonical.schemaVersion, 1);
  assert.equal(canonical.recipes.workshop.length, 38);
  assert.equal(canonical.recipes.munitions.length, 23);
  assert.equal(canonical.recipes.upgrades.length, 36);
  assert.deepEqual(audit.counts, {
    workshop: 38,
    munitions: 23,
    upgrades: 36,
    components: 335,
    unsupportedComponents: 0,
    unsupportedProducts: 0
  });
});

const hubPrefix = 'Hub.Upgrade.Category.';
const upgradesByTag = new Map(canonical.recipes.upgrades.map(recipe => [recipe.upgradeTag, recipe]));
const crafting = [...canonical.recipes.workshop, ...canonical.recipes.munitions];
const gameById = new Map(gameRecipes.recipes.map(recipe => [recipe.id, recipe]));
const catalogIds = new Map(Object.keys(catalog).map(id => [id.toLowerCase(), id]));
const canonicalId = id => catalogIds.get(id.toLowerCase()) || id;
const ingredients = rows => Object.fromEntries(rows.map(({ itemId, quantity }) => [canonicalId(itemId), quantity]));

test('generated hub data preserves game costs, categories and quest gates with reviewed construction prerequisites', async () => {
  assert.equal(upgradesByTag.size, 36);
  assert.equal(hub.supportedGameVersion, '27071276');
  assert.equal(gameHub.gameBuild, hub.supportedGameVersion);
  const { HUB_UPGRADE_META } = await import('../public/modules/game-data.mjs');
  const gameUpgrades = new Map(gameHub.upgrades.map(row => [row.tag, row]));
  const cradlePrerequisites = new Map([
    [hubPrefix + 'BossRoom.01', [hubPrefix + 'BossRoom.00']],
    [hubPrefix + 'BossRoom.02', [hubPrefix + 'BossRoom.01']]
  ]);
  const expectedRequirements = tag => [...gameUpgrades.get(tag).requiredUpgradeTags, ...(cradlePrerequisites.get(tag) || [])];
  for (const { tag, prerequisiteChain } of hub.upgrades) {
    const actual = upgradesByTag.get(tag);
    const game = gameUpgrades.get(tag);
    assert.deepEqual({
      water: actual.minimumWater, credits: actual.credits, buildSeconds: actual.duration.seconds,
      items: ingredients(actual.components), required: actual.requiredUpgradeTags,
      quests: actual.questUpgradeTags, category: actual.category
    }, {
      water: game.water, credits: game.credits, buildSeconds: game.buildSeconds,
      items: ingredients(game.items), required: expectedRequirements(tag),
      quests: game.questUpgradeTags, category: game.category
    });
    const expectedChain = new Set(expectedRequirements(tag));
    for (const required of expectedChain) {
      assert.notEqual(required, tag);
      for (const ancestor of expectedRequirements(required)) expectedChain.add(ancestor);
    }
    assert.deepEqual(new Set(prerequisiteChain), expectedChain);
    assert.deepEqual(actual.prerequisiteChain, prerequisiteChain);
    assert.equal(HUB_UPGRADE_META[tag].category, game.category === 'Terminal' ? 'terminals' : 'welfare');
  }
});

test('verified Innards corrections and placeholder exclusions', () => {
  const upgrade = id => upgradesByTag.get(hubPrefix + id);
  assert.equal(upgrade('PersonalQuarters.00').credits, 75000);
  assert.equal(upgrade('PersonalQuarters.01').credits, 250000);
  assert.equal(upgrade('Shrine').credits, 2000000);
  assert.equal(ingredients(upgrade('Bar.03').components).Alcohol01, 10);
  assert.deepEqual(upgrade('Crafting.Booster').requiredUpgradeTags,
    ['Crafting.Ammo', 'Crafting.WeaponParts', 'Crafting.WeaponRepairs'].map(id => hubPrefix + id));
  for (const id of ['TransRoom.00', 'TvScreens.Mega']) {
    assert.deepEqual(upgrade(id).requiredUpgradeTags, []);
  }
  assert.deepEqual(upgrade('TransRoom.00').questUpgradeTags, ['Quest.SideQuest.TransTower.01']);
  assert.deepEqual(upgrade('TvScreens.Mega').questUpgradeTags, []);
  for (const tier of ['01', '02', '03']) {
    const tag = hubPrefix + 'TransRoom.' + tier;
    assert.equal(upgradesByTag.has(tag), false);
    assert.equal(hub.upgrades.some(upgrade => upgrade.tag === tag), false);
    assert.ok(audit.skippedUpgrades.some(upgrade => upgrade.tag === tag && /Placeholder/.test(upgrade.reason)));
  }
});

test('hub write rejects every missing Booster prerequisite and transitive water prerequisite before accessing the save', async () => {
  const { setHubUpgrades } = require('../services/save/hub');
  const tag = hubPrefix + 'Crafting.Booster';
  await assert.rejects(() => setHubUpgrades(null, [tag, hubPrefix + 'Crafting.Ammo']), {
    status: 422,
    incompletePrerequisites: ['Crafting.WeaponParts', 'Crafting.WeaponRepairs'].map(id => ({ tag, required: hubPrefix + id }))
  });
  const waterBot = hubPrefix + 'Water.WaterBot.Delivery.v3';
  await assert.rejects(() => setHubUpgrades(null, [waterBot]), {
    status: 422,
    incompletePrerequisites: ['v1', 'v2'].map(tier => ({ tag: waterBot, required: hubPrefix + 'Water.WaterBot.Delivery.' + tier }))
  });
  const chamber = hubPrefix + 'BossRoom.02';
  await assert.rejects(() => setHubUpgrades(null, [chamber]), {
    status: 422,
    incompletePrerequisites: ['00', '01'].map(tier => ({ tag: chamber, required: hubPrefix + 'BossRoom.' + tier }))
  });
});

test('generated crafting and repair data matches all admitted manufacturing rows and the frontend projection', async () => {
  const { RECIPE_DATA, REPAIR_RECIPES } = await import('../public/modules/recipe-data.mjs');
  assert.deepEqual(RECIPE_DATA, canonical);
  assert.deepEqual(REPAIR_RECIPES, repairs.recipes);
  assert.equal(gameRecipes.gameBuild, '27071276');
  assert.equal(gameRecipes.recipes.length, 107);
  assert.equal(REPAIR_RECIPES.length, 41);
  const expectedStation = { workshop: 'WeaponParts', munitions: 'Ammo' };
  for (const recipe of crafting) {
    const game = gameById.get(recipe.gameRow);
    assert.ok(game.stations.some(entry => entry.stationTag === hubPrefix + 'Crafting.' + expectedStation[recipe.station]));
    assert.equal(recipe.product.itemId, canonicalId(game.product.itemId));
    assert.equal(recipe.product.quantity, game.product.quantity);
    assert.deepEqual(ingredients(recipe.components), ingredients(game.components));
    assert.equal(recipe.duration.seconds, game.craftSeconds);
    assert.equal(recipe.duration.boosterSeconds, game.boosterSeconds);
  }
  for (const recipe of REPAIR_RECIPES) {
    const game = gameById.get(recipe.id);
    assert.equal(game.group, 'Recipe.RepairWeapon');
    assert.equal(recipe.productItemId, canonicalId(game.product.itemId));
    assert.equal(recipe.outputQty, game.product.quantity);
    assert.deepEqual({ [recipe.broken]: recipe.brokenQty, [recipe.iff]: recipe.iffQty }, ingredients(game.components));
    assert.equal(recipe.duration.seconds, game.craftSeconds);
    assert.equal(recipe.duration.boosterSeconds, game.boosterSeconds);
  }
});

test('verified AntiBoss and M16 requirements, and catalog-backed admission', () => {
  const recipe = id => crafting.find(recipe => recipe.gameRow === id);
  assert.deepEqual(ingredients(recipe('AntiBossDroneSummon').components), {
    Drone_Recovery: 1, RareLoot_132_MCCMilitaryComputerPowerCell: 1, RareLoot_20_MilitaryComputer: 1
  });
  const detPack = recipe('AntiBossC4');
  assert.equal(detPack.product.quantity, 3);
  assert.deepEqual(ingredients(detPack.components), {
    RareComputerBits: 3, RareLoot_101_Thermite: 6, RareLoot_106_PlasticExplosive: 6
  });
  const m16 = repairs.recipes.find(row => row.id === 'RFL23Repair');
  assert.equal(m16.brokenQty, 1);
  assert.equal(m16.duration.seconds, 1800);
  assert.equal(m16.duration.boosterSeconds, 600);
  const ied = recipe('Rig_IED').product;
  assert.equal(ied.itemId, 'RIG_EQUIPMENT_IED');
  assert.equal(ied.sourceMap, 'Damaged Weapons');
  assert.match(catalog[ied.itemId].dataTablePath, /DanglyDetailsData\.DanglyDetailsData$/);

  for (const id of ['DroneComponent_Inventory.Item.RareLoot_28_MilitaryCables', 'Grenade_Smoke']) {
    const game = gameById.get(id);
    const writable = [game.product, ...game.components].every(({ itemId }) => {
      const row = catalog[canonicalId(itemId)];
      return row?.dataTablePath && ['Items', 'Weapons', 'DamagedWeapons'].includes(row.inventoryMap);
    });
    assert.equal(Boolean(recipe(id)), writable, id);
  }
  assert.equal(recipe('DroneComponent_Inventory.Item.RareLoot_28_MilitaryCables').product.name, 'Military Cables');
  assert.deepEqual(audit.skippedRecipes.find(row => row.id === 'Grenade_Smoke')?.itemIds, ['Item.Ammo.SmokeGrenade']);
  for (const row of gameRecipes.recipes.filter(({ id }) => /^Recipe\.CRW0[12]\./.test(id))) {
    assert.equal(recipe(row.id), undefined);
    assert.ok(audit.skippedRecipes.some(entry => entry.id === row.id && /Unreleased/.test(entry.reason)));
  }
});

test('known hand-transcription regressions resolve to reference-save identities', () => {
  const all = [...canonical.recipes.workshop, ...canonical.recipes.munitions];
  const product = name => all.find(recipe => recipe.product.name === name).product;
  assert.equal(product('.45 ACP Ammo').itemId, 'Item.Ammo.45ACP');
  assert.equal(product('40mm Grenade').itemId, 'Item.Ammo.40mmHE');
  assert.equal(product('Decoy Grenade').itemId, 'Item.Ammo.NoiseMakerGrenade');
  const whiskey = all.flatMap(recipe => recipe.components).find(component => component.name === 'Whiskey');
  assert.equal(whiskey.itemId, 'Alcohol01');
});

test('components already resolvable elsewhere in the app are writable from recipes', () => {
  const all = [...canonical.recipes.workshop, ...canonical.recipes.munitions, ...canonical.recipes.upgrades];
  const drone = all.flatMap(recipe => recipe.components).find(component => component.name === 'Construction Drone');
  assert.equal(drone.itemId, 'Drone_Construction');
  assert.equal(drone.writable, true);
});

test('crafted intermediates use output batch sizes rather than multiplying full recipes', () => {
  const recipes = canonical.recipes.munitions;
  const cluster = recipes.find(recipe => recipe.product.name === 'Cluster Grenade');
  const clusterTotals = recipePlannerTotals(recipes, {}, cluster.id, 1).components;
  assert.equal(clusterTotals.find(component => component.name === 'Explosives').total, 1);
  assert.equal(clusterTotals.find(component => component.name === 'Old Paint Can').total, 3);
  assert.equal(clusterTotals.find(component => component.name === 'Fuse').total, 3);

  const pst = recipes.find(recipe => recipe.product.name === '.50 PST Ammo');
  const oneBatch = recipePlannerTotals(recipes, {}, pst.id, 8).components;
  assert.equal(oneBatch.find(component => component.name === 'Rare Metals').total, 2);
  assert.equal(oneBatch.find(component => component.name === 'Gunpowder').total, 2);
  const fourBatches = recipePlannerTotals(recipes, {}, pst.id, 32).components;
  assert.equal(fourBatches.find(component => component.name === 'Rare Metals').total, 4);
  assert.equal(fourBatches.find(component => component.name === 'Gunpowder').total, 4);
});

// Every recipe requirement now resolves to a catalog item on a writable map, so the planner
// has nothing left to show as "holding unknown". The frontend still filters unwritable
// requirements out of a mutation -- that guard has to survive a future wiki-only ingredient.
test('unsupported requirements are explicit and filtered before mutation', () => {
  assert.deepEqual(audit.unresolved, [], `unresolved recipe requirements: ${audit.unresolved.map(row => row.name).join(', ')}`);
  assert.equal(audit.counts.unsupportedComponents, 0);
  assert.equal(audit.counts.unsupportedProducts, 0);
  for (const recipes of Object.values(canonical.recipes)) {
    for (const recipe of recipes) {
      for (const component of recipe.components) {
        assert.ok(component.itemId, `${recipe.id} component ${component.name} has no item ID`);
        assert.ok(component.writable, `${recipe.id} component ${component.name} is not writable`);
      }
    }
  }
  const app = frontendSource();
  assert.match(app, /components\.filter\(component => component\.writable && component\.itemId\)/);
  assert.match(app, /sourceMap: component\.sourceMap/);
  assert.doesNotMatch(app, /WORKSHOP_RECIPES\.products|MUNITIONS_RECIPES\.products/);
});

test('frontend loads generated recipe data through the native module graph', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  assert.match(html, /<script type="module" src="app\.mjs\?v=/);
  const gameData = fs.readFileSync(require.resolve('../public/modules/game-data.mjs'), 'utf8');
  const planners = fs.readFileSync(require.resolve('../public/modules/features/settings-planners.mjs'), 'utf8');
  assert.match(gameData, /from '\.\/recipe-data\.mjs'/);
  assert.match(planners, /from '\.\.\/recipe-planner\.mjs'/);
  assert.doesNotMatch(html, /workshop-recipes\.js|munitions-recipes\.js/);
});


test('upgrades page renders only reviewed Hub upgrade tags', () => {
  const app = frontendSource();
  assert.match(app, /\.filter\(tag => HUB_UPGRADE_RECIPES\[tag\]\)/);
  assert.doesNotMatch(app, /DLC \/ Event Cosmetics|Other Save Flags/);
  assert.doesNotMatch(app, /renderHubUpgrades\(unlockedTags, gifts, otherFlags\)/);
});
