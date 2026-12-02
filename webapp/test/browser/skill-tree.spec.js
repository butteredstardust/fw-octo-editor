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

const P = 'Skill.SkillId.V2.Girl.';
const skill = (tag, name, mode, cost, owned = false, enabled = false) => ({ tag: P + tag, name, description: `${name} description`, mode, cost, owned, enabled });
function girlTree() {
  return {
    characterId: 5, gameplayTag: 'Pawn.Player.Girl', characterKey: 'Girl',
    points: { earned: 49, spent: 6, available: 43, fullTreeCost: 586, xpPerPoint: 10000, migrated: true },
    tiers: [
      { tier: 1, name: 'Ghost Protocol', drawback: 'Thin-skinned: take extra damage.', unlocked: true, skills: [skill('Fade', 'Fade', 'ALWAYS ON', 1, true, false), skill('Vanish', 'Vanish', 'TRIGGERED', 1)] },
      { tier: 2, name: 'Misdirection', drawback: 'Loud footsteps.', unlocked: true, skills: [skill('Decoy', 'Decoy', 'TRIGGERED', 10), skill('Lure', 'Lure', 'ALWAYS ON', 10)] },
      { tier: 3, name: 'Slipstream', drawback: 'Fragile.', unlocked: false, skills: [skill('Slip', 'Slip', 'ALWAYS ON', 40), skill('Glide', 'Glide', 'TRIGGERED', 40)] },
      { tier: 4, name: 'Outrun', drawback: 'Exposed.', unlocked: false, skills: [skill('Sprint', 'Sprint', 'ALWAYS ON', 340), skill('Dash', 'Dash', 'TRIGGERED', 340)] }
    ],
    passives: Array.from({ length: 10 }, (_, i) => ({ order: i + 1, tag: `${P}P${String(i + 1).padStart(2, '0')}`, name: `Passive ${i + 1}`, description: 'passive', cost: i === 0 ? 5 : i < 5 ? 10 : 20, owned: i === 0, enabled: i === 0, unlocked: i < 2 })),
    extras: [], activeSkill: null,
    prestigeRows: [{ name: 'PlayerSkill.Prestige.Health.02', state: 1 }],
    otherRows: [{ name: 'PlayerSkill.Legacy.Leftover', state: 1 }]
  };
}
function gunheadTree() {
  const G = 'PlayerSkill.Gunhead.Head.';
  const tree = girlTree();
  tree.characterKey = 'Gunhead';
  tree.tiers[0] = { tier: 1, name: 'Head Variant', drawback: 'None.', unlocked: true, skills: [] };
  tree.extras = [
    // In-game verified shape: AK bought + equipped (State 1), default APC9 row State 0.
    { kind: 'head', tag: G + 'SMG05', name: 'APC9 Pro Head', description: 'default', cost: 0, free: true, owned: true, enabled: false, equipped: false },
    { kind: 'head', tag: G + 'AK', name: 'AK Head', description: 'ak', cost: 1, free: false, owned: true, enabled: true, equipped: true },
    { kind: 'head', tag: G + 'RPD', name: 'RPD Head', description: 'rpd', cost: 5, free: false, owned: true, enabled: false, equipped: false },
    { kind: 'head', tag: G + 'AA12', name: 'AA12 Head', description: 'aa12', cost: 5, free: false, owned: false, enabled: false, equipped: false }
  ];
  return tree;
}

async function mockApi(page, tree, chars) {
  const mutations = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== 'GET') mutations.push({ pathname, method, body: request.postDataJSON() });
    let body;
    if (pathname === '/api/session') body = { csrfToken: 'fixture-token' };
    else if (pathname === '/api/status') body = { gameRunning: [], compatibility: { compatible: true }, writeReady: true, mutation: {}, activeSaveDir: 'fixture', blockingReasons: [] };
    else if (pathname === '/api/dashboard') body = { character: { tag: 'Pawn.Player.Girl' }, loadout: {}, quests: [], inventory: [], currencies: {} };
    else if (pathname === '/api/characters') body = chars;
    else if (/\/details$/.test(pathname)) body = { xp: 570402, skills: [] };
    else if (/\/skill-tree$/.test(pathname) && method === 'GET') body = tree;
    else body = { success: true, afterIntegrity: { passed: true }, afterFk: { passed: true }, operationId: 'fixture-op', backupId: 'fixture-backup', points: { earned: 49, spent: 7, available: 42 } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return mutations;
}

