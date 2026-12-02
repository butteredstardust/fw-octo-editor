import { FW, expose } from '../runtime.mjs';
import { entityCard, recipeTimeHtml } from '../card-ui.mjs';
import { statusBadgeHtml } from '../status-ui.mjs';
import { RECIPE_DATA } from '../recipe-data.mjs';
import { recipePlannerTotals } from '../recipe-planner.mjs';

const { api, esc, appIcon, actionIcon, filterAndRank, filterSummaryHtml, technicalDetails, showToast, confirmAction, setRenderedHtml, showLoading, userMessage, errorDetailHtml, loadErrorHtml, noMatchesHtml, resetFilterControls } = FW;

// Recipes only come from two stations, so a station-level icon (rather than a
// guess per product name) is the reliable signal available at render time.
const STATION_ICON = { workshop: 'workshop', munitions: 'ammo' };

let _settingsCloudDirInput = null;

async function loadSettings() {
  const statusEl = document.getElementById('settingsStatus');
  const dirEl = document.getElementById('settingsSaveDir');
  const defDirEl = document.getElementById('settingsDefaultDir');
  const dbKeyEl = document.getElementById('settingsDbKey');
  const dbKeyHintEl = document.getElementById('settingsDbKeyHint');
  showLoading(statusEl, 2, 'Loading settings');
  try {
    const s = await api('/settings');
    // Both directories can come back empty when the save location has not been
    // detected yet. Without a fallback the page renders "Defaults to ." and a
    // bare "Active save directory:", which reads as a broken app rather than an
    // undetected path.
    // The element is a <code> because it normally holds a path; when it holds
    // the prose fallback instead, drop the monospace treatment so the sentence
    // doesn't read as if the words themselves were a filesystem path.
    defDirEl.textContent = s.defaultSaveDir || 'an automatically detected location';
    defDirEl.classList.toggle('is-prose-fallback', !s.defaultSaveDir);
    dirEl.value = s.saveDir || '';
    // Write-only field: never populate it with the current key, even though
    // we can't know it (the server never returns key material either way).
    dbKeyEl.value = '';
    dbKeyHintEl.textContent = s.hasCustomKey
      ? 'Using your custom key. Leave the field blank and click "Use default key" to switch back to the bundled key.'
      : 'Using the bundled application key. Enter a key above only if your save needs a different one.';
    const active = s.activeSaveDir || s.defaultSaveDir || 'not set — using the default location';
    setRenderedHtml(statusEl,
      `<div>Active save directory: <span class="active-dir">${esc(active)}</span></div>` +
      `<div>DB key source: ${s.hasCustomKey ? 'your custom key' : 'bundled application resource'} (stored encrypted, never as plain text).</div>`);
  } catch (e) {
    setRenderedHtml(statusEl, loadErrorHtml('settings', e));
  }
}

function toggleDbKeyVisibility() {
  const input = document.getElementById('settingsDbKey');
  const btn = document.getElementById('toggleDbKeyVisibilityButton');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  btn.innerHTML = `${actionIcon('eye')}${showing ? 'Show' : 'Hide'}`;
  btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
}

async function clearDbKey() {
  const msg = document.getElementById('settingsMsg');
  msg.className = 'settings-msg';
  msg.textContent = 'Switching to the default key…';
  try {
    await api('/settings', { method: 'POST', body: JSON.stringify({ dbKey: null }) });
    msg.className = 'settings-msg ok';
    msg.textContent = 'Now using the bundled application key.';
    await loadSettings();
  } catch (e) {
    msg.className = 'settings-msg err';
    msg.innerHTML = errorDetailHtml(e, 'Could not switch to the default key.');
    showToast(`Could not switch key: ${userMessage(e, 'see the error for details')}`, 'error');
  }
}

