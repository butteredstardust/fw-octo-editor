const { test, expect } = require('@playwright/test');
const express = require('express');
const path = require('node:path');

// Items page (merged Inventory + Add items): fixture-only, never touches a live save.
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

const INVENTORY = [
  { name: 'Item.Ammo.FixtureRound', quantity: 40, sourceMap: 'Items', validLayout: true },
  { name: 'FixtureBandage', quantity: 5, sourceMap: 'Items', validLayout: true },
  { name: 'FixtureRifle', quantity: 1, sourceMap: 'Base Weapons', validLayout: true },
  { name: 'FixtureEmpty', quantity: 0, sourceMap: 'Items', validLayout: true },
  { name: 'FixtureOddRow', quantity: 2, sourceMap: 'Items', validLayout: false }
];
const CATALOG = [
  { id: 'Item.Ammo.FixtureRound', wiki: 'Fixture Round', inventoryMap: 'Items', taxonomyGroup: 'Ammo', taxonomyTags: ['Ammo'], have: 40 },
  { id: 'FixtureBandage', wiki: 'Fixture Bandage', inventoryMap: 'Items', taxonomyGroup: 'Consumables', taxonomyTags: ['Consumables', 'Medical'], have: 5 },
  { id: 'FixtureRifle', wiki: 'Fixture Rifle', inventoryMap: 'Weapons', taxonomyTags: ['Weapons', 'Rifle'], have: 1 },
  { id: 'FixtureEmpty', wiki: 'Fixture Empty', inventoryMap: 'Items', taxonomyGroup: 'Loot', taxonomyTags: ['Relic'], have: 0 },
  { id: 'FixtureOddRow', wiki: 'Fixture Odd Row', inventoryMap: 'Items', taxonomyGroup: 'Loot', taxonomyTags: ['Relic'], have: 2 },
  { id: 'FixtureRelic', wiki: 'Fixture Relic', inventoryMap: 'Items', taxonomyGroup: 'Loot', taxonomyTags: ['Relic'], have: 0 },
  { id: 'FixtureSpareRifle', wiki: 'Fixture Spare Rifle', inventoryMap: 'Weapons', taxonomyTags: ['Weapons', 'Rifle'], have: 0 }
];
const MANY = Array.from({ length: 130 }, (_, index) => ({ id: `FixtureBulk${String(index).padStart(3, '0')}`, wiki: `Bulk Material ${String(index).padStart(3, '0')}`, inventoryMap: 'Items', taxonomyGroup: 'Loot', taxonomyTags: ['Relic'], have: 0 }));

async function mockApi(page, { inventory = INVENTORY, catalog = CATALOG, catalogFails = false } = {}) {
  const mutations = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== 'GET') mutations.push({ pathname, method, body: request.postDataJSON() });
    let body;
    if (pathname === '/api/session') body = { csrfToken: 'fixture-token' };
    else if (pathname === '/api/status') body = { gameRunning: [], compatibility: { compatible: true }, writeReady: true, mutation: {}, activeSaveDir: 'fixture', blockingReasons: [] };
    else if (pathname === '/api/dashboard') body = { character: { tag: 'Pawn.Player.Gunhead', shortName: 'Gunhead', level: 1, xp: 0 }, loadout: {}, quests: [], inventory: [], currencies: { WaterBarrels: 10, TestCurrency: 20 } };
    else if (pathname === '/api/vault') body = { items: [], currency: { amount: 0 } };
    else if (pathname === '/api/vendors') body = { factions: [], traders: [] };
    else if (pathname === '/api/inventory') body = inventory;
    else if (pathname === '/api/inventory/catalog') {
      if (catalogFails) { await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'fixture catalog failure' }) }); return; }
      body = catalog;
    }
    else if (method === 'GET') body = [];
    else body = { success: true, added: true, quantity: request.postDataJSON()?.quantity, afterIntegrity: { passed: true }, afterFk: { passed: true }, operationId: 'fixture-op', backupId: 'fixture-backup' };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return mutations;
}

const card = (page, id) => page.locator(`[id="item-${encodeURIComponent(id)}"]`);
async function openAll(page) {
  await page.locator('#itemsOwnership').selectOption('all');
  await page.locator('#items-expand-all').click();
}