const girl = [{ name: 'Pawn.Player.Girl', characterId: 'girl-1', level: 3, xp: 570402 }];
const tile = (page, tag) => page.locator(`[data-skill-tag="${tag}"]`);
const btn = (page, tag, op) => page.locator(`[data-action="skill-stage"][data-tag="${tag}"][data-op="${op}"]`);

test('character page renders the SkillV2 tree from the fixture', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#characters`);
  await expect(page.locator('.char-card')).toContainText('Ghost Protocol');
  await expect(page.locator('#charactersList .char-hint')).toContainText('Learned skills are kept');
  await expect(page.locator('#charactersList .char-hint')).toContainText('per Scav');
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
  await expect(page.locator('.sk-points-total')).toContainText('586');
  await expect(page.locator('.sk-points-rate')).toContainText('10,000 XP per point');
  await expect(page.locator('.sk-points-break')).toContainText('Earned 49');
  await expect(page.locator('.sk-tier')).toHaveCount(4);
  await expect(page.locator('.sk-tier').nth(0).locator('.sk-status')).toHaveText('INACTIVE');
  await expect(page.locator('.sk-tier').nth(2).locator('.sk-status')).toHaveText('LOCKED');
  await expect(page.locator('.sk-tier').nth(0)).toContainText('Thin-skinned');
  await expect(tile(page, P + 'Fade')).toContainText('ALWAYS ON');
  await expect(tile(page, P + 'Vanish')).toContainText('TRIGGERED');
  await expect(tile(page, P + 'Fade')).toContainText('Owned, inactive');
  await expect(page.locator('.sk-passive')).toHaveCount(10);
  await expect(page.locator('.sk-passive').first()).toContainText('Owned');
  await expect(page.locator('.sk-passive').nth(2)).toContainText('Locked by order');
  await expect(page.locator('.sk-other')).toContainText('PlayerSkill.Legacy.Leftover');
  await expect(page.locator('[data-action="apply-skill-tree"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('staging enforces rules, then Apply posts only the changed entries', async ({ page }) => {
  const mutations = await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('.sk-points-value')).toHaveText('43');

  // Locked tier III cannot be bought; passive 3 is locked by order.
  await expect(btn(page, P + 'Slip', 'buy')).toHaveAttribute('aria-disabled', 'true');
  await expect(btn(page, P + 'Slip', 'buy')).toHaveAttribute('title', /Locked/);
  await expect(btn(page, P + 'P03', 'buy')).toHaveAttribute('aria-disabled', 'true');

  // Activate Fade, then buy Decoy (10) and activate it: points after apply update live.
  await btn(page, P + 'Fade', 'activate').click();
  await expect(tile(page, P + 'Fade')).toContainText('Active');
  await btn(page, P + 'Decoy', 'buy').click();
  await expect(page.locator('.sk-points-value')).toHaveText('33');
  await expect(page.locator('.sk-pending')).toContainText('2 staged changes');
  // Tier III is now unlocked by the staged tier II purchase.
  await expect(btn(page, P + 'Slip', 'buy')).toHaveAttribute('title', /Not enough points/);
  // Fade is the only owned tier I skill and Decoy (tier II) is staged, so refunding Fade would orphan tier II.
  await expect(btn(page, P + 'Fade', 'refund')).toHaveAttribute('aria-disabled', 'true');
  await expect(btn(page, P + 'Fade', 'refund')).toHaveAttribute('title', /orphan/);
  // P01 cannot be refunded once P02 is staged.
  await btn(page, P + 'P02', 'buy').click();
  await expect(btn(page, P + 'P01', 'refund')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('.sk-points-value')).toHaveText('23');

  // Discard resets everything.
  await page.locator('[data-action="discard-skill-changes"]').click();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
  await expect(page.locator('[data-action="apply-skill-tree"]')).toBeDisabled();

  // Re-stage a smaller set and apply. Buying Vanish then activating it deactivates Fade.
  await btn(page, P + 'Fade', 'activate').click();
  await btn(page, P + 'Vanish', 'buy').click();
  await btn(page, P + 'Vanish', 'activate').click();
  await expect(tile(page, P + 'Fade')).toContainText('Owned, inactive');
  await btn(page, P + 'Fade', 'activate').click();
  await expect(tile(page, P + 'Vanish')).toContainText('Owned, inactive');
  await btn(page, P + 'Vanish', 'refund').click();
  await expect(page.locator('.sk-pending')).toContainText('1 staged change');
  await page.locator('[data-action="apply-skill-tree"]').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/characters/girl-1/skill-tree', method: 'POST', body: { skills: [{ tag: P + 'Fade', owned: true, enabled: true }] } });
  await expect(page.locator('#characterOperationStatus')).toContainText('1 skill change applied');
});

