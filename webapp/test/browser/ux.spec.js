const { test, expect } = require('@playwright/test');
const express = require('express');
const path = require('node:path');

let server;
let baseURL;

test.beforeAll(async () => {
  const app = express();
  app.use(express.static(path.join(__dirname, '..', '..', 'public')));
  server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  baseURL = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function mockApi(page, options = {}) {
  const mutations = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== 'GET') mutations.push({ pathname, method, body: request.postDataJSON() });
    if (options.delayMutation && method !== 'GET') await new Promise(resolve => setTimeout(resolve, options.delayMutation));
    if (method !== 'GET' && options.mutationErrorPath === pathname) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: options.mutationError || 'fixture mutation failure' }) });
      return;
    }
    let body;
    if (pathname === '/api/session') body = { csrfToken: 'fixture-token' };
    else if (pathname === '/api/status') body = { gameRunning: [], compatibility: { compatible: true }, writeReady: true, mutation: {}, activeSaveDir: 'fixture', blockingReasons: [] };
    else if (pathname === '/api/dashboard') body = options.dashboard || { character: { tag: 'Pawn.Player.Gunhead', shortName: 'Gunhead', level: 1, xp: 0 }, loadout: {}, quests: [], inventory: [], currencies: { WaterBarrels: 10, TestCurrency: 20 } };
    else if (pathname === '/api/vendors') body = options.vendors || { factions: [], traders: [] };
    else if (pathname === '/api/vault') body = options.vault || { items: [], currency: { amount: 0 } };
    else if (pathname === '/api/characters') body = options.characters || [];
    else if (/^\/api\/characters\/[^/]+\/details$/.test(pathname)) body = options.characterDetails || { xp: 0, skills: [] };
    else if (pathname === '/api/stats') body = options.stats || { player: {}, damage: {}, factions: {}, characters: {}, maps: [], territory: [] };
    else if (pathname === '/api/weapon-builds') body = options.weaponBuilds || { categories: [], weapons: [] };
    else if (pathname === '/api/presets') body = options.presets || { weapons: [], rigs: [], summary: { weaponPresets: 0, rigPresets: 0, activeWeaponPreset: null } };
    else if (pathname === '/api/settings' && method === 'GET') body = options.settings || {};
    else if (pathname === '/api/rigs') body = options.rigs || { rigs: [], ownedCount: 0, totalCount: 0 };
    else if (pathname === '/api/hub-upgrades') body = options.hubUpgrades || [];
    else if (pathname === '/api/backups') body = options.backups || [];
    else if (pathname === '/api/inventory') {
      if (options.inventoryError) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'fixture inventory failure' }) });
        return;
      }
      body = options.inventory || [];
    }
    else if (pathname === '/api/inventory/catalog') body = options.inventoryCatalog || [];
    else if (pathname === '/api/weapon-xp') body = options.weaponXp || [];
    else if (pathname === '/api/weapon-xp/reference') body = options.weaponReference || {};
    else if (pathname === '/api/weapon-levels') body = require('../../services/weaponLevels').getWeaponLevels();
    else if (pathname === '/api/repair') body = options.repair || { repair: null, iffs: [], destroyed: {} };
    else body = { success: true, added: true, afterIntegrity: { passed: true }, afterFk: { passed: true }, operationId: 'fixture-op', backupId: 'fixture-backup', ...(options.mutationResponse || {}) };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return mutations;
}

test('native modules and external styles boot without frontend errors', async ({ page }) => {
  const pageErrors = [];
  const failedAssets = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('requestfailed', request => failedAssets.push(request.url()));
  await mockApi(page);
  await page.goto(baseURL);
  await expect(page.locator('[data-action="set-resource"]')).toHaveCount(2);
  expect(pageErrors).toEqual([]);
  expect(failedAssets).toEqual([]);
  expect(await page.locator('style').count()).toBe(0);
  expect(await page.locator('link[rel="stylesheet"][href*="styles.css"]').count()).toBe(1);
});

test('item loading clears busy state on errors and empty results', async ({ page }) => {
  await mockApi(page, { inventoryError: true });
  await page.goto(baseURL);
  await page.locator('[data-page="items"]').click();
  const list = page.locator('#itemsList');
  await expect(list).toContainText('Could not load your items');
  await expect(list).not.toHaveAttribute('aria-busy', 'true');

  await page.unroute('**/api/**');
  await mockApi(page, { inventory: [] });
  await page.reload();
  await expect(list).toContainText('No matching items');
  await expect(list).not.toHaveAttribute('aria-busy', 'true');
});

test('shared inventory identity renders one technical ID and reusable metadata', async ({ page }) => {
  await mockApi(page, { inventory: [{ name: 'RareLoot_33_Bolts', quantity: 3, sourceMap: 'Items', validLayout: true }] });
  await page.goto(baseURL);
  await page.locator('[data-page="items"]').click();
  const card = page.locator('.item-card');
  await expect(card).toContainText('Bolts');
  await expect(card.locator('.technical-details')).toHaveCount(1);
  await expect(card.locator('.item-taxonomy .item-pill')).not.toHaveCount(0);
  await expect(card.locator('.hv-badge')).toHaveCount(1);
  await expect(card.locator('.item-desc')).toHaveCount(1);
});

test('inventory mutation feedback has shared receipt and accessible error semantics', async ({ page }) => {
  const inventory = [{ name: 'RareLoot_33_Bolts', quantity: 3, sourceMap: 'Items', validLayout: true }];
  await mockApi(page, { inventory });
  await page.goto(baseURL);
  await page.locator('[data-page="items"]').click();
  await page.locator('[data-action="update-item"]').click();
  const success = page.locator('#op-RareLoot_33_Bolts');
  await expect(success).toHaveClass(/success/);
  await expect(success).toHaveAttribute('role', 'status');
  await expect(success).toHaveAttribute('aria-live', 'polite');
  await expect(success.locator('.receipt')).toHaveCount(1);

  await page.unroute('**/api/**');
  await mockApi(page, {
    inventory,
    mutationErrorPath: '/api/inventory/update',
    mutationError: 'SQL failed at C:\\private\\save <img data-inline-probe src=x>'
  });
  await page.reload();
  await page.locator('[data-page="items"]').click();
  await page.locator('[data-action="update-item"]').click();
  const failure = page.locator('#op-RareLoot_33_Bolts');
  await expect(failure).toHaveClass(/error/);
  await expect(failure).toHaveAttribute('role', 'alert');
  await expect(failure).toHaveAttribute('aria-live', 'assertive');
  await expect(failure).toContainText('This quantity could not be saved.');
  await expect(failure.locator('[data-inline-probe]')).toHaveCount(0);
  await expect(failure.locator('.technical-details')).toContainText('SQL failed');
});