test('nav has one Items entry and the old Inventory / Add items entries are gone', async ({ page }) => {
  await mockApi(page);
  await page.goto(baseURL);
  await expect(page.locator('.nav button[data-page="items"]')).toHaveText('Items');
  await expect(page.locator('.nav button[data-page="inventory"], .nav button[data-page="add-items"]')).toHaveCount(0);
  await page.locator('[data-page="items"]').click();
  await expect(page).toHaveURL(/#items$/);
  await expect(page.locator('#page-items')).toBeVisible();
  await expect(page.locator('#itemsOwnership')).toHaveValue('owned');
});

test('#inventory and #add-items open #items with Ownership preset to Owned / Not owned, including Back and Forward', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#inventory`);
  await expect(page.locator('#page-items')).toHaveClass(/active/);
  await expect(page.locator('#itemsOwnership')).toHaveValue('owned');
  await expect(page.locator('#itemsList .item-card.unowned')).toHaveCount(0);

  await page.goto(`${baseURL}/#add-items`);
  await expect(page.locator('#page-items')).toHaveClass(/active/);
  await expect(page.locator('#itemsOwnership')).toHaveValue('missing');
  await expect(page.locator('#itemsList .item-card.owned')).toHaveCount(0);
  await expect(page.locator('#itemsList .item-card.unowned').first()).toBeVisible();

  await page.goBack();
  await expect(page.locator('#itemsOwnership')).toHaveValue('owned');
  await page.goForward();
  await expect(page.locator('#itemsOwnership')).toHaveValue('missing');
});

test('ownership filter switches between Owned, Not owned, Empty and All', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#items`);
  const ownership = page.locator('#itemsOwnership');
  await ownership.selectOption('all');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(CATALOG.length);
  await ownership.selectOption('owned');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(4);
  await ownership.selectOption('empty');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(1);
  await expect(card(page, 'FixtureEmpty')).toBeVisible();
  await ownership.selectOption('missing');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(2);
  await page.locator('#itemsOwnership').selectOption('all');
  await page.locator('#itemsQty').selectOption('gte10');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(1);
  await page.locator('#clearItemsFiltersButton').click();
  await expect(ownership).toHaveValue('all');
  await expect(page.locator('#itemsQty')).toHaveValue('any');
});

test('summary strip shows owned types, units, catalog coverage and items needing review', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#items`);
  const tiles = page.locator('#itemsSummary .metric-tile');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.nth(0)).toContainText('4');
  await expect(tiles.nth(1)).toContainText('48');
  await expect(tiles.nth(2)).toContainText(`4 / ${CATALOG.length}`);
  await expect(tiles.nth(3)).toContainText('1');
  await page.locator('#itemsInvalidOnly').check();
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(1);
  await expect(card(page, 'FixtureOddRow').locator('.item-invalid-flag')).toHaveText('Needs review');
});

test('owned stackable card: Set, +10 and +100 post the right body and never offer Max', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(`${baseURL}/#inventory`);
  await page.locator('#items-expand-all').click();
  const ammo = card(page, 'Item.Ammo.FixtureRound');
  await expect(ammo.locator('.item-qty')).toHaveText('40');
  await expect(ammo.locator('label.item-qty-field')).toContainText('Quantity');
  await expect(ammo.locator('[data-action="bump-item"]')).toHaveText(['+10', '+100']);
  await expect(page.locator('#itemsList')).not.toContainText('Max');
  await expect(page.locator('#itemsList')).not.toContainText('9999');

  await ammo.locator('input.value-editor').fill('55');
  await ammo.locator('[data-action="update-item"]').click();
  await expect(card(page, 'Item.Ammo.FixtureRound').locator('.item-qty')).toHaveText('55');
  expect(mutations[0]).toMatchObject({ pathname: '/api/inventory/update', method: 'POST', body: { itemId: 'Item.Ammo.FixtureRound', quantity: 55, sourceMap: 'Items' } });

  await card(page, 'Item.Ammo.FixtureRound').locator('[data-action="bump-item"][data-amount="10"]').click();
  await expect(card(page, 'Item.Ammo.FixtureRound').locator('.item-qty')).toHaveText('65');
  expect(mutations[1].body).toEqual({ itemId: 'Item.Ammo.FixtureRound', quantity: 65, sourceMap: 'Items' });
  await card(page, 'Item.Ammo.FixtureRound').locator('[data-action="bump-item"][data-amount="100"]').click();
  await expect(card(page, 'Item.Ammo.FixtureRound').locator('.item-qty')).toHaveText('165');
  expect(mutations[2].body).toEqual({ itemId: 'Item.Ammo.FixtureRound', quantity: 165, sourceMap: 'Items' });
  await expect(card(page, 'Item.Ammo.FixtureRound').locator('.operation-inline')).toHaveClass(/success/);
});

