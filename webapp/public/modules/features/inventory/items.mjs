import { FW } from '../../runtime.mjs';
import { metricGrid } from '../../card-ui.mjs';
import { loadCatalog, describeItem, itemPresentation, sourceMapForCatalog, ITEM_CAT_ORDER, catalogWarningHtml, highValueBadge } from './catalog.mjs';
import { buildFacetIndex, createSectionExpansionState, setSelectOptions } from './facets.mjs';
import { itemIdentityHtml } from './item-view.mjs';
import { quickAddAmounts, quantityAfterAdd, matchesOwnership, matchesQuantity, OWNERSHIP_MODES, DEFAULT_OWNERSHIP, MAX_QUANTITY } from './item-policy.mjs';
import { disclosureSectionHtml, rerenderAndRestoreFocus } from '../../disclosure-ui.mjs';

const { api, esc, filterAndRank, filterSummaryHtml, noMatchesHtml, setRenderedHtml, actionIcon, readIntegerInput, setInlineFeedback, showToast, loadErrorHtml, showLoading, confirmAction, userMessage } = FW;

// The Items page merges what the save holds (GET /inventory) with every item
// the game knows (GET /inventory/catalog). One row per item id:
//   hasRow=true  -> an entry exists in TempInventory (quantity may be 0)
//   hasRow=false -> known to the catalog only; "Add" appends a row
// Cards render lazily: a collapsed category renders nothing, and an expanded
// one renders PAGE_SIZE cards at a time ("Show more").
const PAGE_SIZE = 60;
const OWNERSHIP_LABELS = { all: 'All items', owned: 'Owned', missing: 'Not owned', empty: 'Empty (0)' };

let _rows = [];
let _byKey = new Map();
let _facets = { categories: [], subcategories: {} };
let _catalogSize = 0;
let _catalogError = null;
let _loaded = false;
const expansion = createSectionExpansionState();
const sectionLimit = new Map();

const $ = id => document.getElementById(id);

function buildRows(inventory, catalog) {
  const metaById = new Map((catalog || []).map(entry => [entry.id, entry]));
  const rows = [];
  const seen = new Set();
  const label = d => d.wiki;
  for (const entry of inventory) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    const meta = metaById.get(entry.name);
    const d = meta ? itemPresentation(entry.name, meta) : describeItem(entry.name);
    rows.push({ key: entry.name, name: entry.name, d, hasRow: true, quantity: Number(entry.quantity) || 0, sourceMap: entry.sourceMap || 'Items', validLayout: entry.validLayout !== false, inCatalog: !!meta });
  }
  for (const meta of catalog || []) {
    if (seen.has(meta.id)) continue;
    seen.add(meta.id);
    rows.push({ key: meta.id, name: meta.id, d: itemPresentation(meta.id, meta), hasRow: false, quantity: 0, sourceMap: sourceMapForCatalog(meta), validLayout: true, inCatalog: true });
  }
  rows.sort((a, b) => label(a.d).localeCompare(label(b.d)));
  return rows;
}

function filtersFromDom() {
  return {
    cat: $('itemsCategory').value,
    sub: $('itemsSubFilter').value,
    source: $('itemsSource').value,
    ownership: $('itemsOwnership').value,
    qty: $('itemsQty').value,
    q: $('itemsSearch').value.trim().toLowerCase(),
    invalidOnly: $('itemsInvalidOnly').checked
  };
}

function resetSections() {
  expansion.reset();
  sectionLimit.clear();
}

