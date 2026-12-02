const { test, expect } = require('@playwright/test');
const express = require('express');
const path = require('node:path');

let server;
let baseURL;

test.beforeAll(async () => {
  const app = express();
  app.use(express.static(path.join(__dirname, '..', '..', 'public')));
  server = await new Promise(resolve => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  baseURL = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

const IFFS = [
  { tag: 'IFF_Eurasia_01', quantity: 5 }, { tag: 'IFF_Eurasia_02', quantity: 0 }, { tag: 'IFF_Eurasia_03', quantity: 0 },
  { tag: 'IFF_Europa_01', quantity: 5 }, { tag: 'IFF_Europa_02', quantity: 5 }, { tag: 'IFF_Europa_03', quantity: 2 },
  { tag: 'IFF_Euruskan_01', quantity: 0 }, { tag: 'IFF_Euruskan_02', quantity: 0 }, { tag: 'IFF_Euruskan_03', quantity: 0 }
];
// GRL01 (Grenade Launcher) needs 1x GRL01_Broken + 2x Europa LVL3: ready.
// GRL02 (XM25) needs 3x Eurasia LVL3 and owns one destroyed XM25: IFF short by 3.
const DESTROYED = { GRL01_Broken: 1, GRL02_Broken: 1, RFL23_Broken: 1 };
const NOW = Date.now();
const repairFixture = {
  empty: { state: 'empty', repair: null },
  repairing: { state: 'repairing', repair: { name: 'Recipe.RepairWeapon', completionIso: new Date(NOW + 3600e3).toISOString(), remainingMs: 3600e3, state: 'repairing', active: true, ready: false, weapon: null, weaponKnown: false } },
  finished: { state: 'finished', repair: { name: 'Recipe.RepairWeapon', completionIso: new Date(NOW - 86400e3 * 90).toISOString(), remainingMs: -86400e3 * 90, state: 'finished', active: false, ready: true, weapon: null, weaponKnown: false } }
};

async function mockApi(page, { repairState = 'empty', benchUnlocked = true, destroyed = DESTROYED, hub = [], questProgress = {} } = {}) {
  const mutations = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() !== 'GET') mutations.push({ pathname, method: request.method() });
    let body = { success: true, afterIntegrity: { passed: true }, afterFk: { passed: true }, operationId: 'f', backupId: 'f' };
    if (pathname === '/api/session') body = { csrfToken: 't' };
    else if (pathname === '/api/status') body = { gameRunning: [], compatibility: { compatible: true }, writeReady: true, mutation: {}, activeSaveDir: 'fixture', blockingReasons: [] };
    else if (pathname === '/api/hub-upgrades') body = hub;
    else if (pathname === '/api/hub-upgrades/quest-progress') body = questProgress;
    else if (pathname === '/api/inventory') body = [];
    else if (pathname === '/api/repair') body = { ...repairFixture[repairState], benchUnlocked, iffs: IFFS, destroyed };
    else if (pathname === '/api/dashboard') body = { character: { tag: 'Pawn.Player.Gunhead', shortName: 'Gunhead', level: 1, xp: 0 }, loadout: {}, quests: [], inventory: [], currencies: { WaterBarrels: 1, TestCurrency: 1 } };
    else if (pathname === '/api/weapon-levels') body = require('../../services/weaponLevels').getWeaponLevels();
    else if (['/api/characters', '/api/weapon-xp', '/api/backups'].includes(pathname)) body = [];
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return mutations;
}

for (const [state, label] of [['empty', 'Bench available'], ['repairing', 'Repair in progress'], ['finished', 'Repair finished']]) {
  test(`repair: ${state} bench presents one clear next step`, async ({ page }) => {
    await mockApi(page, { repairState: state });
    await page.goto(`${baseURL}/#repair`);
    const job = page.getByRole('region', { name: 'Bench status' });
    await expect(job.getByRole('heading', { name: label })).toBeVisible();
    await expect(job).toHaveAttribute('data-bench-state', state);
    const skip = page.getByRole('button', { name: 'Skip timer' });
    await expect(page.locator('.repair-card').first()).toHaveAttribute('data-repair-status', state === 'empty' ? 'ready' : 'ready-waiting');
    if (state === 'empty') {
      await expect(job).toContainText('Start your next repair in-game');
    } else {
      await expect(job.getByText('Not recorded in the save')).toBeHidden();
      await job.locator('summary').click();
      await expect(job.getByText('Not recorded in the save')).toBeVisible();
    }
    if (state === 'repairing') {
      await expect(skip).toBeEnabled();
      await expect(page.locator('#repairCountdown')).toBeVisible();
    } else {
      await expect(skip).toHaveCount(0);
    }
    if (state === 'finished') await expect(job).toContainText('Collect the repaired weapon in-game');
  });
}

test('repair: damaged weapons lead, with searchable recipes and secondary IFF stock', async ({ page }) => {
  const mutations = await mockApi(page, { repairState: 'repairing' });
  await page.goto(`${baseURL}/#repair`);
  const filter = page.getByLabel('Show recipes');
  const search = page.getByRole('searchbox', { name: 'Search recipes' });
  const cards = page.locator('.repair-card');
  await expect(filter).toHaveValue('owned');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toHaveAttribute('data-repair-status', 'ready-waiting');
  const xm25 = cards.filter({ hasText: 'XM25' });
  await expect(xm25.locator('.repair-availability')).toHaveText('Need IFF');
  await expect(xm25.locator('.repair-requirements dd.short')).toHaveText('0 / 3');
  const m16 = cards.filter({ has: page.getByRole('heading', { name: 'M16', exact: true }) });
  await expect(m16.locator('.repair-card-time')).toHaveText('Repair time 30 min · 10 min with Booster');

  const chips = page.locator('.repair-iff-stock');
  await expect(chips.locator('dl')).toBeHidden();
  await chips.locator('summary').press('Enter');
  await expect(chips.locator('.iff-card.zero dd').first()).toHaveText('0');
  await search.fill('XM25');
  await expect(cards).toHaveCount(1);
  await expect(xm25).toBeVisible();
  await expect(search).toBeFocused();
  await search.fill('');
  await filter.selectOption('ready');
  await expect(cards).toHaveCount(2);
  await filter.selectOption('missing');
  await expect(cards.first()).toHaveAttribute('data-repair-status', 'missing');
  await filter.selectOption('all');
  await expect(cards).toHaveCount(41);
  await expect(chips).toHaveAttribute('open', '');

  await page.getByRole('button', { name: 'Skip timer' }).click();
  await page.locator('#appDialogAccept').click();
  await expect.poll(() => mutations.filter(m => m.pathname === '/api/repair/collect').length).toBe(1);
});

test('repair: unbuilt bench links to Innards and an empty collection can browse all recipes', async ({ page }) => {
  await mockApi(page, { benchUnlocked: false, destroyed: {} });
  await page.goto(`${baseURL}/#repair`);
  await expect(page.getByRole('heading', { name: 'Bench not built' })).toBeVisible();
  await expect(page.getByText('No damaged weapons on hand')).toBeVisible();
  await page.getByLabel('Show recipes').selectOption('all');
  await expect(page.locator('.repair-card')).toHaveCount(41);
  await page.getByRole('button', { name: 'Open Innards' }).click();
  await expect(page).toHaveURL(/#hub-upgrades$/);
});

test('hub: flat sections with counts, grouped rows with N / M built, explicit grant vs materials paths', async ({ page }) => {
  await mockApi(page, { hub: [{ upgradeTag: 'Hub.Upgrade.Category.Crafting.Ammo', permanent: 0 }] });
  await page.goto(`${baseURL}/#hub-upgrades`);
  const sectionHeading = page.locator('h3.hub-category-heading').first();
  await expect(sectionHeading).toContainText('Terminals');
  await expect(sectionHeading.locator('.hub-cat-count')).toContainText(/\d+ \/ \d+ built/);
  const groupHeading = page.locator('h4.hub-group-heading').first();
  await expect(groupHeading.locator('.hub-group-progress')).toContainText(/\d+ \/ \d+ built/);
  // Groups are plain titled rows now: no nested disclosure buttons inside them.
  await expect(page.locator('.hub-group-heading button')).toHaveCount(0);
  await expect(page.locator('.hub-group-title.collapsible')).toHaveCount(0);
  // Section collapse is the only disclosure, with a >=44px target.
  const box = await sectionHeading.locator('button').boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await sectionHeading.locator('button').click();
  await expect(sectionHeading.locator('button')).toHaveAttribute('aria-expanded', 'false');
  await sectionHeading.locator('button').click();

  const available = page.locator('.hub-card.available').first();
  await expect(available.locator('[data-action="toggle-upgrade"]')).toContainText('Grant (free)');
  await expect(available.locator('[data-action="add-upgrade-materials"]')).toContainText('Add materials to build in-game');
  await expect(available).toContainText('No water, credits or materials are spent');
  const unlocked = page.locator('.hub-card.unlocked').first();
  await expect(unlocked.locator('[data-action="add-upgrade-materials"]')).toHaveCount(0);
  await expect(unlocked.locator('[data-action="toggle-upgrade"]')).toContainText('Remove');
  await expect(page.locator('.hub-card.locked .hub-prereq.unmet').first()).toContainText('Requires');
  await expect(page.locator('.hub-card .hub-meta-row').first()).toBeVisible();
  const booster = page.locator('[data-upgrade-tag$="Crafting.Booster"]');
  await expect(booster.locator('.hub-prereq.unmet')).toHaveCount(2);
  await expect(booster.getByRole('button', { name: 'Grant (free)' })).toBeDisabled();
  const tower = page.locator('[data-upgrade-tag$="TransRoom.00"]');
  await expect(tower.locator('.hub-quest-gate')).toHaveText('Quest-gated: Quest.SideQuest.TransTower.01');
  await expect(tower.getByRole('button', { name: 'Grant (free)' })).toBeEnabled();
});

test('Cradle shows quest progress alongside construction in prerequisite order', async ({ page }) => {
  const hub = [];
  const mutations = await mockApi(page, { hub, questProgress: {
    'Quest.SideQuest.BuildBossRoom.01.BuildBaseRoom': 3,
    'Quest.SideQuest.BuildBossRoom.02.UpgradeRoom01': 1
  } });
  await page.goto(`${baseURL}/#hub-upgrades`);
  const cradle = page.getByRole('region', { name: 'Cognition Cradle', exact: true });
  await expect(cradle.locator('.hub-card h5')).toHaveText([
    'The Cognition Cradle', 'Cradle Frame / Power Supply', 'Cradle Containment Chamber'
  ]);
  await expect(cradle.locator('.hub-quest-progress')).toContainText('Pt. 1 Complete');
  await expect(cradle.locator('.hub-quest-progress')).toContainText('Pt. 2 In progress');
  await expect(cradle.locator('.hub-group-progress')).toHaveText('0 / 3 built');
  const [base, frame, chamber] = await cradle.locator('.hub-card').all();
  await expect(base.locator('.hub-pill')).toHaveText('No build recorded');
  await expect(frame.getByRole('button', { name: 'Grant (free)' })).toBeDisabled();
  await expect(chamber.getByRole('button', { name: 'Grant (free)' })).toBeDisabled();

  hub.push({ upgradeTag: 'Hub.Upgrade.Category.BossRoom.00', permanent: 0 });
  await page.reload();
  await expect(cradle.locator('.hub-group-progress')).toHaveText('1 / 3 built');
  await expect(base.locator('.hub-pill')).toHaveText('Unlocked');
  await expect(frame.getByRole('button', { name: 'Grant (free)' })).toBeEnabled();
  await expect(chamber.getByRole('button', { name: 'Grant (free)' })).toBeDisabled();
  expect(mutations).toEqual([]);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
  test(`sticky filter bar docks under the app header without overlapping it (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockApi(page);
    await page.goto(`${baseURL}/#hub-upgrades`);
    const bar = page.locator('.hub-filter-bar');
    await expect(page.locator('.hub-card').first()).toBeVisible();
    const style = await bar.evaluate(n => { const c = getComputedStyle(n); return { position: c.position, z: Number(c.zIndex), bg: c.backgroundColor }; });
    expect(style.position).toBe('sticky');
    // Solid fill (alpha 1) and below the header's z-index so cards never show through.
    expect(style.bg).toMatch(/^rgb\(/);
    const headerZ = await page.locator('.header').evaluate(n => Number(getComputedStyle(n).zIndex));
    expect(style.z).toBeLessThan(headerZ);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(150);
    const [h, b] = await Promise.all([page.locator('.header').boundingBox(), bar.boundingBox()]);
    expect(b.y).toBeGreaterThanOrEqual(h.y + h.height - 1);
    expect(b.y - (h.y + h.height)).toBeLessThanOrEqual(8);
    expect(b.height).toBeLessThan(110);
    // Whatever sits under the bar's centre is the bar itself, not a card.
    const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.filter-bar') !== null, { x: b.x + b.width / 2, y: b.y + b.height - 3 });
    expect(top).toBe(true);
  });
}

test('every page using the sticky toolbar keeps it below the header with an opaque fill', async ({ page }) => {
  await mockApi(page);
  for (const name of ['items', 'weapon-xp', 'presets', 'crafting', 'rigs', 'weapon-builds', 'hub-upgrades']) {
    await page.goto(`${baseURL}/#${name}`);
    const bar = page.locator(`#page-${name} .filter-bar--sticky`);
    await expect(bar).toBeVisible();
    const s = await bar.evaluate(n => { const c = getComputedStyle(n); const m = c.backgroundColor.match(/[\d.]+/g); return { position: c.position, top: parseFloat(c.top), alpha: m.length > 3 ? Number(m[3]) : 1 }; });
    expect(s.alpha, `${name} fill`).toBe(1);
    expect(s.top, `${name} top`).toBeGreaterThanOrEqual(80);
  }
});
