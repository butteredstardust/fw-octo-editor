const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'public', 'modules', 'features', 'inventory');
const helper = fs.readFileSync(path.join(root, 'item-view.mjs'), 'utf8');
const items = fs.readFileSync(path.join(root, 'items.mjs'), 'utf8');

test('the Items page uses the shared escaped item identity renderer', () => {
  assert.match(helper, /export function itemIdentityHtml/);
  for (const field of ['id', 'label', 'slot']) assert.match(helper, new RegExp(`esc\\(${field}\\)`));
  assert.equal((helper.match(/technicalDetails\(id\)/g) || []).length, 1);
  assert.match(helper, /itemCategoryPills\(category, subtype, sourceMap\)/);
  assert.match(helper, /itemDescription\(description, buffs, debuffs\)/);
  assert.match(items, /import \{ itemIdentityHtml \} from '\.\/item-view\.mjs';/);
  assert.doesNotMatch(items, /technicalDetails\(row\.name\)/);
});