// loadItems() runs on every visit to the page (router loader). `ownership`
// comes from the #inventory / #add-items aliases; without it the user's last
// filter is kept, and the very first visit defaults to Owned.
export async function loadItems({ ownership } = {}) {
  const el = $('itemsList');
  if (OWNERSHIP_MODES.includes(ownership)) {
    $('itemsOwnership').value = ownership;
    resetSections();
  } else if (!_loaded) {
    $('itemsOwnership').value = DEFAULT_OWNERSHIP;
  }
  showLoading(el, 8, 'Loading items');
  try {
    await loadCatalog();
    const [inventory, catalogResult] = await Promise.all([
      api('/inventory'),
      api('/inventory/catalog').then(value => ({ value }), error => ({ error }))
    ]);
    _catalogError = catalogResult.error || null;
    if (_catalogError) showToast(userMessage(_catalogError, 'Could not load the item catalog.'), 'error');
    const catalog = Array.isArray(catalogResult.value) ? catalogResult.value : [];
    _rows = buildRows(inventory, catalog);
    _byKey = new Map(_rows.map(row => [row.key, row]));
    _catalogSize = _rows.filter(row => row.inCatalog).length;
    _facets = buildFacetIndex(_rows, {
      categoryOf: row => row.d.cat,
      subcategoryOf: row => row.d.sub,
      categoryOrder: ITEM_CAT_ORDER
    });
    const category = $('itemsCategory');
    setSelectOptions(category, _facets.categories, { selected: category.value });
    populateSubFilter();
    _loaded = true;
    renderItems();
  } catch (err) {
    _loaded = false;
    $('itemsSummary').innerHTML = '';
    $('itemsFilterSummary').innerHTML = '';
    setRenderedHtml(el, loadErrorHtml('your items', err));
  }
}

function populateSubFilter() {
  const cat = $('itemsCategory').value;
  const sub = $('itemsSubFilter');
  setSelectOptions(sub, cat ? (_facets.subcategories[cat] || []) : [], { selected: sub.value });
}

export function onItemsCategoryChange() {
  $('itemsSubFilter').value = '';
  populateSubFilter();
  resetSections();
  renderItems();
}

export function onItemsFilterChange() {
  resetSections();
  renderItems();
}

export function clearItemsFilters() {
  $('itemsSearch').value = '';
  $('itemsCategory').value = '';
  $('itemsSubFilter').value = '';
  $('itemsSource').value = '';
  $('itemsOwnership').value = 'all';
  $('itemsQty').value = 'any';
  $('itemsInvalidOnly').checked = false;
  populateSubFilter();
  resetSections();
  renderItems();
}

export function resetItemsExpansion() { resetSections(); }

function renderSummary() {
  const owned = _rows.filter(row => row.hasRow && row.quantity > 0);
  const units = owned.reduce((n, row) => n + row.quantity, 0);
  const known = owned.filter(row => row.inCatalog).length;
  const review = _rows.filter(row => row.hasRow && !row.validLayout).length;
  const coverage = _catalogError || !_catalogSize
    ? { value: '—', detail: 'Item catalog unavailable' }
    : { value: known.toLocaleString(), suffix: ` / ${_catalogSize.toLocaleString()}`, detail: `${Math.round((known / _catalogSize) * 100)}% of known items owned` };
  $('itemsSummary').innerHTML = metricGrid({
    className: 'items-summary',
    ariaLabel: 'Item summary',
    items: [
      { label: 'Owned types', value: owned.length.toLocaleString() },
      { label: 'Owned units', value: units.toLocaleString() },
      { label: 'Catalog coverage', ...coverage },
      { label: 'Needs review', value: review.toLocaleString(), detail: review ? 'Rows with an unexpected layout' : 'None' }
    ]
  });
}

function catalogErrorHtml() {
  return _catalogError
    ? '<div class="empty-state catalog-warning" role="alert"><strong>Item catalog unavailable</strong><br>Only items already in your save are listed, so items you do not own cannot be added until the page is reloaded.</div>'
    : '';
}

function filteredRows(f) {
  let rows = _rows.filter(row =>
    (!f.cat || row.d.cat === f.cat) &&
    (!f.sub || (row.d.sub || '—') === f.sub) &&
    (!f.source || row.sourceMap === f.source) &&
    matchesOwnership(row, f.ownership) &&
    matchesQuantity(row, f.qty) &&
    (!f.invalidOnly || (row.hasRow && !row.validLayout)));
  if (f.q) rows = filterAndRank(rows, f.q, row => [row.d.wiki, row.name, row.d.cat, row.d.sub, row.d.slot, row.sourceMap]);
  return rows;
}