test('unique items (weapons) have no quick-add buttons', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#inventory`);
  await page.locator('#items-expand-all').click();
  const rifle = card(page, 'FixtureRifle');
  await expect(rifle).toBeVisible();
  await expect(rifle.locator('[data-action="bump-item"]')).toHaveCount(0);
  await expect(rifle.locator('[data-action="update-item"]')).toHaveCount(1);
});

test('Remove asks for confirmation and then sets the quantity to 0; cancel writes nothing', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(`${baseURL}/#inventory`);
  await page.locator('#items-expand-all').click();
  await card(page, 'FixtureBandage').locator('[data-action="remove-item"]').click();
  const dialog = page.locator('#appDialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('quantity of 0');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(mutations).toEqual([]);

  await card(page, 'FixtureBandage').locator('[data-action="remove-item"]').click();
  await page.locator('#appDialogAccept').click();
  await expect(card(page, 'FixtureBandage').locator('.item-qty')).toHaveText('0');
  expect(mutations).toHaveLength(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/inventory/update', body: { itemId: 'FixtureBandage', quantity: 0, sourceMap: 'Items' } });
  await expect(card(page, 'FixtureBandage').locator('[data-action="remove-item"]')).toHaveCount(0);
});

test('typing 0 into Quantity and pressing Set goes through the same Remove confirmation', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(`${baseURL}/#inventory`);
  await page.locator('#items-expand-all').click();
  await card(page, 'FixtureBandage').locator('input.value-editor').fill('0');
  await card(page, 'FixtureBandage').locator('[data-action="update-item"]').click();
  await expect(page.locator('#appDialog')).toBeVisible();
  expect(mutations).toEqual([]);
  await page.locator('#appDialogAccept').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].body.quantity).toBe(0);
});