test('shared entity cards keep consistent anatomy, escaped content, and narrow layouts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page, { presets: {
    weapons: [{
      active: true,
      bisScore: 4,
      category: 'Rifle',
      saveIndex: 1,
      name: '<img data-card-probe src=x>',
      weaponName: 'Fixture rifle',
      weaponId: 'Fixture.Weapon',
      attachments: [],
      bisSupported: false,
      bisMatches: 0,
      bisMissing: []
    }],
    rigs: [],
    summary: { weaponPresets: 1, rigPresets: 0, activeWeaponPreset: 'Fixture' }
  } });
  await page.goto(`${baseURL}/#presets`);
  const preset = page.locator('.preset-card.card-ui');
  await expect(preset).toHaveCount(1);
  await expect(preset.locator('.card-ui__header h3')).toContainText('<img data-card-probe src=x>');
  await expect(preset.locator('[data-card-probe]')).toHaveCount(0);
  await expect(preset.locator('.card-ui__status .preset-badge.active')).toContainText('Active');
  await expect(preset.locator('.card-ui__status .preset-badge.score')).toHaveText('Build score 4');
  await expect(preset.locator('.card-ui__status')).not.toContainText('Match 4');
  await expect(preset.locator('.card-ui__footer')).toContainText('No recommended-build comparison available.');
  expect(await preset.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  const [presetIdentityBox, presetStatusBox] = await Promise.all([
    preset.locator('.card-ui__identity').boundingBox(),
    preset.locator('.card-ui__status').boundingBox()
  ]);
  expect(presetIdentityBox.width).toBeGreaterThan(180);
  expect(presetStatusBox.y).toBeGreaterThanOrEqual(presetIdentityBox.y + presetIdentityBox.height - 1);
  expect(Math.abs(presetStatusBox.x - presetIdentityBox.x)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#crafting`);
  const recipe = page.locator('.recipe-card.card-ui').first();
  await expect(recipe).toBeVisible();
  await expect(recipe.locator('.card-ui__status .recipe-badge')).toHaveCount(1);
  await expect(recipe.locator('.card-ui__footer .recipe-card-actions button')).toHaveCount(2);
  const recipeActions = recipe.locator('.recipe-card-actions');
  const [addMissingBox, addAllBox] = await Promise.all([
    recipeActions.locator('[data-action="craft-add-missing"]').boundingBox(),
    recipeActions.locator('[data-action="craft-add-all"]').boundingBox()
  ]);
  expect(Math.abs(addMissingBox.y - addAllBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(addMissingBox.height - addAllBox.height)).toBeLessThanOrEqual(1);
  expect(await recipeActions.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await recipe.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await recipeActions.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await recipe.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('weapon XP actions use clear labels and responsive control sizing', async ({ page }) => {
  const weaponXp = [{ weapon: 'Fixture.Weapon', xp: 10 }];
  await mockApi(page, { weaponXp, weaponReference: { 'Fixture.Weapon': 100 } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${baseURL}/#weapon-xp`);

  const card = page.locator('.weapon-card.card-ui');
  const input = card.locator('.weapon-actions input');
  const editor = card.locator('.weapon-xp-editor');
  await expect(input).toBeHidden();
  await editor.locator('summary').press('Enter');
  const setXp = card.getByRole('button', { name: 'Set XP', exact: true });
  const raise = card.getByRole('button', { name: 'Raise to Level 50', exact: true });
  await expect(setXp).toBeVisible();
  await expect(raise).toBeVisible();
  const inputBox = await input.boundingBox();
  const setBox = await setXp.boundingBox();
  expect(Math.abs(setBox.height - inputBox.height)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 320, height: 740 });
  for (const button of [setXp, raise, editor.locator('summary')]) {
    const buttonBox = await button.boundingBox();
    expect(buttonBox.width).toBeGreaterThanOrEqual(44);
    expect(buttonBox.height).toBeGreaterThanOrEqual(44);
  }
  expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('dashboard empty states share anatomy and offer a direct inventory recovery action', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#dashboard`);
  await expect(page.locator('#dashQuests .empty-state__title')).toHaveText('No quests found');
  await expect(page.locator('#dashInventory .empty-state__title')).toHaveText('Inventory is empty');
  await expect(page.locator('#dashFactionTrust .empty-state__title')).toHaveText('No faction scores found');
  const action = page.locator('#dashInventory [data-action="show-page"][data-page-target="items"]');
  await expect(action).toBeVisible();
  await action.click();
  await expect(page).toHaveURL(/#items$/);
  await expect(page.locator('#page-items')).toBeVisible();
  await expect(page.locator('#itemsOwnership')).toHaveValue('missing');
  await page.goto(`${baseURL}/#backups`);
  await expect(page.locator('#backupList .empty-state__title')).toHaveText('No application backups found');
});

test('overview inventory, vault, and faction trust emphasize useful summaries and actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page, {
    dashboard: {
      character: { tag: 'Pawn.Player.Gunhead', shortName: 'Gunhead', level: 1, xp: 0 },
      loadout: {}, quests: [], currencies: { WaterBarrels: 10, TestCurrency: 20 },
      inventory: [
        { name: 'Drone_FastTravel', quantity: 8 },
        { name: 'Drone_Construction', quantity: 3 },
        { name: 'Drone_Recovery', quantity: 1 }
      ]
    },
    vault: {
      currency: { amount: 12345 },
      items: Array.from({ length: 7 }, (_, index) => ({ name: `Vault_Item_${index}`, tag: `Vault.Tag.${index}`, quantity: index + 1 }))
    },
    vendors: { factions: [
      { faction: 'Trusted faction', score: 160000 },
      { faction: 'Neutral faction', score: 500 },
      { faction: 'Untrusted faction', score: -10 }
    ], traders: [] }
  });
  await page.goto(`${baseURL}/#dashboard`);

  await expect(page.locator('.inventory-overview-metrics .overview-metric strong')).toHaveText(['3', '12']);
  await expect(page.locator('.inventory-mix-row')).not.toHaveCount(0);
  await expect(page.locator('.inventory-overview-actions button').first()).toContainText('Manage items');

  await expect(page.locator('.vault-overview-metrics .overview-metric strong')).toHaveText(['12,345', '7', '28']);
  await expect(page.locator('#dashVault > .vault-item-list .vault-item-row')).toHaveCount(5);
  await expect(page.locator('.vault-more > summary')).toHaveText('Show 2 more items');

  await expect(page.locator('.overview-trust-summary')).toContainText('1 untrusted');
  await expect(page.locator('.overview-trust-name')).toHaveText(['Untrusted faction', 'Neutral faction', 'Trusted faction']);
  await expect(page.locator('.overview-trust-tier')).toHaveText(['Untrusted (I)', 'Neutral (II)', 'Trusted (III)']);
  for (const selector of ['.overview-card--inventory', '.overview-card--vault', '.overview-card--trust']) {
    const card = page.locator(selector);
    expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('editable entity cards preserve headings, states, controls, and narrow containment', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  const probe = '<img data-editable-card-probe src=x>';
  await mockApi(page, {
    characters: [{ name: probe, characterId: 'fixture-character', level: 2, xp: 10 }],
    dashboard: { character: { tag: probe }, loadout: {}, quests: [], inventory: [], currencies: {} },
    weaponXp: [{ weapon: probe, xp: 10 }],
    weaponReference: { [probe]: 100 },
    vendors: { factions: [{ faction: probe, scope: 'Fixture.Faction', score: 0 }], traders: [], economy: null }
  });
  await page.goto(`${baseURL}/#characters`);
  const character = page.locator('.char-card.card-ui');
  await expect(character.locator('h3.card-ui__title')).toContainText(probe);
  await expect(character.locator('.char-active-badge')).toContainText('Active');
  await expect(character.locator('.card-ui__footer [data-action="set-prestige"]')).toHaveCount(1);
  await expect(character.locator('[data-action="apply-prestige"]')).toHaveCount(0);
  await expect(character.locator('[data-editable-card-probe]')).toHaveCount(0);
  expect(await character.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#weapon-xp`);
  const weapon = page.locator('.weapon-card.card-ui');
  await expect(page.locator('#weaponXpHeading')).toHaveJSProperty('tagName', 'H3');
  await expect(weapon.locator('h4.card-ui__title')).toContainText(probe);
  await expect(weapon.locator('.card-ui__footer [data-action="set-weapon-xp"]')).toHaveCount(2);
  await expect(weapon.locator('[data-editable-card-probe]')).toHaveCount(0);
  expect(await weapon.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#vendors`);
  const vendor = page.locator('.vendor-card.card-ui');
  await expect(page.locator('h3.vendor-section-title', { hasText: 'Vendor access' })).toHaveCount(1);
  await expect(page.locator('h3.vendor-section-title', { hasText: 'Faction trust' })).toHaveCount(1);
  await expect(vendor.locator('h4.card-ui__title')).toContainText(probe);
  await expect(vendor.locator('.card-ui__status .vendor-tier')).toContainText('Neutral');
  await expect(vendor.locator('.trust-track')).toHaveCount(1);
  await expect(vendor.locator('.card-ui__footer [data-action="set-faction"]')).toHaveCount(4);
  await expect(vendor.locator('[data-editable-card-probe]')).toHaveCount(0);
  expect(await vendor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('Vendors prioritizes faction trust, integrates unlocks, and keeps stock secondary', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page, { vendors: {
    factions: [
      { faction: 'Europa', scope: 'Scope.Faction.Europa', score: 160000 },
      { faction: 'Eurasia', scope: 'Scope.Faction.Eurasia', score: -50 },
      { faction: 'Euruska', scope: 'Scope.Faction.Euruska', score: 500 }
    ],
    traders: [
      { key: 'Trader.Kane.Unlocked', unlocked: false },
      { key: 'Trader.Luca.Unlocked', unlocked: true }
    ],
    economy: {
      nextResetEvent: '2099-01-01T00:00:00.000Z',
      vendors: [{ name: 'AmmoVendor_V1', lastReset: null, consumedItems: [{ itemId: 'Drone_FastTravel', quantity: 2 }] }]
    }
  } });
  await page.goto(`${baseURL}/#vendors`);

  await expect(page.locator('.vendor-page-summary .vendor-summary-tile strong')).toContainText(['8', '1', '1', '1']);
  await expect(page.locator('.vendor-page-section').first()).toHaveClass(/vendor-page-section--trust/);
  await expect(page.locator('.vendor-card .card-ui__title')).toContainText(['Eurasia', 'Euruska', 'Europa']);

  const kane = page.locator('.trader-card', { has: page.locator('h4', { hasText: 'Kane' }) });
  const luca = page.locator('.trader-card', { has: page.locator('h4', { hasText: 'Luca' }) });
  await expect(kane.locator('.vendor-unlock-control .trader-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(luca.locator('.vendor-unlock-control .trader-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.trader-card-toggle')).toHaveCount(0);

  const stock = page.locator('.vendor-stock-disclosure');
  await expect(stock).not.toHaveAttribute('open', '');
  await expect(stock.locator(':scope > summary')).toContainText('Sales and restock history');
  await expect(stock.locator('.vendor-stock-count')).toHaveText('1 shop');
  expect(await page.locator('#page-vendors').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('shared status badges preserve card anatomy, domain hooks, and narrow containment', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await mockApi(page, {
    vendors: { factions: [{ faction: 'Scavengers', scope: 'Scavengers', score: 2200 }], traders: [], economy: null },
    hubUpgrades: [{ upgradeTag: 'Hub.Upgrade.Category.Crafting.Ammo' }],
    rigs: {
      rigs: [
        { id: 'OwnedRig', name: 'Owned rig', owned: true, weightClass: 'Medium', minCapacity: 10, maxCapacity: 20, weight: 3, slots: {}, compatibleCharacters: [], highQualityContainers: [], highQualityContainerSet: [] },
        { id: 'MissingRig', name: 'Missing rig', owned: false, weightClass: 'Light', minCapacity: 5, maxCapacity: 10, weight: 2, slots: {}, compatibleCharacters: [], highQualityContainers: [], highQualityContainerSet: [] }
      ],
      ownedCount: 1,
      totalCount: 2
    },
    repair: {
      repair: null,
      iffs: [{ tag: 'IFF_Europa_03', quantity: 2 }],
      destroyed: { GRL01_Broken: 1 }
    }
  });

  await page.goto(`${baseURL}/#hub-upgrades`);
  const hub = page.locator('.hub-card.card-ui').first();
  await expect(page.locator('h3.hub-category-heading').first()).toBeVisible();
  await expect(page.locator('h4.hub-group-heading').first()).toBeVisible();
  await expect(hub.locator('h5.card-ui__title')).toBeVisible();
  await expect(page.locator('.hub-card .hub-pill.unlocked')).toHaveClass(/status-badge--success/);
  await expect(page.locator('.hub-card .hub-pill.available').first()).toHaveClass(/status-badge--info/);
  await expect(page.locator('.hub-card .hub-pill.locked').first()).toHaveClass(/status-badge--danger/);
  await expect(page.locator('.hub-card.available [data-action="add-upgrade-materials"]').first()).toBeVisible();
  await expect(hub.locator('.card-ui__footer [data-action="toggle-upgrade"]')).toHaveCount(1);
  const [hubIdentityBox, hubStatusBox] = await Promise.all([
    hub.locator('.card-ui__identity').boundingBox(),
    hub.locator('.card-ui__status').boundingBox()
  ]);
  expect(hubStatusBox.y).toBeGreaterThanOrEqual(hubIdentityBox.y + hubIdentityBox.height - 1);
  expect(Math.abs(hubStatusBox.x - hubIdentityBox.x)).toBeLessThanOrEqual(1);
  expect(await hub.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#vendors`);
  const trader = page.locator('.trader-card.card-ui').first();
  await expect(trader).toHaveClass(/card-ui--compact/);
  await expect(trader.locator('h4.card-ui__title')).toBeVisible();
  await expect(trader.locator('.card-ui__status .trader-status')).toBeVisible();
  expect(await trader.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#crafting`);
  const recipeBadge = page.locator('.recipe-card .recipe-badge.missing').first();
  await expect(recipeBadge).toHaveClass(/status-badge--warning/);
  await expect(recipeBadge).toContainText('Missing');
  expect(await recipeBadge.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#rigs`);
  await expect(page.locator('.rig-owned-badge.owned')).toHaveClass(/status-badge--success/);
  await expect(page.locator('.rig-owned-badge.missing')).toHaveClass(/status-badge--danger/);
  const rigCard = page.locator('.rig-card.card-ui').first();
  expect(await rigCard.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#repair`);
  const readyRepair = page.locator('.repair-card.card-ui.ok').first();
  await expect(readyRepair).toHaveClass(/card-ui--compact/);
  await expect(readyRepair.locator('h4.card-ui__title')).toHaveText('Grenade Launcher');
  await expect(readyRepair.locator('.repair-availability')).toHaveText('Ready');
  await expect(readyRepair.locator('.repair-availability.ok')).toHaveClass(/status-badge--success/);
  await expect(readyRepair.locator('.repair-card-status')).toContainText('Ready to repair');
  const unavailableRepair = page.locator('.repair-card.card-ui.no').first();
  await expect(unavailableRepair.locator('.repair-availability')).toHaveText('Missing');
  await expect(unavailableRepair.locator('.repair-availability.no')).toHaveClass(/status-badge--warning/);
  await expect(unavailableRepair.locator('.repair-card-status')).toContainText(/Missing destroyed weapon|Need \d+ more/);
  await expect(page.locator('.repair-card-dot')).toHaveCount(0);
  expect(await readyRepair.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('shared metric grids preserve values, descriptions, zero states, and narrow containment', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  const probe = '<img data-metric-probe src=x>';
  await mockApi(page, {
    stats: { player: { kills: 12, deaths: 3, extractions: 7, downed: 2, attacks: 90, xp: 12345 }, damage: {}, factions: {}, characters: {}, maps: [], territory: [] },
    repair: { repair: null, iffs: [{ tag: probe, quantity: 0 }], destroyed: {} },
    rigs: { rigs: [{ id: 'FixtureRig', name: 'Fixture rig', owned: true, weightClass: 'Medium', minCapacity: 10, maxCapacity: 20, weight: 3, slots: {}, compatibleCharacters: [], highQualityContainers: [], highQualityContainerSet: [] }], ownedCount: 1, totalCount: 1 }
  });

  await page.goto(`${baseURL}/#stats`);
  // Kills, K/D and extraction rate lead the summary as a hero figure, a ratio and
  // a meter; the remaining five counts stay ordinary metric-grid tiles.
  const lifetime = page.locator('#page-stats .lifetime');
  await expect(lifetime.locator('.lifetime-hero__value')).toHaveText('12');
  await expect(lifetime.locator('.lifetime-ratio__value')).toHaveText('4.00');
  await expect(lifetime.locator('.lifetime-meter__value')).toHaveText('70%');
  // Scoped to the Stats page: the Overview renders the very same component, so an
  // unscoped locator matches both copies in the SPA's always-present markup.
  const statsGrid = page.locator('#page-stats dl.lifetime-kpis');
  await expect(page.locator('dl.lifetime-kpis')).toHaveCount(2);
  await expect(statsGrid.locator('dt')).toHaveCount(5);
  await expect(statsGrid.locator('dd')).toHaveCount(5);
  await expect(statsGrid).toContainText('12,345');
  await expect(statsGrid).toContainText('Total XP');
  expect(await statsGrid.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await lifetime.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#repair`);
  const repairSummary = page.locator('dl[aria-label="Repair bench summary"]');
  await expect(repairSummary.locator('dt')).toHaveCount(3);
  await expect(repairSummary.locator('dd')).toHaveCount(3);
  await expect(repairSummary).toContainText('0 / 41');
  const iff = page.locator('dl[aria-label="Faction IFF chip inventory"] .iff-card.zero');
  await expect(iff.locator('dd strong')).toHaveText('0');
  await expect(iff).toContainText(probe);
  await expect(iff.locator('[data-metric-probe]')).toHaveCount(0);
  expect(await repairSummary.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await iff.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await page.goto(`${baseURL}/#rigs`);
  const rigSummary = page.locator('dl[aria-label="Rig ownership summary"]');
  await expect(rigSummary.locator('dt')).toHaveCount(3);
  await expect(rigSummary.locator('dd')).toHaveCount(3);
  await expect(rigSummary).toContainText('1 / 1');
  expect(await rigSummary.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('Overview resources send the current mutation method and JSON body', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(baseURL);
  await page.locator('#res-WaterBarrels').fill('12');
  await page.locator('[data-action="set-resource"][data-id="WaterBarrels"]').click();
  await expect.poll(() => mutations.length).toBeGreaterThan(0);
  expect(mutations[0]).toMatchObject({ pathname: '/api/currencies/WaterBarrels', method: 'PUT', body: { amount: 12 } });

  await page.locator('#res-Drone_Recovery').fill('3');
  await page.locator('[data-action="add-resource"][data-id="Drone_Recovery"]').click();
  await expect.poll(() => mutations.length).toBe(2);
  expect(mutations[1]).toMatchObject({ pathname: '/api/inventory/add', method: 'POST', body: { itemId: 'Drone_Recovery', quantity: 3 } });
});

// added: false means /inventory/add INCREMENTED an existing row, not that the
// write was refused. The Overview add button used to chase it with an absolute
// /inventory/update, which overwrote the whole stack with the amount added
// (add 3 to a stack of 102 left you with 3). One request, and the displayed
// total comes from the receipt.
test('adding to an already-owned resource issues no follow-up update and shows the new total', async ({ page }) => {
  const mutations = await mockApi(page, { mutationResponse: { added: false, quantity: 105 } });
  await page.goto(baseURL);
  await page.locator('#res-Drone_Recovery').fill('3');
  await page.locator('[data-action="add-resource"][data-id="Drone_Recovery"]').click();
  await expect(page.locator('#resvalue-Drone_Recovery')).toHaveText('105');
  expect(mutations).toHaveLength(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/inventory/add', method: 'POST', body: { itemId: 'Drone_Recovery', quantity: 3 } });
});

test('fractional inputs are rejected without issuing a mutation', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(baseURL);
  await page.locator('#res-WaterBarrels').fill('5.5');
  await page.locator('[data-action="set-resource"][data-id="WaterBarrels"]').click();
  await expect(page.locator('#res-WaterBarrels')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#resmsg-WaterBarrels')).toContainText('whole number');
  expect(mutations).toHaveLength(0);
});

test('value editors select, invoke only the marked primary action, and ignore disabled or outside inputs', async ({ page }) => {
  const mutations = await mockApi(page, { weaponXp: [{ weapon: 'Scope.Weapon.RFL12', xp: 100 }], weaponReference: { 'Scope.Weapon.RFL12': 1000 } });
  await page.goto(baseURL);
  const water = page.locator('#res-WaterBarrels.value-editor');
  await water.fill('123');
  await water.blur();
  await water.focus();
  await page.keyboard.type('7');
  await expect(water).toHaveValue('7');
  await water.fill('123');
  await water.press('Enter');
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/currencies/WaterBarrels', method: 'PUT', body: { amount: 123 } });

  await page.evaluate(async () => { const { bindValueEditors } = await import('/modules/value-editor.mjs'); bindValueEditors(); bindValueEditors(); });
  await water.fill('124');
  await water.press('Enter');
  await expect.poll(() => mutations.length).toBe(2);
  expect(mutations[1]).toMatchObject({ pathname: '/api/currencies/WaterBarrels', method: 'PUT', body: { amount: 124 } });

  await water.evaluate(input => { input.closest('.value-editor-pair').querySelector('[data-value-submit]').disabled = true; });
  await water.press('Enter');
  await page.waitForTimeout(40);
  expect(mutations).toHaveLength(2);

  await page.goto(`${baseURL}/#crafting`);
  await page.locator('.recipe-qty-input').first().press('Enter');
  await page.waitForTimeout(40);
  expect(mutations).toHaveLength(2);
});

test('Weapon XP value editor Enter uses Set rather than the reference preset', async ({ page }) => {
  const mutations = await mockApi(page, { weaponXp: [{ weapon: 'Scope.Weapon.RFL12', xp: 100 }], weaponReference: { 'Scope.Weapon.RFL12': 1000 } });
  await page.goto(`${baseURL}/#weapon-xp`);
  await page.locator('.weapon-xp-editor > summary').click();
  const xp = page.locator('.weapon-actions .value-editor');
  await xp.fill('321');
  await xp.press('Enter');
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/weapon-xp/Scope.Weapon.RFL12', method: 'PUT', body: { xp: 321 } });
});

test('value editor pairs are named and contained on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width:390, height:740 });
  await mockApi(page, {
    weaponXp: [{ weapon:'Scope.Weapon.RFL12', xp:100 }],
    weaponReference: { 'Scope.Weapon.RFL12':1000 },
    vendors: { factions:[{ faction:'Scavengers', scope:'Scavengers', score:0 }], traders:[], economy:null },
    characters: [{ name:'Pawn.Player.Gunhead', characterId:'fixture-character', level:2, xp:10 }],
    characterDetails: { xp:10, skills:[] }
  });
  await page.goto(baseURL);
  await expect(page.locator('#res-WaterBarrels.value-editor')).toHaveAttribute('aria-label', 'New quantity for Water');
  await page.goto(`${baseURL}/#weapon-xp`);
  await page.locator('.weapon-xp-editor > summary').click();
  await expect(page.getByRole('spinbutton', { name: 'Exact XP for M4A1' })).toBeVisible();
  await page.goto(`${baseURL}/#vendors`);
  await expect(page.locator('.vendor-score .value-editor')).toHaveAttribute('aria-label', 'Trust score for Scavengers');
  await page.goto(`${baseURL}/#characters`);
  await expect(page.locator('.char-control-group .value-editor')).toHaveCount(2);
  await page.locator('[data-action="show-character"]').click();
  await page.locator('.char-profile-details > summary').click();
  await expect(page.locator('.char-detail-actions > .value-editor-pair')).toHaveCount(2);
  await expect(page.locator('.char-detail-actions .value-editor').first()).toHaveAttribute('aria-label', /for Gunhead/);
  const pairs = page.locator('#page-character .value-editor-pair');
  for (let i = 0; i < await pairs.count(); i++) {
    expect(await pairs.nth(i).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('mobile navigation isolates content and restores toggle focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page);
  await page.goto(baseURL);
  const header = page.locator('.header');
  expect((await header.boundingBox()).height).toBeLessThan(130);
  await expect(page.locator('#gameStatus')).toBeVisible();
  await expect(page.locator('#writesStatus')).toBeVisible();
  await page.locator('#navToggle').click();
  await expect(page.locator('#main-content')).toHaveAttribute('inert', '');
  await expect(page.locator('#navBackdrop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#main-content')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#navToggle')).toBeFocused();
});

test('shared filter toolbars reset scoped controls, preserve navigation, and remain responsive', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockApi(page, {
    weaponXp: [
      { weapon: 'Scope.Weapon.RFL12', xp: 100 },
      { weapon: 'Scope.Weapon.PST02', xp: 200 }
    ],
    weaponReference: { 'Scope.Weapon.RFL12': 1000, 'Scope.Weapon.PST02': 2000 }
  });
  await page.goto(`${baseURL}/#hub-upgrades`);

  const bars = page.locator('.filter-bar--sticky');
  await expect(bars).toHaveCount(7);
  for (let index = 0; index < await bars.count(); index++) {
    expect(await bars.nth(index).evaluate(node => getComputedStyle(node).position)).toBe('sticky');
  }

  await page.locator('#hubSearch').fill('water');
  await page.locator('#hubStatusFilter').selectOption('locked');
  await page.locator('[data-action="clear-hub-filters"]').click();
  await expect(page.locator('#hubSearch')).toHaveValue('');
  await expect(page.locator('#hubStatusFilter')).toHaveValue('');
  await expect(page.locator('#hubSearch')).toBeFocused();

  await page.goto(`${baseURL}/#presets`);
  await page.locator('#presetSearch').fill('fixture');
  await page.locator('#presetType').selectOption('rigs');
  await page.locator('[data-action="clear-preset-filters"]').click();
  await expect(page.locator('#presetSearch')).toHaveValue('');
  await expect(page.locator('#presetType')).toHaveValue('weapons');
  await expect(page.locator('#presetSearch')).toBeFocused();
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('presetType'))).toBe('weapons');

  await page.goto(`${baseURL}/#weapon-xp`);
  await page.locator('#weaponXpSearch').fill('rifle');
  await page.locator('#weaponFilter').selectOption({ index: 1 });
  await page.locator('[data-action="clear-weapon-xp-filters"]').click();
  await expect(page.locator('#weaponXpSearch')).toHaveValue('');
  await expect(page.locator('#weaponFilter')).toHaveValue('');
  await expect(page.locator('#weaponXpSearch')).toBeFocused();
  await expect(page.locator('#setWeaponReferenceButton')).toBeVisible();

  await page.goto(`${baseURL}/#crafting`);
  await page.locator('#craftingKindMunitions').click();
  await page.locator('#craftingSearch').fill('grenade');
  await page.locator('#craftingStateFilter').selectOption('missing');
  await page.locator('[data-action="clear-crafting-filters"]').click();
  await expect(page.locator('#craftingSearch')).toHaveValue('');
  await expect(page.locator('#craftingStateFilter')).toHaveValue('any');
  await expect(page.locator('#craftingSearch')).toBeFocused();
  await expect(page.locator('#craftingKindMunitions')).toHaveAttribute('aria-selected', 'true');

  await page.setViewportSize({ width: 320, height: 740 });
  const mobileBars = [
    ['hub-upgrades', '.hub-filter-bar'],
    ['presets', '.preset-toolbar'],
    ['weapon-builds', '.weapon-build-toolbar'],
    ['weapon-xp', '.weapon-xp-controls'],
    ['items', '.items-filter-bar'],
    ['rigs', '.rig-filter-bar'],
    ['crafting', '.recipe-filter-bar']
  ];
  for (const [route, selector] of mobileBars) {
    await page.goto(`${baseURL}/#${route}`);
    const bar = page.locator(selector);
    expect(await bar.evaluate(node => getComputedStyle(node).position)).toBe('static');
    expect(await bar.evaluate(node => {
      const children = [...node.children].filter(child => child.getBoundingClientRect().height > 0);
      const left = children[0]?.getBoundingClientRect().left || 0;
      return children.every(child => Math.abs(child.getBoundingClientRect().left - left) <= 1);
    })).toBe(true);
    expect(await bar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('a visible single-flight indicator accompanies slow mutations', async ({ page }) => {
  await mockApi(page, { delayMutation: 300 });
  await page.goto(baseURL);
  await page.locator('#res-WaterBarrels').fill('11');
  const click = page.locator('[data-action="set-resource"][data-id="WaterBarrels"]').click();
  await expect(page.locator('#mutationStatus')).toBeVisible();
  await expect(page.locator('#mutationStatusLabel')).toContainText('Updating resources');
  await click;
  await expect(page.locator('#mutationStatus')).toBeHidden();
});

test('primary action colors meet WCAG AA contrast', async ({ page }) => {
  await mockApi(page);
  await page.goto(baseURL);
  const ratio = await page.locator('[data-action="set-resource"][data-id="WaterBarrels"]').evaluate(element => {
    const style = getComputedStyle(element);
    const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const luminance = value => rgb(value).map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
    const foreground = luminance(style.color), background = luminance(style.backgroundColor);
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test('routine weapon mutations report inline with a verification receipt', async ({ page }) => {
  await mockApi(page, { weaponXp: [{ weapon: 'Scope.Weapon.RFL12', xp: 100 }], weaponReference: { 'Scope.Weapon.RFL12': 1000 } });
  await page.goto(baseURL);
  await page.locator('[data-page="weapon-xp"]').click();
  await page.locator('.weapon-xp-editor > summary').click();
  await page.locator('[id="xp-Scope.Weapon.RFL12"]').fill('250');
  await page.locator('[data-action="set-weapon-xp"]').first().click();
  await expect(page.locator('#weaponXpOperationStatus')).toContainText('Weapon XP set to 250');
  await expect(page.locator('#weaponXpOperationStatus .receipt')).toContainText('Change verified');
  await expect(page.locator('#appDialog')).not.toBeVisible();
});

test('API-provided markup is rendered as inert text', async ({ page }) => {
  const payload = '<img data-escape-probe src=x onerror="window.__escapeProbe=1">';
  await mockApi(page, {
    dashboard: { character: { tag: 'Pawn.Player.Unknown', shortName: payload, level: 1, xp: 0 }, loadout: {}, quests: [], inventory: [], currencies: { WaterBarrels: 10, TestCurrency: 20 } },
    characters: [{ characterId: 'fixture', name: payload, level: 1, xp: 0 }]
  });
  await page.goto(baseURL);
  await expect(page.locator('#dashCharacter')).toContainText(payload);
  await expect(page.locator('[data-escape-probe]')).toHaveCount(0);
  await page.locator('[data-page="characters"]').click();
  await expect(page.locator('#charactersList')).toContainText(payload);
  await expect(page.locator('[data-escape-probe]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__escapeProbe)).toBeUndefined();
});

test('confirmation dialog uses action-specific tone and Cancel/Escape are no-ops with focus return', async ({ page }) => {
  const weapon = { id: 'A', name: 'A', category: 'Rifle', weaponOwned: true, stats: {}, build: { missing: 1, owned: 0, score: 50, parts: [], suppressed: false, suppressionMessage: '' } };
  const mutations = await mockApi(page, { weaponBuilds: { categories: ['Rifle'], weapons: [weapon] } });
  await page.goto(baseURL);
  await page.locator('[data-page="weapon-builds"]').click();
  const trigger = page.locator('#weaponBuildAddOwned');
  await trigger.click();
  await expect(page.locator('#appDialog')).toBeVisible();
  await expect(page.locator('#appDialogTitle')).toHaveText('Add recommended parts?');
  await expect(page.locator('#appDialogAccept')).toHaveText(/Add recommended parts/);
  // Adding parts goes through the same inventory-write path as any ordinary
  // Add Item and is not destructive, so it deliberately carries the neutral
  // primary tone. Reserving warn/danger for actions that actually destroy
  // progress is what keeps those warnings meaningful -- the destructive case
  // is asserted below so this stays a tone *contrast* test, not just a
  // recording of whatever tone the code happens to use.
  await expect(page.locator('#appDialogAccept')).toHaveClass(/btn-primary/);
  await expect(page.locator('#appDialogAccept')).not.toHaveClass(/btn-warn|danger-btn/);
  await expect(page.locator('#appDialogAccept .action-icon')).toHaveCount(1);
  const duplicateResult = await page.evaluate(async () => {
    const { confirmAction } = await import('/modules/feedback.mjs');
    return confirmAction('Second request', { title: 'Second dialog' });
  });
  expect(duplicateResult).toBe(false);
  await expect(page.locator('#appDialogTitle')).toHaveText('Add recommended parts?');
  await page.setViewportSize({ width:320, height:740 });
  const appActions = page.locator('#appDialog .dialog-actions');
  expect(await appActions.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  for (const button of await appActions.locator('button').all()) {
    const box = await button.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.locator('#appDialogCancel').click();
  await expect(trigger).toBeFocused();
  expect(mutations).toHaveLength(0);
  await trigger.click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appDialog')).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(mutations).toHaveLength(0);
});

test('backup confirmation cannot dismiss an active restore and focuses its replacement after refresh', async ({ page }) => {
  const backup = { name:'fixture-backup', label:'fixture', created:new Date().toISOString(), appVersion:'test', manifestValid:true };
  await mockApi(page, { backups:[backup], delayMutation:300 });
  await page.goto(`${baseURL}/#backups`);
  await page.locator('[data-backup-action="restore"]').click();
  const dialog = page.locator('#backupConfirmDialog');
  const input = page.locator('#backupDialogInput');
  await expect(input).toBeFocused();
  await input.fill('RESTORE fixture-backup');
  await page.locator('#backupDialogConfirm').click();
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#backupDialogConfirm')).toBeDisabled();
  await expect(page.locator('#backupDialogCancel')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeHidden({ timeout:3000 });
  await expect(page.locator('[data-backup-action="restore"]')).toBeFocused();
});

test('backup confirmation keeps friendly failures retryable and delete uses safe fallback focus', async ({ page }) => {
  const backup = { name:'fixture-backup', label:'fixture', created:new Date().toISOString(), appVersion:'test', manifestValid:true };
  await mockApi(page, {
    backups:[backup],
    mutationErrorPath:'/api/backups/fixture-backup/restore',
    mutationError:'SQL failed at C:\\private\\save'
  });
  await page.goto(`${baseURL}/#backups`);
  await page.locator('[data-backup-action="restore"]').click();
  const dialog = page.locator('#backupConfirmDialog');
  const input = page.locator('#backupDialogInput');
  await input.fill('wrong');
  await page.locator('#backupDialogConfirm').click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#backupDialogError')).toContainText('does not match');
  await expect(input).toBeFocused();

  await input.fill('RESTORE fixture-backup');
  await page.locator('#backupDialogConfirm').click();
  await expect(page.locator('#backupDialogError')).toContainText('This backup operation could not be completed.');
  await expect(page.locator('#backupDialogError .technical-details')).toContainText('SQL failed');
  await expect(input).toBeFocused();
  await expect(page.locator('#backupDialogCancel')).toBeEnabled();
  await page.locator('#backupDialogCancel').click();
  await expect(dialog).toBeHidden();

  await page.unroute('**/api/**');
  await mockApi(page, { backups:[backup] });
  await page.reload();
  await page.goto(`${baseURL}/#backups`);
  await page.locator('[data-backup-action="delete"]').click();
  await page.locator('#backupDialogInput').fill('DELETE fixture-backup');
  await page.locator('#backupDialogConfirm').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#createBackupButton')).toBeFocused();
});

test('destructive actions keep the danger tone that routine adds gave up', async ({ page }) => {
  const mutations = await mockApi(page, { characters: [{ characterId: 'fixture', name: 'Gunhead', level: 3, xp: 0 }] });
  await page.goto(baseURL);
  await page.locator('[data-page="characters"]').click();
  await page.locator('.char-quick-edit > summary').first().click();
  await page.locator('[data-action="set-prestige"]').first().click();
  await expect(page.locator('#appDialog')).toBeVisible();
  await expect(page.locator('#appDialogTitle')).toHaveText('Set prestige?');
  await expect(page.locator('#appDialogAccept')).toHaveClass(/danger-btn/);
  // The body must state the actual consequence (prestige rows rewritten, skills kept), not a vague
  // "experimental" hedge of the kind that was removed from routine adds.
  await expect(page.locator('#appDialogMessage')).toContainText('Learned skills are kept');
  await expect(page.locator('#appDialogMessage')).not.toContainText('resets');
  await page.locator('#appDialogCancel').click();
  expect(mutations).toHaveLength(0);
});

test('Weapon Builds bulk action reports positive and zero missing states', async ({ page }) => {
  const weapon = (id, missing) => ({ id, name: id, category: 'Rifle', weaponOwned: true, stats: {}, build: { missing, owned: 0, score: 50, parts: [], suppressed: false, suppressionMessage: '' } });
  const weaponBuilds = { categories: ['Rifle'], weapons: [weapon('A', 2), weapon('B', 1)] };
  await mockApi(page, { weaponBuilds, mutationResponse: { added: ['part1', 'part2', 'part3'], weaponCount: 2 } });
  await page.goto(baseURL);
  await page.locator('[data-page="weapon-builds"]').click();
  await expect(page.locator('#weaponBuildOwnedSummary')).toContainText('3 missing parts across 2 owned weapons');
  await expect(page.locator('#weaponBuildAddOwned')).toBeEnabled();

  await page.locator('#weaponBuildAddOwned').click();
  weaponBuilds.weapons = [weapon('A', 0), weapon('B', 0)];
  await page.locator('#appDialogAccept').click();
  await expect(page.locator('#weaponBuildOwnedSummary')).toContainText('Nothing missing');
  await expect(page.locator('#weaponBuildAddOwned')).toBeDisabled();
});

test('Weapon Builds compares scores within a category and keeps keyboard focus on selection', async ({ page }) => {
  const weapon = (id, category, score) => ({ id, name: id, category, weaponOwned: true, stats: {}, build: { missing: 0, owned: 0, score, parts: [] } });
  await mockApi(page, { weaponBuilds: {
    categories: ['Rifles', 'Pistols'],
    weapons: [weapon('Rifle A', 'Rifles', 50), weapon('Rifle B', 'Rifles', 75), weapon('Pistol A', 'Pistols', 85)]
  } });
  await page.goto(`${baseURL}/#weapon-builds`);
  const ranking = page.locator('#weaponBuildRanking');
  await expect(ranking).toContainText('Select a category');
  await expect(ranking.getByRole('button')).toHaveCount(0);
  await page.locator('#weaponBuildCategory').selectOption('Rifles');
  const rows = ranking.getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Rifle B');
  await rows.first().press('Enter');
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#weaponBuildContent h3')).toContainText('Rifle B');
});

test('Settings applies directory and default key changes together on Save', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  const mutations = await mockApi(page, {
    settings: { saveDir: 'C:/Old/SaveGames', activeSaveDir: 'C:/' + 'LongFolderName'.repeat(10), defaultSaveDir: 'C:/Default/SaveGames', hasCustomKey: true }
  });
  await page.goto(`${baseURL}/#settings`);
  const key = page.getByLabel('Database key', { exact: true });
  await expect(key).toHaveValue('');
  const summary = page.locator('#settingsStatus');
  await expect(summary).toContainText('Active save directory');
  expect(await summary.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Use default key' }).click();
  await expect(page.locator('#settingsDbKeyHint')).toContainText('Save settings');
  await page.getByLabel('Save directory').fill('C:/New/SaveGames');
  expect(mutations).toHaveLength(0);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.locator('#settingsMsg')).toContainText('Saved');
  expect(mutations).toEqual([{ pathname: '/api/settings', method: 'POST', body: { saveDir: 'C:/New/SaveGames', dbKey: null } }]);
});

test('Stats renders exact accessible comparisons, unknown entities, and narrow layouts safely', async ({ page }) => {
  const probe = '<img data-stats-probe src=x onerror="window.__statsProbe=1">';
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page, { stats: {
    player: { kills: 12, deaths: 3, extractions: 9, downed: 1, attacks: 20, xp: 123456 },
    damage: {
      All: { moddedDamage: 750, unmoddedDamage: 250, moddedKills: 6, unmoddedKills: 2 },
      Europa: { damage: 1000, kills: 5 },
      [probe]: { damage: 250, kills: 2 }
    },
    factions: { Europa: { attacks: 10, kills: 5 }, [probe]: { attacks: 4, kills: 2 } },
    characters: { Gunhead: { kills: 8, extractions: 6, deaths: 2 }, [probe]: { kills: 1, extractions: 1, deaths: 0 } },
    maps: [
      { map: 'L_AshenMesa_WP', entry: 10, extract: 7, death: 4 },
      { map: 'Dungeon_Tunnel2_01', entry: 2, extract: 1, death: 1 },
      { map: 'Dungeon_Tunnel2_04', entry: 3, extract: 2, death: 1 }
    ],
    territory: [{ location: 'AshenMesa', factions: { Europa: .6, [probe]: .4 } }]
  } });
  await page.goto(baseURL);
  await page.evaluate(() => document.querySelector('[data-page="stats"]').click());
  // The page leads with the player’s own record, then groups related detail
  // into friendly cards instead of presenting one uninterrupted sheet.
  await expect(page.locator('.stats-dashboard-intro')).toContainText('Read-only field report');
  await expect(page.locator('#statsContent > .stats-section').first()).toHaveClass(/stats-section--summary/);
  await expect(page.locator('#statsContent .stats-story-grid').first().locator('.stats-section__icon')).toHaveCount(2);
  await expect(page.locator('#page-stats .lifetime-hero__value')).toHaveText('12');
  await expect(page.locator('#page-stats .lifetime-ratio__value')).toHaveText('4.00');
  await expect(page.locator('.lifetime-kpis .metric-tile')).toContainText(['3', '1', '9', '20']);
  // Faction combat profile uses a horizontal grouped bar plus paired data
  // table. Unknown/new faction keys remain in both the denominator and the
  // output, so the shares stay honest after a game update.
  // Select figures by the stable data-chart hook (set by chartFigure()),
  // not by walking ancestors from the canvas -- that selector broke the
  // moment the figure grew extra wrapper markup for small multiples.
  const profileFigure = page.locator('[data-chart="stats-chart-faction-profile"]');
  await expect(page.locator('[role="img"][aria-label*="Faction combat profile"]')).toHaveCount(1);
  await expect(profileFigure).toHaveCount(1);
  // Pin the exact rendered row rather than a bare toContainText('1,000'),
  // which would also pass on any other occurrence of those digits.
  const profileRows = profileFigure.locator('.chart-data-table tbody tr');
  await expect(profileRows.nth(0).locator('td')).toHaveText(['Europa', '1,000', '80.0%', '5', '71.4%']);
  await expect(profileRows.nth(1).locator('td')).toHaveText([probe, '250', '20.0%', '2', '28.6%']);

  const modSplitRows = page.locator('[data-chart="stats-chart-modsplit"] .chart-data-table tbody tr');
  await expect(modSplitRows.nth(0).locator('td')).toHaveText(['Damage', '750', '75.0%', '250', '25.0%']);
  await expect(modSplitRows.nth(1).locator('td')).toHaveText(['Kills', '6', '75.0%', '2', '25.0%']);

  // Map activity uses compact ranked rows instead of three tall chart panels.
  // Counts, rates, and grouped source IDs remain present and accessible.
  const mapRows = page.locator('.map-activity-row');
  await expect(mapRows).toHaveCount(2);
  await expect(mapRows.first().locator('.map-activity-place h4')).toHaveText('Ashen Mesa');
  await expect(mapRows.first().locator('.map-activity-metrics dd')).toHaveText(['10', '7', '4']);
  await expect(mapRows.first().locator('.map-activity-rate')).toHaveAttribute('aria-label', 'Extraction rate 70%; death rate 40%');
  await expect(mapRows.nth(1).locator('.map-activity-place h4')).toHaveText('Tunnel B');
  await expect(mapRows.nth(1).locator('.technical-details')).toContainText('Dungeon_Tunnel2_01, Dungeon_Tunnel2_04');

  const charactersFigure = page.locator('[data-chart="stats-chart-characters"]');
  await expect(charactersFigure.locator('canvas')).toHaveCount(3);
  const charRow = charactersFigure.locator('.chart-data-table tbody tr').first();
  await expect(charRow.locator('td')).toHaveText(['Gunhead', '8', '2', '6', '4.00']);

  const territoryFigure = page.locator('[data-chart="stats-chart-territory"]');
  await expect(territoryFigure.locator('.chart-data-table thead')).toContainText(probe);
  await expect(territoryFigure.locator('.chart-data-table tbody tr').first().locator('td')).toHaveText(['Ashen Mesa', '60%', '40%']);
  await expect(page.locator('.unknown-faction-marker')).not.toHaveCount(0);
  await expect(page.locator('#statsContent > .stats-section').nth(1)).toHaveClass(/stats-section--territory/);

  await expect(page.locator('#statsContent')).toContainText(probe);
  await expect(page.locator('[data-stats-probe]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__statsProbe)).toBeUndefined();
  const overflow = await page.locator('#page-stats').evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

// Both controls below pass their value via a data-value attribute, which routes
// through validateInteger() rather than reading an input. That helper was never
// destructured from FW in either module, so each button threw a ReferenceError
// that the dispatcher swallowed into a generic failure banner -- the control
// looked live but silently did nothing. These assert the mutation is issued.
test('vendor trust tier presets issue the mutation they advertise', async ({ page }) => {
  const mutations = await mockApi(page, {
    vendors: { factions: [{ faction: 'Scavengers', scope: 'Scavengers', score: 0 }], traders: [] }
  });
  await page.goto(baseURL);
  await page.locator('[data-page="vendors"]').click();
  const preset = page.locator('[data-action="set-faction"][data-value]').first();
  await expect(preset).toBeVisible();
  await preset.click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].pathname).toContain('/api/vendors');
});

test('per-weapon "set XP" preset button issues the mutation it advertises', async ({ page }) => {
  const mutations = await mockApi(page, {
    weaponXp: [{ weapon: 'Scope.Weapon.RFL12', xp: 100 }],
    weaponReference: { 'Scope.Weapon.RFL12': 1000 }
  });
  await page.goto(baseURL);
  await page.locator('[data-page="weapon-xp"]').click();
  await page.locator('.weapon-xp-editor > summary').click();
  const preset = page.locator('[data-action="set-weapon-xp"][data-value]').first();
  await expect(preset).toBeVisible();
  await preset.click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].body).toMatchObject({ xp: 100000 });
});

test('batch weapon XP updates only the searched selection', async ({ page }) => {
  const mutations = await mockApi(page, {
    weaponXp: [
      { weapon: 'Scope.Weapon.RFL12', xp: 100 },
      { weapon: 'Scope.Weapon.PST02', xp: 186 }
    ],
    weaponReference: {
      'Scope.Weapon.RFL12': 1000,
      'Scope.Weapon.PST02': 186
    },
    mutationResponse: { updated: 1, failed: 0 }
  });
  await page.goto(`${baseURL}/#weapon-xp`);
  await page.locator('#weaponXpSearch').fill('M4A1');
  await expect(page.locator('.weapon-card')).toHaveCount(1);
  await page.locator('#setWeaponReferenceButton').click();
  await expect(page.locator('#appDialog')).toBeVisible();
  await page.locator('#appDialogAccept').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({
    pathname: '/api/weapon-xp/batch',
    method: 'POST',
    body: { items: [{ scope: 'Scope.Weapon.RFL12', xp: 100000 }] }
  });
});

test('weapon XP cards show level, next-level XP and handling; Set level writes the level XP', async ({ page }) => {
  const mutations = await mockApi(page, { weaponXp: [
    { weapon: 'Scope.Weapon.RFL12', xp: 600 },
    { weapon: 'Scope.Weapon.GRL01', xp: 100000 },
    { weapon: 'Scope.Weapon.PST02', xp: 505000 }
  ] });
  await page.goto(`${baseURL}/#weapon-xp`);
  const m4 = page.locator('.weapon-card', { hasText: 'M4A1' });
  await expect(m4.locator('.weapon-progress-badge')).toHaveText('Level 2');
  await expect(m4).toContainText('500 XP to Level 3');
  await expect(m4.getByRole('progressbar', { name: 'Progress to Level 3' })).toHaveAttribute('aria-valuenow', '9');
  await expect(m4).toContainText('0.9978');
  await expect(m4.locator('.weapon-handling')).toBeHidden();
  await expect(m4).not.toHaveClass(/done/);
  const flat = page.locator('.weapon-card[data-weapon-scope="Scope.Weapon.GRL01"]');
  await expect(flat).toContainText('No handling bonus');
  await expect(flat).toHaveClass(/done/);
  await expect(flat.locator('.weapon-progress-badge')).toHaveText('Level 50');
  const aboveMax = page.locator('.weapon-card[data-weapon-scope="Scope.Weapon.PST02"]');
  await aboveMax.locator('.weapon-xp-editor > summary').click();
  await expect(aboveMax.getByRole('button', { name: 'Raise to Level 50' })).toBeDisabled();
  const category = page.locator('#weaponFilter');
  await category.selectOption('Rifles');
  await m4.locator('.weapon-xp-editor > summary').click();
  await m4.locator('.weapon-level-set select').selectOption('10');
  await m4.locator('[data-action="set-weapon-level"]').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/weapon-xp/Scope.Weapon.RFL12', method: 'PUT', body: { xp: 5790 } });
  await expect(m4).toBeVisible();
  await expect(m4.locator('.weapon-xp-editor')).toHaveAttribute('open', '');
  await expect(m4.locator('.weapon-xp-editor > summary')).toBeFocused();
  await expect(category).toHaveValue('Rifles');
  await expect(aboveMax).toHaveCount(0);
  await category.selectOption('Pistols');
  await expect(page.locator('#setWeaponReferenceButton')).toBeDisabled();
});

test('Raise to Level 50 skips weapons already at or above 100,000 XP', async ({ page }) => {
  const mutations = await mockApi(page, { weaponXp: [
    { weapon: 'Scope.Weapon.RFL12', xp: 600 },
    { weapon: 'Scope.Weapon.PST02', xp: 505000 },
    { weapon: 'Scope.Weapon.PST01', xp: 100000 }
  ], mutationResponse: { updated: 1, failed: 0 } });
  await page.goto(`${baseURL}/#weapon-xp`);
  await page.locator('#setWeaponReferenceButton').click();
  await page.locator('#appDialogAccept').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].body).toEqual({ items: [{ scope: 'Scope.Weapon.RFL12', xp: 100000 }] });
});

test('crafting cards use plain quantity labels, recompute on Qty, and both add actions post exact counts', async ({ page }) => {
  // Food Tin: 1 Smuggled Organs (Plans08) -> 8 Food Tin per craft. Trauma Kit has 5 parts.
  const inventory = [
    { name: 'FoodTin', quantity: 3 },
    { name: 'Plans08', quantity: 1 },
    { name: 'RareLoot_88_MiscMedication', quantity: 4 },
    { name: 'RareLoot_89_Bandages', quantity: 4 }
  ];
  const mutations = await mockApi(page, { inventory });
  await page.goto(`${baseURL}/#crafting`);
  const foodTin = page.locator('.recipe-card', { has: page.locator('h3', { hasText: 'Food Tin' }) }).first();
  await expect(foodTin).toBeVisible();
  // Product meta row: owned count, output per craft, time, station.
  await expect(foodTin.locator('.recipe-meta')).toContainText('You own3');
  await expect(foodTin.locator('.recipe-meta')).toContainText('8 per craft');
  await expect(foodTin.locator('.recipe-meta')).toContainText('Workshop');
  await expect(foodTin.locator('.recipe-time [title]')).toHaveAttribute('title', 'No craft time in game data');
  await expect(foodTin.locator('.recipe-time dd')).toHaveText('—');
  const cables = page.locator('.recipe-card', { has: page.getByRole('heading', { name: /^Military Cables/ }) });
  await expect(cables.locator('.recipe-time dd')).toHaveText('30 s · 10 s with Booster');
  // Title and info button share one line.
  const [titleBox, infoBox] = await Promise.all([foodTin.locator('.card-ui__title').boundingBox(), foodTin.locator('.card-ui__title .technical-details').boundingBox()]);
  expect(infoBox.y).toBeGreaterThanOrEqual(titleBox.y - 1);
  expect(infoBox.y + infoBox.height).toBeLessThanOrEqual(titleBox.y + titleBox.height + 1);
  // Qty is product units; 8 per craft => 1 craft for 1..8, 2 crafts for 9.
  await expect(foodTin.locator('label', { hasText: 'Units wanted' })).toBeVisible();
  await expect(foodTin.locator('.recipe-crafts-note')).toHaveText('1 wanted = 1 craft (makes 8)');
  await expect(foodTin.locator('.recipe-comp-status')).toHaveText('needs 1 · have 1 ✓');
  await expect(foodTin.locator('[data-action="craft-add-missing"]')).toBeDisabled();
  await expect(foodTin.locator('[data-action="craft-add-missing"]')).toHaveAttribute('title', 'Nothing missing for 1 craft');
  await foodTin.locator('.recipe-qty-input').fill('9');
  await expect(foodTin.locator('.recipe-crafts-note')).toHaveText('9 wanted = 2 crafts (makes 16)');
  await expect(foodTin.locator('.recipe-comp-status')).toHaveText('needs 2 · have 1 · missing 1');
  await expect(foodTin.locator('[data-action="craft-add-missing"]')).toBeEnabled();
  await expect(foodTin.locator('[data-action="craft-add-missing"]')).toHaveAttribute('title', /1 item across 1 component type/);

  await foodTin.locator('[data-action="craft-add-missing"]').click();
  await expect(page.locator('dialog[open]')).toContainText('1 component type(s) (1 item in total)');
  await expect(page.locator('dialog[open]')).toContainText('shortfall for 2 crafts');
  await page.locator('dialog[open] button', { hasText: 'Add components' }).click();
  await expect.poll(() => mutations.filter(m => m.pathname === '/api/inventory/add').length).toBe(1);
  expect(mutations.find(m => m.pathname === '/api/inventory/add').body).toMatchObject({ itemId: 'Plans08', quantity: 1 });

  const foodTin2 = page.locator('.recipe-card', { has: page.locator('h3', { hasText: 'Food Tin' }) }).first();
  await foodTin2.locator('[data-action="craft-add-all"]').click();
  await expect(page.locator('dialog[open]')).toContainText('full set for 2 crafts');
  await expect(page.locator('dialog[open]')).toContainText('2× Smuggled Organs');
  await page.locator('dialog[open] button', { hasText: 'Add components' }).click();
  await expect.poll(() => mutations.filter(m => m.pathname === '/api/inventory/add').length).toBe(2);
  expect(mutations.filter(m => m.pathname === '/api/inventory/add')[1].body).toMatchObject({ itemId: 'Plans08', quantity: 2 });

  // Long component lists collapse, shortfalls first.
  const kit = page.locator('.recipe-card', { has: page.locator('h3', { hasText: 'Heavy-Duty Trauma Kit' }) }).first();
  await expect(kit.locator('.recipe-more')).toHaveCount(1);
  await expect(kit.locator('.recipe-components > .recipe-comp-row')).toHaveCount(4);
  await expect(kit.locator('.recipe-components > .recipe-comp-row').first()).toContainText('missing 1');
  await kit.locator('.recipe-more > summary').click();
  await expect(kit.locator('.recipe-comp-row')).toHaveCount(5);

  // Sort: ready first puts Food Tin (ready for 1 craft) ahead of Trauma Kit.
  await page.locator('#craftingSort').selectOption('ready');
  const titles = await page.locator('.recipe-card h3').allInnerTexts();
  expect(titles.findIndex(t => t.startsWith('Food Tin'))).toBeLessThan(titles.findIndex(t => t.startsWith('Heavy-Duty Trauma Kit')));
});


test('crafting toolbar keeps all four controls on one row at 1440px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page);
  await page.goto(`${baseURL}/#crafting`);
  const toolbar = page.locator('.recipe-filter-bar');
  await expect(toolbar).toBeVisible();
  const bottoms = await toolbar.locator('input, select, button').evaluateAll(controls =>
    controls.map(control => control.getBoundingClientRect().bottom)
  );
  expect(bottoms).toHaveLength(4);
  expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThan(2);
});