function cardHtml(row) {
  const enc = encodeURIComponent(row.key);
  const label = row.d.wiki;
  const hv = row.d.exactName ? highValueBadge(label) : '';
  const quick = row.hasRow ? quickAddAmounts({ id: row.name, cat: row.d.cat }) : [];
  const qtyBadge = row.hasRow
    ? `<span class="item-qty" title="Current quantity">${row.quantity.toLocaleString()}</span>`
    : '<span class="item-qty zero">Not owned</span>';
  const controls = row.hasRow
    ? `<label class="item-qty-field">Quantity
        <input type="number" class="value-editor" id="qty-${enc}" value="${row.quantity}" min="0" max="${MAX_QUANTITY}" step="1" aria-label="Quantity for ${esc(label)}">
      </label>
      <button type="button" class="set" data-value-submit data-action="update-item" data-key="${enc}" title="Set the quantity of ${esc(label)}">${actionIcon('check')}Set</button>
      ${quick.map(amount => `<button type="button" class="mini" data-action="bump-item" data-key="${enc}" data-amount="${amount}" title="Add ${amount} to ${esc(label)}" aria-label="Add ${amount} to ${esc(label)}">+${amount}</button>`).join('')}
      ${row.quantity > 0 ? `<button type="button" class="mini danger-btn item-remove" data-action="remove-item" data-key="${enc}" title="Set ${esc(label)} to 0" aria-label="Remove ${esc(label)}">${actionIcon('trash')}Remove</button>` : ''}`
    : `<label class="item-qty-field">Quantity
        <input type="number" class="value-editor" id="qty-${enc}" value="1" min="1" max="${MAX_QUANTITY}" step="1" aria-label="Quantity to add for ${esc(label)}">
      </label>
      <button type="button" class="add1" data-value-submit data-action="add-item" data-key="${enc}" title="Add ${esc(label)} to your inventory">${actionIcon('add')}Add</button>`;
  return `<div class="item-card ${row.hasRow ? 'owned' : 'unowned'} ${row.hasRow && !row.validLayout ? 'invalid' : ''} ${hv ? 'high-value' : ''}" id="item-${enc}">
    ${itemIdentityHtml({
      id: row.name,
      label,
      category: row.d.cat,
      subtype: row.d.sub,
      sourceMap: row.sourceMap,
      slot: row.d.slot,
      badgeHtml: hv,
      description: row.d.description,
      buffs: row.d.buffs,
      debuffs: row.d.debuffs,
      classes: { main: 'item-card-main', nameRow: 'item-card-name-row', name: 'item-card-name', tag: 'item-card-tag' },
      trailingNameHtml: qtyBadge,
      trailingHtml: `${row.hasRow && !row.validLayout ? '<span class="item-invalid-flag">Needs review</span>' : ''}<div class="operation-inline" id="op-${enc}" aria-live="polite"></div>`
    })}
    <div class="item-controls value-editor-pair">${controls}</div>
  </div>`;
}

export function renderItems() {
  if (!_loaded) return;
  const el = $('itemsList');
  const f = filtersFromDom();
  renderSummary();
  const rows = filteredRows(f);

  const parts = [];
  if (f.ownership !== 'all') parts.push(OWNERSHIP_LABELS[f.ownership]);
  if (f.cat) parts.push(f.cat);
  if (f.sub) parts.push(f.sub);
  if (f.source) parts.push(f.source);
  if (f.qty !== 'any') parts.push(f.qty === 'gte10' ? 'qty ≥ 10' : 'qty ≥ 100');
  if (f.q) parts.push('“' + f.q + '”');
  if (f.invalidOnly) parts.push('needs review');
  $('itemsFilterSummary').innerHTML = filterSummaryHtml(rows.length, parts);

  const notices = catalogWarningHtml() + catalogErrorHtml();
  if (!rows.length) {
    const hint = f.ownership === 'owned' ? 'Switch Ownership to All or Not owned, or clear a filter.' : 'Try fewer words, or clear a filter.';
    setRenderedHtml(el, notices + noMatchesHtml('No matching items', hint));
    return;
  }

  const groups = {};
  for (const row of rows) (groups[row.d.cat] = groups[row.d.cat] || []).push(row);
  const catsShown = [...ITEM_CAT_ORDER.filter(cat => groups[cat]), ...Object.keys(groups).filter(cat => !ITEM_CAT_ORDER.includes(cat))];
  // A search expands every category with matches so results are never hidden
  // inside a collapsed section; otherwise only the first category opens.
  expansion.initialize(catsShown, { expandAll: !!f.q });

  const totalUnits = rows.reduce((n, row) => n + row.quantity, 0);
  let html = notices;
  html += `<div class="items-summary-line">${rows.length.toLocaleString()} item type(s) · ${totalUnits.toLocaleString()} unit(s) shown · ` +
    `<button type="button" id="items-expand-all" class="items-toggle-all" data-action="toggle-all-items" data-open="true">expand all</button> · ` +
    `<button type="button" id="items-collapse-all" class="items-toggle-all" data-action="toggle-all-items" data-open="false">collapse all</button></div>`;
  for (const cat of catsShown) {
    const list = groups[cat];
    const open = expansion.isOpen(cat);
    const catUnits = list.reduce((n, row) => n + row.quantity, 0);
    let bodyHtml = '';
    if (open) {
      const shown = Math.min(list.length, sectionLimit.get(cat) || PAGE_SIZE);
      bodyHtml = list.slice(0, shown).map(cardHtml).join('');
      if (shown < list.length) {
        const remaining = list.length - shown;
        bodyHtml += `<div class="items-more"><button type="button" class="mini" id="items-more-${encodeURIComponent(cat)}" data-action="show-more-items" data-category="${esc(cat)}">Show ${Math.min(PAGE_SIZE, remaining)} more <span class="items-more-left">(${remaining.toLocaleString()} remaining)</span></button></div>`;
      }
    }
    html += disclosureSectionHtml({
      id: `items-section-${encodeURIComponent(cat)}`,
      headingLevel: 3,
      title: cat,
      count: `${list.length.toLocaleString()} types · ${catUnits.toLocaleString()} units`,
      expanded: open,
      action: 'toggle-items-section',
      data: { category: cat },
      className: 'items-section',
      toggleClass: 'items-cat-head',
      panelClass: 'item-grid',
      bodyHtml
    });
  }
  setRenderedHtml(el, html);
}

