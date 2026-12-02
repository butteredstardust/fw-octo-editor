const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicRoot = path.join(__dirname, '..', 'public');
const read = (...parts) => fs.readFileSync(path.join(publicRoot, ...parts), 'utf8');
const itemsJs = read('modules', 'features', 'inventory', 'items.mjs');
const dispatcherJs = read('modules', 'system', 'dispatcher.mjs');
const routerJs = read('modules', 'system', 'router.mjs');
const coreJs = read('modules', 'core.mjs');
const html = read('index.html');
let policy;

test.before(async () => {
  policy = await import('../public/modules/features/inventory/item-policy.mjs');
});

test('stackable items get +10/+100; unique and non-stack types get none', () => {
  const stackable = [
    { id: 'Item.Ammo.545', cat: 'Ammo' },
    { id: 'Bandage', cat: 'Consumables' },
    { id: 'RareLoot_33_Bolts', cat: 'Materials' },
    { id: 'Trinket', cat: 'Loot' },
    { id: 'Drone_FastTravel', cat: 'Equipment' },
    { id: 'Drone_Construction', cat: 'Other' },
    { id: 'Drone_Recovery', cat: 'Other' },
    { id: 'Codex.RatKing', cat: 'Other' },
    { id: 'CodexShieldOfficer', cat: 'Quest' }
  ];
  for (const item of stackable) assert.deepEqual(policy.quickAddAmounts(item), [10, 100], item.id);
  const unique = [
    { id: 'WPN_RFL01', cat: 'Weapons' },
    { id: 'WPN_RFL01_Broken', cat: 'Weapons' },
    { id: 'WPN_RFL01_MAG_545_08', cat: 'Weapon parts' },
    { id: 'WPN_SCP01', cat: 'Weapon attachments' },
    { id: 'Rig_Exo_Legs', cat: 'Equipment' },
    { id: 'LargeCrate', cat: 'Large Items' },
    { id: 'QuestPaper', cat: 'Quest' },
    { id: 'Drone_Debris_Loot_Eurasia', cat: 'Quest' },
    { id: 'Mystery', cat: 'Other' }
  ];
  for (const item of unique) assert.deepEqual(policy.quickAddAmounts(item), [], item.id);
  assert.deepEqual([...policy.STACKABLE_CATEGORIES], ['Ammo', 'Consumables', 'Materials', 'Loot']);
});

test('quick adds never overflow the 32-bit quantity field', () => {
  assert.equal(policy.quantityAfterAdd(5, 10), 15);
  assert.equal(policy.quantityAfterAdd(0, 100), 100);
  assert.equal(policy.quantityAfterAdd(2147483640, 100), 2147483647);
  assert.equal(policy.quantityAfterAdd(undefined, 10), 10);
});

test('ownership and quantity filters split rows into owned, empty and not owned', () => {
  const owned = { hasRow: true, quantity: 3 };
  const empty = { hasRow: true, quantity: 0 };
  const missing = { hasRow: false, quantity: 0 };
  assert.deepEqual([owned, empty, missing].map(row => policy.matchesOwnership(row, 'all')), [true, true, true]);
  assert.deepEqual([owned, empty, missing].map(row => policy.matchesOwnership(row, 'owned')), [true, false, false]);
  assert.deepEqual([owned, empty, missing].map(row => policy.matchesOwnership(row, 'missing')), [false, false, true]);
  assert.deepEqual([owned, empty, missing].map(row => policy.matchesOwnership(row, 'empty')), [false, true, false]);
  assert.equal(policy.DEFAULT_OWNERSHIP, 'owned');
  assert.equal(policy.matchesQuantity({ quantity: 10 }, 'gte10'), true);
  assert.equal(policy.matchesQuantity({ quantity: 99 }, 'gte100'), false);
  assert.equal(policy.matchesQuantity({ quantity: 0 }, 'any'), true);
});

test('Items page has no blanket Max button and uses one Remove path for zero', () => {
  assert.doesNotMatch(itemsJs, /9999|>Max</);
  assert.match(itemsJs, /data-action="remove-item"/);
  assert.match(itemsJs, /confirmAction\(/);
  assert.match(itemsJs, /if \(qty === 0\)[\s\S]*return removeItem\(encKey\)/);
  assert.match(itemsJs, /api\('\/inventory\/update'/);
  assert.match(itemsJs, /api\('\/inventory\/add'/);
  assert.match(itemsJs, /Quantity\n?\s*<input type="number" class="value-editor"/);
});

test('Items actions are registered in the dispatcher and the mutation gate', () => {
  for (const action of ['update-item', 'bump-item', 'remove-item', 'add-item', 'toggle-items-section', 'toggle-all-items', 'show-more-items']) {
    assert.ok(dispatcherJs.includes(`['${action}', control =>`), `${action} dispatcher entry`);
    assert.ok((itemsJs + html).includes(action), `${action} is rendered`);
  }
  for (const action of ['update-item', 'bump-item', 'remove-item', 'add-item']) {
    assert.match(coreJs, new RegExp(`'${action}'`), `${action} in MUTATION_ACTIONS`);
  }
  assert.doesNotMatch(coreJs + dispatcherJs, /'set-quantity'|toggle-all-inventory|toggle-inventory-section|toggle-all-add-items|toggle-add-items-section/);
});

test('cards render lazily: collapsed sections render nothing and expanded ones page', () => {
  assert.match(itemsJs, /if \(open\) \{[\s\S]*list\.slice\(0, shown\)\.map\(cardHtml\)/);
  assert.match(itemsJs, /const PAGE_SIZE = \d+/);
  assert.match(itemsJs, /data-action="show-more-items"/);
});

test('legacy routes alias onto #items with an ownership preset', () => {
  assert.match(routerJs, /\['inventory', \{ page: 'items', ownership: 'owned' \}\]/);
  assert.match(routerJs, /\['add-items', \{ page: 'items', ownership: 'missing' \}\]/);
  assert.match(html, /<button data-page="items">/);
  assert.doesNotMatch(html, /data-page="(?:inventory|add-items)"|id="page-(?:inventory|add-items)"/);
});