test('over-budget buys are blocked with an explanation', async ({ page }) => {
  const tree = girlTree();
  tree.points = { ...tree.points, earned: 8, spent: 6, available: 2 };
  await mockApi(page, tree, girl);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(btn(page, P + 'Decoy', 'buy')).toHaveAttribute('aria-disabled', 'true');
  await expect(btn(page, P + 'Decoy', 'buy')).toHaveAttribute('title', /Not enough points/);
});

test('Gunhead tier I shows the heads with owned and equipped state', async ({ page }) => {
  const mutations = await mockApi(page, gunheadTree(), [{ name: 'Pawn.Player.Gunhead', characterId: 'gun-1', level: 0, xp: 1 }]);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  const G = 'PlayerSkill.Gunhead.Head.';
  const headBtn = (name, op) => btn(page, G + name, op);
  await expect(page.locator('.sk-tier').first().locator('.sk-tile')).toHaveCount(4);
  await expect(tile(page, G + 'AK')).toContainText('Equipped');
  await expect(tile(page, G + 'SMG05')).not.toContainText('Equipped');
  await expect(tile(page, G + 'SMG05')).toContainText('Free');
  await expect(page.locator(`[data-action="skill-stage"][data-tag="${G}SMG05"][data-op="refund"]`)).toHaveCount(0);
  await expect(tile(page, G + 'RPD')).toContainText('Owned');
  // The equipped head cannot be refunded; the explanation is on the control.
  await expect(headBtn('AK', 'refund')).toHaveAttribute('aria-disabled', 'true');
  await expect(headBtn('AK', 'refund')).toHaveAttribute('title', /Equip another head first/);
  await expect(page.locator('.sk-points-value')).toHaveText('38');

  // Equip RPD: stages RPD on and the equipped AK off; only one tile shows Equipped.
  await headBtn('RPD', 'equip').click();
  await expect(tile(page, G + 'RPD')).toContainText('Equipped');
  await expect(tile(page, G + 'AK')).not.toContainText('Equipped');
  await expect(page.locator('.sk-pending')).toContainText('2 staged changes');
  // AK is no longer equipped, so it can now be refunded, and buy AA12.
  await expect(headBtn('AK', 'refund')).toHaveAttribute('aria-disabled', 'false');
  await headBtn('AK', 'refund').click();
  await headBtn('AA12', 'buy').click();
  await expect(page.locator('.sk-points-value')).toHaveText('34');
  await page.locator('[data-action="apply-skill-tree"]').click();
  await expect.poll(() => mutations.length).toBe(1);
  const posted = mutations[0].body.skills;
  const bySkillTag = Object.fromEntries(posted.map(x => [x.tag.slice(G.length), x]));
  expect(Object.keys(bySkillTag).sort()).toEqual(['AA12', 'AK', 'RPD']);
  expect(bySkillTag.RPD).toEqual({ tag: G + 'RPD', owned: true, enabled: true });
  expect(bySkillTag.AK).toEqual({ tag: G + 'AK', owned: false, enabled: false });
  expect(bySkillTag.AA12).toEqual({ tag: G + 'AA12', owned: true, enabled: false });
});