export function toggleItemsSection(cat, trigger) {
  expansion.toggle(cat);
  rerenderAndRestoreFocus(renderItems, trigger);
}

export function toggleAllItemsSections(open, trigger) {
  const cats = [...document.querySelectorAll('#itemsList [data-action="toggle-items-section"]')].map(element => element.dataset.category);
  expansion.setAll(cats, open);
  rerenderAndRestoreFocus(renderItems, trigger);
}

export function showMoreItems(cat, trigger) {
  sectionLimit.set(cat, (sectionLimit.get(cat) || PAGE_SIZE) + PAGE_SIZE);
  if (!rerenderAndRestoreFocus(renderItems, trigger)) document.getElementById(`items-section-${encodeURIComponent(cat)}`)?.focus({ preventScroll: true });
}

// ---- writes -----------------------------------------------------------------

function rowFor(encKey) {
  return _byKey.get(decodeURIComponent(encKey));
}

// Swap one card for its freshly rendered state, keeping scroll position and
// focus (the Set button / Add button, whichever the new card has).
function refreshCard(row, focusSelector) {
  const enc = encodeURIComponent(row.key);
  const old = document.getElementById(`item-${enc}`);
  if (!old) return null;
  const hadFocus = old.contains(document.activeElement);
  const template = document.createElement('template');
  template.innerHTML = cardHtml(row);
  const fresh = template.content.firstElementChild;
  old.replaceWith(fresh);
  fresh.classList.add('changed-flash');
  if (hadFocus) (fresh.querySelector(focusSelector) || fresh.querySelector('button'))?.focus({ preventScroll: true });
  renderSummary();
  return fresh;
}

async function writeQuantity(row, quantity, { pending, success, failure, toastSuccess, toastFailure }) {
  const enc = encodeURIComponent(row.key);
  const inline = document.getElementById(`op-${enc}`);
  setInlineFeedback(inline, { state: 'pending', message: pending });
  try {
    const body = { itemId: row.name, quantity };
    if (row.sourceMap) body.sourceMap = row.sourceMap;
    const result = await api('/inventory/update', { method: 'POST', body: JSON.stringify(body) });
    if (!result.afterIntegrity || !result.afterIntegrity.passed) throw new Error('integrity check failed');
    row.quantity = quantity;
    refreshCard(row, '[data-value-submit]');
    setInlineFeedback(document.getElementById(`op-${enc}`), { state: 'success', message: success, result });
    showToast(toastSuccess);
  } catch (err) {
    setInlineFeedback(inline, { state: 'error', error: err, fallback: failure });
    showToast(toastFailure, 'error');
  }
}