// Native directory picker (webkitdirectory) → fills the save-dir field.
function pickSaveDir() {
  if (!_settingsCloudDirInput) {
    _settingsCloudDirInput = document.createElement('input');
    _settingsCloudDirInput.type = 'file';
    _settingsCloudDirInput.webkitdirectory = true;
    _settingsCloudDirInput.style.display = 'none';
    _settingsCloudDirInput.addEventListener('change', () => {
      if (_settingsCloudDirInput.files && _settingsCloudDirInput.files.length) {
        // The input gives file paths; derive the containing directory.
        const p = _settingsCloudDirInput.files[0].webkitRelativePath || _settingsCloudDirInput.files[0].name;
        const dir = p.split('/')[0];
        const base = _settingsCloudDirInput.files[0].path
          ? _settingsCloudDirInput.files[0].path.replace(/[\\/][^\\/]+$/, '')
          : dir;
        document.getElementById('settingsSaveDir').value = base;
      }
    });
    document.body.appendChild(_settingsCloudDirInput);
  }
  _settingsCloudDirInput.value = '';
  _settingsCloudDirInput.click();
}

function clearSaveDir() {
  document.getElementById('settingsSaveDir').value = '';
}

async function saveSettings() {
  const msg = document.getElementById('settingsMsg');
  msg.className = 'settings-msg';
  const saveDir = document.getElementById('settingsSaveDir').value.trim();
  const dbKey = document.getElementById('settingsDbKey').value.trim();
  if (dbKey && dbKey.length !== 32) {
    msg.className = 'settings-msg err';
    msg.textContent = `Database key must be exactly 32 characters (got ${dbKey.length}).`;
    return;
  }
  msg.textContent = 'Saving…';
  const body = { saveDir: saveDir || null };
  // Only include dbKey when the user actually typed one -- an empty field
  // means "leave the current key/override alone", not "clear it" (that's
  // what the separate "Use default key" button/clearDbKey() is for).
  if (dbKey) body.dbKey = dbKey;
  try {
    const s = await api('/settings', {
      method: 'POST',
      body: JSON.stringify(body)
    });
    msg.className = 'settings-msg ok';
    msg.textContent = 'Saved. Changes apply immediately — re-open other pages to use the new save.';
    await loadSettings();
    return s;
  } catch (e) {
    msg.className = 'settings-msg err';
    msg.innerHTML = errorDetailHtml(e, 'Settings could not be saved.');
    showToast(`Could not save settings: ${userMessage(e, 'see the error for details')}`, 'error');
  }
}

// ---- Canonical recipe component planners ----
// Each recipe renders as a self-contained card (product, duration, a
// ready/missing badge, its full component list, and its own craft-qty +
// Add Missing/Add All controls) in a searchable/filterable grid, instead of
// a single dropdown-driven detail view -- so all recipes (and which ones
// you can already craft) are visible and scannable at once.
const CRAFTING_KINDS = {
  workshop: { recipes: RECIPE_DATA.recipes.workshop },
  munitions: { recipes: RECIPE_DATA.recipes.munitions }
};
let _craftingInventory = {};
let _craftingKind = 'workshop';
const craftingCfg = () => CRAFTING_KINDS[_craftingKind];
// Per-recipe "quantity to craft" state, keyed by recipe id, so it survives a
// grid re-render (e.g. after a search/filter change or another card's add).
const _craftingQty = {};

function craftQtyFor(recipeId) {
  return _craftingQty[recipeId] || 1;
}