test('unowned card: Quantity + Add posts to /inventory/add and becomes an owned card', async ({ page }) => {
  const mutations = await mockApi(page);
  await page.goto(`${baseURL}/#add-items`);
  await page.locator('#items-expand-all').click();
  const relic = card(page, 'FixtureRelic');
  await expect(relic.locator('.item-qty')).toHaveText('Not owned');
  await expect(relic.locator('[data-action="bump-item"], [data-action="remove-item"], [data-action="update-item"]')).toHaveCount(0);
  await relic.locator('input.value-editor').fill('3');
  await relic.locator('[data-action="add-item"]').click();
  expect(mutations).toHaveLength(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/inventory/add', method: 'POST', body: { itemId: 'FixtureRelic', quantity: 3, sourceMap: 'Items' } });
  const added = card(page, 'FixtureRelic');
  await expect(added).toHaveClass(/owned/);
  await expect(added.locator('.item-qty')).toHaveText('3');
  await expect(added.locator('.operation-inline')).toContainText('Added 3');
  await expect(added.locator('[data-action="bump-item"]')).toHaveCount(2);

  const rifle = card(page, 'FixtureSpareRifle');
  await rifle.locator('[data-action="add-item"]').click();
  expect(mutations[1].body).toEqual({ itemId: 'FixtureSpareRifle', quantity: 1, sourceMap: 'Base Weapons' });
});

test('cards render lazily: nothing until a section is expanded, then in pages of 60', async ({ page }) => {
  await mockApi(page, { inventory: [], catalog: [...CATALOG, ...MANY] });
  await page.goto(`${baseURL}/#add-items`);
  const headers = page.locator('#itemsList .items-cat-head');
  await expect(headers).toHaveCount(4);
  // Only the first category opens by default.
  await expect.poll(() => headers.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-expanded')))).toEqual(['true', 'false', 'false', 'false']);
  const weapons = page.locator(`#${await headers.nth(0).getAttribute('aria-controls')}`);
  const loot = page.locator(`#${await headers.nth(3).getAttribute('aria-controls')}`);
  await expect(loot.locator('.item-card')).toHaveCount(0);
  await expect(page.locator('#itemsList .item-card').first()).toBeVisible();

  await headers.nth(3).click();
  await expect(loot.locator('.item-card')).toHaveCount(60);
  await expect(loot.locator('[data-action="show-more-items"]')).toBeVisible();
  await loot.locator('[data-action="show-more-items"]').click();
  await expect(loot.locator('.item-card')).toHaveCount(120);
  await expect(page.locator(`#${await headers.nth(3).getAttribute('aria-controls')} [data-action="show-more-items"]`)).toBeVisible();
  await loot.locator('[data-action="show-more-items"]').click();
  await expect(loot.locator('.item-card')).toHaveCount(133);
  await expect(loot.locator('[data-action="show-more-items"]')).toHaveCount(0);

  await page.locator('#items-collapse-all').click();
  await expect(page.locator('#itemsList .item-card')).toHaveCount(0);
  await expect(weapons).toHaveAttribute('hidden', '');
  await page.locator('#items-expand-all').click();
  await expect(page.locator('#itemsList .item-card').first()).toBeVisible();
});

test('search expands every matching section and section toggles keep focus', async ({ page }) => {
  await mockApi(page);
  await page.goto(`${baseURL}/#items`);
  await page.locator('#itemsOwnership').selectOption('all');
  await page.locator('#itemsSearch').fill('fixture');
  const headers = page.locator('#itemsList .items-cat-head');
  await expect.poll(async () => (await headers.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-expanded')))).every(value => value === 'true')).toBe(true);
  const first = headers.first();
  const id = await first.getAttribute('id');
  await first.focus();
  await first.press('Space');
  await expect(page.locator(`#${id}`)).toBeFocused();
  await expect(page.locator(`#${id}`)).toHaveAttribute('aria-expanded', 'false');
  await page.locator(`#${id}`).press('Enter');
  await expect(page.locator(`#${id}`)).toHaveAttribute('aria-expanded', 'true');
  const expandAll = page.locator('#items-expand-all');
  await expandAll.focus();
  await expandAll.click();
  await expect(page.locator('#items-expand-all')).toBeFocused();
});

test('an item-catalog API failure still shows owned items plus a visible alert', async ({ page }) => {
  await mockApi(page, { catalogFails: true });
  await page.goto(`${baseURL}/#items`);
  await expect(page.locator('#itemsList .catalog-warning[role="alert"]')).toContainText('Item catalog unavailable');
  await expect(page.locator('#toastRegion .toast.error').first()).toBeVisible();
  await page.locator('#items-expand-all').click();
  await expect(card(page, 'FixtureBandage')).toBeVisible();
  await expect(page.locator('#itemsSummary .metric-tile').nth(2)).toContainText('unavailable');
});

test('a catalog.json failure shows the persistent catalog warning on the Items page', async ({ page }) => {
  await mockApi(page);
  await page.route('**/catalog.json', route => route.fulfill({ status: 500, contentType: 'text/plain', body: 'internal error' }));
  await page.goto(`${baseURL}/#items`);
  await expect(page.locator('#itemsList .catalog-warning').first()).toContainText('Item catalog failed to load');
  await expect(page.locator('#toastRegion .toast.error').first()).toContainText('item catalog');
});

test('Items cards and disclosures stay contained at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await mockApi(page);
  await page.goto(`${baseURL}/#items`);
  await openAll(page);
  for (const selector of ['.disclosure-toggle', '.disclosure-panel', '.item-card', '.item-controls']) {
    const nodes = page.locator(`#itemsList ${selector}`);
    for (let i = 0; i < await nodes.count(); i++) {
      expect(await nodes.nth(i).evaluate(node => node.scrollWidth - node.clientWidth), selector).toBeLessThanOrEqual(1);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});