// "Set": write exactly the number in the Quantity field. A 0 is the explicit
// Remove action (with its confirmation), never a silent overwrite.
export async function updateItem(encKey) {
  const row = rowFor(encKey);
  if (!row) return;
  const inline = document.getElementById(`op-${encodeURIComponent(row.key)}`);
  let qty;
  try { qty = readIntegerInput(document.getElementById(`qty-${encodeURIComponent(row.key)}`), 'Quantity', { min: 0, max: MAX_QUANTITY }); }
  catch (err) { setInlineFeedback(inline, { state: 'error', message: err.message }); return; }
  if (qty === 0) {
    if (row.quantity === 0) { setInlineFeedback(inline, { state: 'info', message: 'Already at 0.' }); return; }
    return removeItem(encKey);
  }
  await writeQuantity(row, qty, {
    pending: `Saving ${qty.toLocaleString()}…`,
    success: `Set to ${qty.toLocaleString()}.`,
    failure: 'This quantity could not be saved.',
    toastSuccess: `${row.d.wiki} set to ${qty.toLocaleString()}.`,
    toastFailure: `Could not update ${row.d.wiki}.`
  });
}

// "+10" / "+100" on stackable items: client-side current + N, same endpoint.
export async function bumpItem(encKey, amount) {
  const row = rowFor(encKey);
  if (!row || !row.hasRow || !quickAddAmounts({ id: row.name, cat: row.d.cat }).includes(amount)) return;
  const qty = quantityAfterAdd(row.quantity, amount);
  await writeQuantity(row, qty, {
    pending: `Adding ${amount.toLocaleString()}…`,
    success: `Added ${amount.toLocaleString()} (now ${qty.toLocaleString()}).`,
    failure: 'This quantity could not be saved.',
    toastSuccess: `${row.d.wiki}: +${amount.toLocaleString()}, now ${qty.toLocaleString()}.`,
    toastFailure: `Could not update ${row.d.wiki}.`
  });
}

// "Remove": sets the quantity to 0. The save keeps the row at 0 (the game
// treats that as "none"), and Set / +N / Add can restore it later.
export async function removeItem(encKey) {
  const row = rowFor(encKey);
  if (!row || !row.hasRow || row.quantity === 0) return;
  const confirmed = await confirmAction(
    `This sets ${row.d.wiki} to a quantity of 0 (currently ${row.quantity.toLocaleString()}). The row stays in your save with 0 rather than being deleted, and you can set it again later.`,
    { title: 'Remove item?', acceptLabel: 'Set to 0', tone: 'danger', icon: 'trash' }
  );
  if (!confirmed) return;
  await writeQuantity(row, 0, {
    pending: 'Setting to 0…',
    success: 'Removed (quantity set to 0).',
    failure: 'This quantity could not be saved.',
    toastSuccess: `${row.d.wiki} removed (quantity 0).`,
    toastFailure: `Could not remove ${row.d.wiki}.`
  });
}

// "Add": append a row for an item the save has never held. /inventory/add is
// the whole operation (added:false just means it incremented an existing row),
// so it is never followed by a compensating /inventory/update.
export async function addItem(encKey) {
  const row = rowFor(encKey);
  if (!row) return;
  const enc = encodeURIComponent(row.key);
  const inline = document.getElementById(`op-${enc}`);
  const qty = readIntegerInput(document.getElementById(`qty-${enc}`), 'Quantity', { min: 1, max: MAX_QUANTITY });
  const body = { itemId: row.name, quantity: qty };
  if (row.sourceMap) body.sourceMap = row.sourceMap;
  setInlineFeedback(inline, { state: 'pending', message: `Adding ${qty.toLocaleString()}…` });
  const result = await api('/inventory/add', { method: 'POST', body: JSON.stringify(body) }).catch(err => {
    setInlineFeedback(inline, { state: 'error', error: err, fallback: 'This item could not be added.' });
    showToast(`Could not add ${row.d.wiki}.`, 'error');
    return null;
  });
  if (!result) return;
  if (!result.success) {
    setInlineFeedback(inline, { state: 'error', message: 'Could not confirm this was added. Try again.' });
    return;
  }
  const reported = Number(result.quantity);
  const total = Number.isFinite(reported) ? reported : row.quantity + qty;
  row.hasRow = true;
  row.quantity = total;
  refreshCard(row, '[data-value-submit]');
  setInlineFeedback(document.getElementById(`op-${enc}`), { state: 'success', message: `Added ${qty.toLocaleString()} × ${row.d.wiki} (now ${total.toLocaleString()}).`, result });
  showToast(`${row.d.wiki} was added and verified.`);
}