function recipeReady(totals) {
  return totals.components.every(component => component.missing == null || component.missing <= 0);
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
// Components beyond this many collapse behind a "Show all" disclosure (missing
// ones are always sorted first so the shortfall stays visible).
const RECIPE_ROWS_VISIBLE = 4;

// Sums for the two add actions, so labels and the confirmation can state exact
// counts: "missing" = the shortfall only, "all" = the whole requirement.
function recipeAddCounts(components) {
  const writable = components.filter(component => component.writable && component.itemId);
  const sum = key => writable.reduce((total, component) => total + Math.max(0, component[key] || 0), 0);
  return {
    missingTypes: writable.filter(component => component.missing > 0).length,
    missingUnits: sum('missing'),
    allTypes: writable.length,
    allUnits: sum('total')
  };
}

function recipeComponentRow(component) {
  const unsupported = !component.writable || !component.itemId;
  const enough = !unsupported && component.owned >= component.total;
  const status = unsupported
    ? `needs ${component.total} · <span class="recipe-unverified">holding unknown</span>`
    : enough
      ? `needs ${component.total} · have ${component.owned} <span class="ok" aria-label="enough">✓</span>`
      : `needs ${component.total} · have ${component.owned} · <span class="add">missing ${component.missing}</span>`;
  return `<div class="recipe-comp-row ${enough ? 'have-enough' : ''} ${unsupported ? 'recipe-unsupported' : ''}">
      <span class="recipe-comp-name-wrap"><span class="recipe-comp-name" title="${esc(component.name)}">${esc(component.name)}</span>${technicalDetails(component.itemId || 'Unresolved against reference save', 'Show component mapping')}</span>
      <span class="recipe-comp-status">${status}</span>
    </div>`;
}

function renderRecipeCard({ recipe, requested, crafts, components }) {
  const encId = encodeURIComponent(recipe.id);
  const ready = recipeReady({ components });
  const missingCount = components.filter(component => component.missing > 0).length;
  const counts = recipeAddCounts(components);
  const perCraft = Math.max(1, recipe.product.quantity || 1);
  const owned = recipe.product.itemId ? Math.max(0, _craftingInventory[recipe.product.itemId] || 0) : null;
  const badge = ready
    ? statusBadgeHtml('Ready', { tone: 'success', className: 'recipe-badge ready' })
    : statusBadgeHtml(`Missing ${missingCount}`, { tone: 'warning', className: 'recipe-badge missing' });
  // Shortfalls first, then everything else in recipe order.
  const ordered = components.map((component, index) => ({ component, index, short: component.missing > 0 ? 0 : 1 })).sort((a, b) => a.short - b.short || a.index - b.index).map(entry => entry.component);
  const visible = ordered.slice(0, RECIPE_ROWS_VISIBLE).map(recipeComponentRow).join('');
  const hidden = ordered.slice(RECIPE_ROWS_VISIBLE);
  const more = hidden.length
    ? `<details class="recipe-more" data-state-key="recipe-more-${encId}"><summary>Show all ${ordered.length} components</summary>${hidden.map(recipeComponentRow).join('')}</details>`
    : '';
  const meta = `<dl class="recipe-meta">
      <div><dt>You own</dt><dd class="recipe-owned">${owned == null ? 'unknown' : owned}</dd></div>
      <div><dt>Makes</dt><dd>${perCraft} per craft</dd></div>
      <div class="recipe-time"><dt>Craft time</dt><dd>${recipeTimeHtml(recipe.duration)}</dd></div>
      <div><dt>Station</dt><dd>${esc(recipe.prerequisiteName)}</dd></div>
    </dl>`;
  // Qty is the number of PRODUCT UNITS wanted; crafts = ceil(units / output per
  // craft). With one unit per craft the two are the same, so say "Crafts".
  const qtyLabel = perCraft === 1 ? 'Crafts' : 'Units wanted';
  const qtyNote = perCraft === 1
    ? ''
    : `<p class="recipe-crafts-note">${requested} wanted = ${plural(crafts, 'craft')} (makes ${crafts * perCraft})</p>`;
  const missingTitle = missingCount
    ? `Adds only the shortfall for ${plural(crafts, 'craft')}: ${plural(counts.missingUnits, 'item')} across ${plural(counts.missingTypes, 'component type')}`
    : `Nothing missing for ${plural(crafts, 'craft')}`;
  const allTitle = `Adds every component for ${plural(crafts, 'craft')} regardless of what you hold: ${plural(counts.allUnits, 'item')} across ${plural(counts.allTypes, 'component type')}`;
  return entityCard({
    cardClass: `recipe-card ${ready ? 'is-ready' : ''}`,
    data: { 'recipe-card': encId },
    iconHtml: `<span class="recipe-icon">${appIcon(STATION_ICON[recipe.station])}</span>`,
    title: recipe.product.name,
    titleHtml: technicalDetails(recipe.product.itemId || 'Wiki identity only', 'Show product technical ID'),
    statusHtml: badge,
    bodyHtml: `${meta}
      <h4 class="recipe-section-title">Components for ${plural(crafts, 'craft')}</h4>
      <div class="recipe-components">${visible}${more}</div>
      <span class="settings-msg" id="craftop-${encId}" aria-live="polite"></span>`,
    footerHtml: `<div class="recipe-card-actions">
      <label>${qtyLabel} <input type="number" class="recipe-qty-input" data-recipe="${encId}" id="craftqty-${encId}" value="${requested}" min="1" max="2147483647" step="1"></label>
      ${qtyNote}
      <button class="mini" data-action="craft-add-missing" data-recipe="${encId}" title="${esc(missingTitle)}" ${missingCount ? '' : 'disabled'}>${actionIcon('add')}Add missing parts</button>
      <button class="btn-ghost" data-action="craft-add-all" data-recipe="${encId}" title="${esc(allTitle)}">${actionIcon('add')}Add full set</button>
    </div>`
  });
}

function renderCraftingGrid() {
  const grid = document.getElementById('craftingGrid');
  const q = document.getElementById('craftingSearch').value.trim();
  const stateFilter = document.getElementById('craftingStateFilter').value;
  const sort = document.getElementById('craftingSort')?.value || 'name';
  const recipes = craftingCfg().recipes;

  let rows = q
    ? filterAndRank(recipes, q, recipe => [recipe.product.name, recipe.product.itemId, recipe.id, recipe.duration.label, ...recipe.components.flatMap(component => [component.name, component.itemId])])
    : recipes.slice().sort((a, b) => a.product.name.localeCompare(b.product.name));

  let computed = rows.map(recipe => recipePlannerTotals(recipes, _craftingInventory, recipe.id, craftQtyFor(recipe.id)));
  if (stateFilter !== 'any') computed = computed.filter(result => (stateFilter === 'ready') === recipeReady(result));
  // Array#sort is stable, so ready-first keeps the name/relevance order within each group.
  if (sort === 'ready') computed = computed.slice().sort((a, b) => Number(recipeReady(b)) - Number(recipeReady(a)));

  const parts = [];
  if (q) parts.push('“' + q + '”');
  if (stateFilter !== 'any') parts.push(stateFilter === 'ready' ? 'ready to craft' : 'missing components');
  if (sort === 'ready') parts.push('ready first');
  document.getElementById('craftingFilterSummary').innerHTML = filterSummaryHtml(computed.length, parts);

  if (!computed.length) { setRenderedHtml(grid, noMatchesHtml('No matching recipes', 'Try another product or component name.')); return; }
  setRenderedHtml(grid, computed.map(renderRecipeCard).join(''));
}

function clearCraftingFilters() {
  resetFilterControls({ craftingSearch: '', craftingStateFilter: 'any', craftingSort: 'name' }, { focusId: 'craftingSearch' });
  renderCraftingGrid();
}

function updateCraftQty(recipeId, value) {
  let qty = Number(value);
  if (!Number.isFinite(qty) || qty < 1) qty = 1;
  _craftingQty[recipeId] = Math.min(2147483647, Math.floor(qty));
  renderCraftingGrid();
}

function setCraftingKind(kind) {
  if (!CRAFTING_KINDS[kind] || kind === _craftingKind) return;
  _craftingKind = kind;
  for (const button of document.querySelectorAll('.crafting-tab')) {
    const active = button.dataset.kind === kind;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  document.getElementById('craftingSearch').value = '';
  renderCraftingGrid();
}

async function addCanonicalComponents(components, inventory, mode, messageEl, buttons, scope = '') {
  const unsupported = components.filter(component => !component.writable || !component.itemId);
  const list = components.filter(component => component.writable && component.itemId).map(component => ({ ...component, addQuantity: mode === 'all' ? component.total : component.missing })).filter(component => component.addQuantity > 0);
  if (!list.length) { messageEl.className = unsupported.length ? 'settings-msg warn' : 'settings-msg ok'; messageEl.textContent = unsupported.length ? `Nothing safely writable to add; ${unsupported.length} requirement(s) remain informational.` : 'Nothing to add — verified requirements are already covered.'; return; }
  const totalUnits = list.reduce((total, component) => total + component.addQuantity, 0);
  const breakdown = list.slice(0, 8).map(component => `${component.addQuantity}× ${component.name}`).join(', ') + (list.length > 8 ? `, +${list.length - 8} more` : '');
  if (!await confirmAction(`Adds ${list.length} component type(s) (${totalUnits} item${totalUnits === 1 ? '' : 's'} in total)${scope ? ` ${scope}` : ''} to your inventory: ${breakdown}.${unsupported.length ? ` ${unsupported.length} unsupported requirement(s) will be skipped.` : ''}`, { title: 'Add components?', acceptLabel: 'Add components', icon: 'add' })) return;
  buttons.forEach(button => { button.disabled = true; }); messageEl.className = 'settings-msg'; messageEl.setAttribute('aria-busy', 'true');
  let updated = 0, failed = 0;
  // Per-item failures (both the initial add and its update fallback) are
  // collected here rather than only console.error'd, so the summary line
  // below can honestly report which components didn't make it in instead of
  // just an aggregate "updated" count that looks like a clean success.
  const failures = [];
  for (const component of list) {
    try {
      // /inventory/add is the whole operation: it appends a new row when the
      // item is absent (added: true) and INCREMENTS the existing row when it
      // is already present (added: false). added === false is not a failure
      // signal, so there is no fallback to run -- a follow-up /inventory/update
      // would either re-apply the same total (rejected as "Mutation produced no
      // database change", reported here as a spurious failure) or, with a fresh
      // inventory snapshot, add the quantity a second time.
      await api('/inventory/add', { method: 'POST', body: JSON.stringify({ itemId: component.itemId, quantity: component.addQuantity, sourceMap: component.sourceMap }) });
      updated++;
    } catch (error) {
      failed++;
      failures.push({ name: component.name, error });
      console.error('canonical component add failed', component.itemId, error.message);
    }
    messageEl.textContent = `Updating ${updated + failed} of ${list.length}…`;
  }
  const items = await api('/inventory').catch(() => []); for (const item of items) inventory[item.name] = item.quantity;
  buttons.forEach(button => { button.disabled = false; }); messageEl.removeAttribute('aria-busy'); messageEl.className = failed ? 'settings-msg err' : 'settings-msg ok';
  const failureDetail = failures.length
    ? `<br>${failures.map(f => `${esc(f.name)}: ${errorDetailHtml(f.error, 'could not be added')}`).join('<br>')}`
    : '';
  messageEl.innerHTML = `Verified ${updated} component type(s)${failed ? '; ' + failed + ' failed' : ''}${unsupported.length ? '; ' + unsupported.length + ' unsupported requirement(s) skipped' : ''}.${failureDetail}`;
  showToast(failed ? `${updated} updated; ${failed} failed. Some components could not be added -- see the crafting card for details.` : `${updated} component types added and verified.`, failed ? 'error' : 'success');
}

async function craftingAdd(encRecipeId, mode) {
  const recipeId = decodeURIComponent(encRecipeId);
  const card = document.querySelector(`[data-recipe-card="${CSS.escape(encRecipeId)}"]`);
  const messageEl = document.getElementById(`craftop-${encRecipeId}`);
  const qty = craftQtyFor(recipeId);
  const result = recipePlannerTotals(craftingCfg().recipes, _craftingInventory, recipeId, qty);
  const buttons = card ? [...card.querySelectorAll('.recipe-card-actions button')] : [];
  const scope = mode === 'all'
    ? `as the full set for ${plural(result.crafts, 'craft')} of ${result.recipe.product.name}, regardless of what you hold`
    : `to cover the shortfall for ${plural(result.crafts, 'craft')} of ${result.recipe.product.name}`;
  await addCanonicalComponents(result.components, _craftingInventory, mode, messageEl, buttons, scope);
  renderCraftingGrid();
}
async function craftingAddMissing(encRecipeId) { await craftingAdd(encRecipeId, 'missing'); }
async function craftingAddAll(encRecipeId) { await craftingAdd(encRecipeId, 'all'); }
async function loadCrafting() {
  const grid = document.getElementById('craftingGrid');
  showLoading(grid, 6, 'Loading crafting recipes');
  try {
    const items = await api('/inventory');
    _craftingInventory = {};
    for (const item of items) _craftingInventory[item.name] = item.quantity;
  } catch (error) {
    setRenderedHtml(grid, loadErrorHtml('the inventory', error));
    return;
  }
  renderCraftingGrid();
}

expose({ loadSettings, pickSaveDir, clearSaveDir, saveSettings, toggleDbKeyVisibility, clearDbKey, loadCrafting, setCraftingKind, renderCraftingGrid, clearCraftingFilters, updateCraftQty, craftingAddMissing, craftingAddAll, addCanonicalComponents });