test('equipping the default head stages the swap and posts enabled flags', async ({ page }) => {
  const mutations = await mockApi(page, gunheadTree(), [{ name: 'Pawn.Player.Gunhead', characterId: 'gun-1', level: 0, xp: 1 }]);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  const G = 'PlayerSkill.Gunhead.Head.';
  await btn(page, G + 'SMG05', 'equip').click();
  await expect(tile(page, G + 'SMG05')).toContainText('Equipped');
  await page.locator('[data-action="apply-skill-tree"]').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0].body.skills).toEqual(expect.arrayContaining([
    { tag: G + 'SMG05', owned: true, enabled: true },
    { tag: G + 'AK', owned: true, enabled: false }
  ]));
  expect(mutations[0].body.skills).toHaveLength(2);
});

test('Grant points posts the points body and reports success', async ({ page }) => {
  const mutations = await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('.sk-grant-help')).toContainText('10,000 XP');
  await expect(page.locator('.sk-grant-help')).toContainText('Persistent');
  await page.locator('#grant-points-input').fill('7');
  await page.locator('[data-action="grant-skill-points"]').click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toMatchObject({ pathname: '/api/characters/girl-1/skill-points', method: 'POST', body: { points: 7 } });
  await expect(page.locator('#characterOperationStatus')).toContainText('Granted 7 skill points');
});

test('the Set XP control is labelled as prestige-cap progress, not skill points', async ({ page }) => {
  await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('[data-action="set-detail-xp"]')).toHaveAttribute('title', /does not grant skill points/i);
  await expect(page.locator('.char-detail-actions')).toContainText('Prestige XP progress');
});

test('skill tree stays contained and keyboard operable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('.sk-tier')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const fade = btn(page, P + 'Fade', 'activate');
  await fade.focus();
  await page.keyboard.press('Enter');
  await expect(btn(page, P + 'Fade', 'deactivate')).toBeFocused();
  await expect(btn(page, P + 'Fade', 'deactivate')).toHaveAttribute('aria-disabled', 'false');
});

test('B3: direct load of #character/5 opens the character detail and keeps the hash', async ({ page }) => {
  await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#character/5`);
  await expect(page.locator('#page-character')).toBeVisible();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
  expect(new URL(page.url()).hash).toBe('#character/5');
  // reload restores it; back goes to the previous route
  await page.reload();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
  await page.locator('[data-action="show-page"][data-page-target="characters"]').click();
  await expect(page.locator('#page-characters')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#characters');
  await page.goBack();
  await expect(page.locator('#page-character')).toBeVisible();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
});

test('B3: opening a character from the list sets #character/<id>; #weapon-xp loads directly', async ({ page }) => {
  await mockApi(page, girlTree(), [{ name: 'Pawn.Player.Girl', characterId: '5', level: 3, xp: 1 }]);
  await page.goto(`${baseURL}/#characters`);
  await page.locator('[data-action="show-character"]').click();
  await expect(page.locator('.sk-points-value')).toHaveText('43');
  expect(new URL(page.url()).hash).toBe('#character/5');
  await page.goto(`${baseURL}/#weapon-xp`);
  await page.reload();
  await expect(page.locator('#page-weapon-xp')).toBeVisible();
  await expect(page.locator('[data-page="weapon-xp"]')).toHaveAttribute('aria-current', 'page');
});

test('B4: Apply skill changes is visibly and semantically disabled when nothing is staged', async ({ page }) => {
  await mockApi(page, girlTree(), girl);
  await page.goto(`${baseURL}/#character/5`);
  const apply = page.locator('[data-action="apply-skill-tree"]');
  await expect(apply).toBeDisabled();
  const bg = await apply.evaluate(n => getComputedStyle(n).backgroundColor);
  const amber = await page.locator('[data-action="skill-stage"][data-op="buy"]:not([aria-disabled="true"])').first().evaluate(n => getComputedStyle(n).backgroundColor);
  expect(bg).not.toBe(amber);
  await btn(page, P + 'Fade', 'activate').click();
  await expect(apply).toBeEnabled();
});
