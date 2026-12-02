import { FW, expose } from '../runtime.mjs';
import { entityCard, recipeTimeHtml } from '../card-ui.mjs';
import { REPAIR_RECIPES } from '../recipe-data.mjs';
import { statusBadgeHtml } from '../status-ui.mjs';
import { benchState, canSkipTimer, recipeReadiness, arrangeRecipes } from './repair-model.mjs';

// validateInteger is used for the preset-supplied score path (the trust tier
// buttons pass data-value); it was missing here, so every tier preset threw
// "validateInteger is not defined" instead of setting the score.
const { api, esc, appIcon, actionIcon, readIntegerInput, validateInteger, setOperationFeedback, showLoading, setRenderedHtml, confirmAction, technicalDetails, WEAPON_META, userMessage, loadErrorHtml, filterAndRank, noMatchesHtml } = FW;
function loadDashboard(...args) { return FW.loadDashboard(...args); }
function describeItem(...args) { return FW.describeItem(...args); }

const TRUST_PRESETS = {
  untrusted: -1000,
  neutral: 50000,
  trusted: 239000
};

// Canonical vendor roster per the FW wiki (https://theforeverwinter.wiki.gg/wiki/Vendors).
// The save only stores Trader.Kane/Luca unlock flags; the Scavenger vendors
// (Bunco, Slade, Heisenburg, Bundleton) are default/water-unlock and have no
// flag, while Auto-Vendor lives in the Tunnels and is never in the hub save.
// availability: default (always present), water (water-tank unlock),
//               flag (toggled via UserSettings), auto (Tunnels, not in save).
const VENDOR_ROSTER = [
  { name: 'Heisenburg', faction: 'Scavengers', scope: 'Scope.Faction.ScavengerNPC', availability: 'default', note: 'Sells medical supplies & consumables.' },
  { name: 'Slade',      faction: 'Scavengers', scope: 'Scope.Faction.ScavengerNPC', availability: 'default', note: 'Offers recruits for hire.' },
  { name: 'Bunco',      faction: 'Scavengers', scope: 'Scope.Faction.ScavengerNPC', availability: 'default', note: 'Sells all ammo types & consumables.' },
  { name: 'Bundleton',  faction: 'Scavengers', scope: 'Scope.Faction.ScavengerNPC', availability: 'water',   note: 'Sells rigs, container modules, large equipment (16 days water).' },
  { name: 'Auto-Vendor',faction: 'Scavengers', scope: 'Scope.Faction.ScavengerNPC', availability: 'auto',    note: 'Found in the Tunnels — not stored in the save.' },
  { name: 'Luca',       faction: 'Europa',     scope: 'Scope.Faction.Europa',     availability: 'flag',    note: 'Sells Europa weapons/ammo (11 days water).' },
  { name: 'Kane',       faction: 'Eurasia',    scope: 'Scope.Faction.Eurasia',    availability: 'flag',    note: 'Sells Eurasia weapons/ammo (4 days water).' },
  { name: 'Vladelets',  faction: 'Euruska',    scope: 'Scope.Faction.Euruska',    availability: 'default', note: 'SPETSNAZ quest giver (СПЕЦHAЗ Commission).' }
];

// What each vendor is best known for selling, used to pick a representative
// app-icon (see VENDOR_ROSTER notes above for the full description).
const VENDOR_ICON = {
  Heisenburg: 'medic',
  Slade: 'runner',
  Bunco: 'ammo',
  Bundleton: 'pack',
  'Auto-Vendor': 'robot',
  Luca: 'weapon',
  Kane: 'weapon',
  Vladelets: 'quest'
};

function trustTier(score) {
  if (score >= 150000) return 'trusted';
  if (score >= 0) return 'neutral';
  return 'untrusted';
}

function trustProgress(score) {
  const n = Number(score) || 0;
  if (n < 0) return Math.max(0, Math.min(33, ((n - TRUST_PRESETS.untrusted) / (0 - TRUST_PRESETS.untrusted)) * 33));
  if (n < 150000) return 33 + Math.min(33, (n / 150000) * 33);
  return 66 + Math.min(34, ((n - 150000) / (TRUST_PRESETS.trusted - 150000)) * 34);
}

function trustTrack(score) {
  const pct = trustProgress(score);
  return `<div class="trust-track" role="img" aria-label="Faction trust: ${esc(TRUST_TIER_LABEL[trustTier(score)])}; score ${Number(score).toLocaleString()}">
    <div class="trust-track-bar"><span style="width:${pct.toFixed(1)}%"></span><i style="left:${pct.toFixed(1)}%"></i></div>
    <div class="trust-track-labels"><span>Untrusted</span><span>Neutral</span><span>Trusted</span></div>
  </div>`;
}

const TRUST_TIER_LABEL = { untrusted: 'Untrusted (I)', neutral: 'Neutral (II)', trusted: 'Trusted (III)' };

async function loadVendors() {
  const el = document.getElementById('vendorsList');
  showLoading(el, 5, 'Loading vendors');
  try {
    const data = await api('/vendors');
    renderVendors(data);
  } catch (err) {
    setRenderedHtml(el, loadErrorHtml('vendors', err));
  }
}

// NPCVendorTypes rows are the 6 shop-type vendors, a separate/narrower table
// from VENDOR_ROSTER's wiki-named NPCs (which internal row is "Kane" vs
// "Luca" isn't derivable from the save, so this deliberately shows the raw
// vendor name rather than guessing a mapping to the roster above).
function prettyVendorName(name) {
  return String(name).replace(/_V\d+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

function vendorItemLabel(itemId) {
  const meta = WEAPON_META[itemId];
  return meta ? meta.name : describeItem(itemId).wiki;
}

function renderVendorEconomy(economy) {
  if (!economy || !Array.isArray(economy.vendors) || !economy.vendors.length) return '';
  const rows = economy.vendors.map(v => {
    const detail = v.lastReset ? `Last restocked ${new Date(v.lastReset).toLocaleString()}` : 'Never restocked yet';
    const items = v.consumedItems.length
      ? v.consumedItems.map(c => `<span class="stat-chip">${esc(vendorItemLabel(c.itemId))}<b>&times;${c.quantity}</b></span>`).join('')
      : '<span class="dash-empty">Nothing sold to this vendor yet</span>';
    return `<div class="stats-row"><div class="stats-row-main"><div class="stats-row-name">${esc(prettyVendorName(v.name))}</div><div class="stats-row-detail">${esc(detail)}</div></div><div class="stats-chips">${items}</div></div>`;
  }).join('');
  const reset = economy.nextResetEvent && new Date(economy.nextResetEvent);
  const eventNote = economy.nextResetEvent
    ? `<p class="char-hint">Shared restock time in the save: ${esc(reset.toLocaleString())}${reset < new Date() ? ' (elapsed)' : ''}.</p>`
    : '';
  return `<details class="vendor-stock-disclosure">
    <summary><span class="vendor-stock-summary-icon">${appIcon('pack')}</span><span><b>Sales and restock history</b><small>Read-only records from the save</small></span><span class="vendor-stock-count">${economy.vendors.length} ${economy.vendors.length === 1 ? 'shop' : 'shops'}</span></summary>
    <div class="vendor-stock-body">${eventNote}<div class="vendor-stock-list">${rows}</div></div>
  </details>`;
}

function vendorSectionHeading(icon, eyebrow, title, description, aside = '') {
  return `<header class="vendor-section-head"><span class="vendor-section-icon">${appIcon(icon)}</span><div><span class="eyebrow">${esc(eyebrow)}</span><h3 class="vendor-section-title">${esc(title)}</h3><p>${esc(description)}</p></div>${aside}</header>`;
}

function renderVendors(data) {
  const el = document.getElementById('vendorsList');
  const factions = data.factions || [];
  const traders = data.traders || [];

  // faction scope -> score/tier lookup
  const factionByScope = {};
  for (const f of factions) factionByScope[f.scope] = f;

  // live unlock flags (Kane/Luca) keyed by simple name
  const traderUnlocked = {};
  for (const t of traders) {
    if (t.key.startsWith('Trader.')) {
      const name = t.key.replace(/^Trader\./, '').replace(/\.Unlocked$/, '');
      traderUnlocked[name] = t.unlocked;
    }
  }

  const traderRows = traders.filter(t => !t.key.startsWith('Questgiver.') && t.key.startsWith('Trader.'));
  const tierOrder = { untrusted: 0, neutral: 1, trusted: 2 };
  const orderedFactions = [...factions].sort((a, b) => tierOrder[trustTier(a.score)] - tierOrder[trustTier(b.score)] || Number(a.score) - Number(b.score));
  const tierCounts = orderedFactions.reduce((counts, faction) => {
    counts[trustTier(faction.score)] += 1;
    return counts;
  }, { untrusted: 0, neutral: 0, trusted: 0 });
  const lockedFlags = traderRows.filter(t => !t.unlocked).length;
  const economyCount = data.economy && Array.isArray(data.economy.vendors) ? data.economy.vendors.length : 0;

  let html = `<div class="vendor-page-summary" aria-label="Vendor overview">
    <div class="vendor-summary-tile"><span>Known vendors</span><strong>${VENDOR_ROSTER.length}</strong><small>Across four factions</small></div>
    <div class="vendor-summary-tile ${lockedFlags ? 'needs-attention' : ''}"><span>Locked vendors</span><strong>${lockedFlags}</strong><small>${traderRows.length} save-controlled unlocks</small></div>
    <div class="vendor-summary-tile"><span>Trusted factions</span><strong>${tierCounts.trusted}<small> / ${factions.length}</small></strong><small>${tierCounts.untrusted} untrusted · ${tierCounts.neutral} neutral</small></div>
    <div class="vendor-summary-tile"><span>Stock ledgers</span><strong>${economyCount}</strong><small>Read-only shop histories</small></div>
  </div>`;

  // ---- Faction Trust: editable relationships lead the page. ----
  const trustSummary = `<div class="vendor-tier-summary" aria-label="Faction trust summary"><span class="untrusted"><b>${tierCounts.untrusted}</b> untrusted</span><span class="neutral"><b>${tierCounts.neutral}</b> neutral</span><span class="trusted"><b>${tierCounts.trusted}</b> trusted</span></div>`;
  html += `<section class="vendor-page-section vendor-page-section--trust">${vendorSectionHeading('shield', 'Relationships', 'Faction trust', 'Relationships needing attention appear first. Choose a tier, or expand the exact-score editor.', trustSummary)}<div class="vendor-grid">`;
  for (const f of orderedFactions) {
    const tier = trustTier(f.score);
    const enc = encodeURIComponent(f.scope);
    html += entityCard({
      cardClass: `vendor-card vendor-card--${tier}`,
      headingLevel: 4,
      data: { 'faction-scope': f.scope },
      iconHtml: `<span class="vendor-icon">${appIcon('shield')}</span>`,
      title: f.faction,
      titleHtml: ` ${technicalDetails(f.scope, 'Show internal faction scope ID')}`,
      statusHtml: `<span class="vendor-tier ${tier}">${TRUST_TIER_LABEL[tier]}</span>`,
      bodyHtml: `<div class="vendor-current-score"><span>Current score</span><strong>${Number(f.score).toLocaleString()}</strong></div>${trustTrack(f.score)}`,
      footerHtml: `<div class="vendor-tier-actions"><span>Set trust tier</span><div class="vendor-presets">
        <button type="button" class="mini tier-preset untrusted" data-action="set-faction" data-scope="${enc}" data-value="${TRUST_PRESETS.untrusted}">Untrusted</button>
        <button type="button" class="mini tier-preset neutral" data-action="set-faction" data-scope="${enc}" data-value="${TRUST_PRESETS.neutral}">Neutral</button>
        <button type="button" class="mini tier-preset trusted" data-action="set-faction" data-scope="${enc}" data-value="${TRUST_PRESETS.trusted}">Trusted</button>
      </div></div><details class="vendor-exact-score"><summary>Set exact score</summary><div class="vendor-score value-editor-pair">
        <input type="number" class="value-editor" id="vscore-${enc}" value="${f.score}" min="-2147483648" max="2147483647" step="1" aria-label="Trust score for ${esc(f.faction)}">
        <button type="button" class="vendor-set icon-only" data-value-submit data-action="set-faction" data-scope="${enc}" title="Set trust score for ${esc(f.faction)}">${actionIcon('check')}<span class="sr-only">Set score</span></button>
      </div></details>`
    });
  }
  html += '</div></section>';

  // ---- Vendor roster (wiki-canonical), with save-controlled unlocks in place. ----
  html += `<section class="vendor-page-section vendor-page-section--access">${vendorSectionHeading('credits', 'Marketplace', 'Vendor access', 'See what each vendor offers and manage the unlocks that are actually stored in this save.')}<div class="trader-grid">`;
  const roster = [...VENDOR_ROSTER].sort((a, b) =>
    a.faction === b.faction ? a.name.localeCompare(b.name) : a.faction.localeCompare(b.faction));
  for (const v of roster) {
    const faction = factionByScope[v.scope];
    const tier = faction ? TRUST_TIER_LABEL[trustTier(faction.score)] : '';
    let status, statusCls;
    if (v.availability === 'auto') { status = 'Tunnels only'; statusCls = 'auto'; }
    else if (v.availability === 'water') { status = 'Water-gated'; statusCls = 'water'; }
    else if (v.availability === 'flag') {
      const on = traderUnlocked[v.name];
      status = on ? 'Unlocked' : 'Locked';
      statusCls = on ? 'on' : 'off';
    } else { status = 'Available'; statusCls = 'on'; }
    const traderRow = v.availability === 'flag' ? traderRows.find(t => t.key.replace(/^Trader\./, '').replace(/\.Unlocked$/, '') === v.name) : null;
    const footer = traderRow ? `<div class="vendor-unlock-control"><span>Vendor unlock</span><button class="trader-toggle ${traderRow.unlocked ? 'on' : ''}" data-action="toggle-trader" data-key="${encodeURIComponent(traderRow.key)}" aria-pressed="${traderRow.unlocked ? 'true' : 'false'}">${traderRow.unlocked ? actionIcon('unlock') + 'Unlocked' : actionIcon('lock') + 'Locked'}</button></div>` : '';
    html += entityCard({
      compact: true,
      cardClass: `trader-card trader-card--${statusCls}`,
      headingLevel: 4,
      iconHtml: `<span class="trader-icon">${appIcon(VENDOR_ICON[v.name])}</span>`,
      eyebrow: v.faction,
      title: v.name,
      subtitle: tier,
      statusHtml: `<span class="trader-status ${statusCls}">${esc(status)}</span>`,
      bodyHtml: `<p class="vendor-note">${esc(v.note)}</p>`,
      footerHtml: footer
    });
  }
  html += '</div></section>';

  html += renderVendorEconomy(data.economy);
  setRenderedHtml(el, html);
}

async function setFactionScore(encScope, scoreValue) {
  const scope = decodeURIComponent(encScope);
  const score = scoreValue != null ? validateInteger(scoreValue, 'Faction score', { min: -2147483648, max: 2147483647 }) : readIntegerInput(document.getElementById(`vscore-${encScope}`), 'Faction score', { min: -2147483648, max: 2147483647 });
  const result = await api(`/vendors/faction/${encodeURIComponent(scope)}`, {
    method: 'PUT',
    body: JSON.stringify({ score })
  });
  if (!result.success) { setOperationFeedback('vendorsOperationStatus', 'Faction score failed verification.', result, 'error'); return; }
  setOperationFeedback('vendorsOperationStatus', `Faction score set to ${score.toLocaleString()}.`, result, 'success');
  loadVendors();
}

async function toggleTrader(btn, encKey) {
  const key = decodeURIComponent(encKey);
  const label = key.replace(/^Trader\./, '').replace(/\.Unlocked$/, '');
  const currentlyOn = btn && btn.classList.contains('on');
  const unlocked = !(currentlyOn);
  const ok = unlocked
    ? await confirmAction(`Unlock ${label}?`, { title: 'Unlock vendor?', acceptLabel: 'Unlock vendor', icon: 'unlock' })
    : await confirmAction(`Lock ${label}? Their shop becomes unavailable until you unlock it again.`, { title: 'Lock vendor?', acceptLabel: 'Lock vendor', tone: 'danger', icon: 'lock' });
  if (!ok) return;
  const result = await api(`/vendors/trader/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify({ unlocked })
  });
  if (!result.success) { setOperationFeedback('vendorsOperationStatus', 'Trader update failed verification.', result, 'error'); return; }
  setOperationFeedback('vendorsOperationStatus', `Trader ${unlocked ? 'unlocked' : 'locked'}.`, result, 'success');
  loadVendors();
}

// ---- Repair Bench ----

// Friendly labels for faction IFF chips (internal tag -> display).
const IFF_LABELS = {
  IFF_Eurasia_01: { name: 'Eurasian IFF Chip LVL1', faction: 'Eurasia', level: 1 },
  IFF_Eurasia_02: { name: 'Eurasian IFF Chip LVL2', faction: 'Eurasia', level: 2 },
  IFF_Eurasia_03: { name: 'Eurasian IFF Chip LVL3', faction: 'Eurasia', level: 3 },
  IFF_Europa_01: { name: 'Europan IFF Chip LVL1', faction: 'Europa', level: 1 },
  IFF_Europa_02: { name: 'Europan IFF Chip LVL2', faction: 'Europa', level: 2 },
  IFF_Europa_03: { name: 'Europan IFF Chip LVL3', faction: 'Europa', level: 3 },
  IFF_Euruskan_01: { name: 'Euruskan IFF Chip LVL1', faction: 'Euruskan', level: 1 },
  IFF_Euruskan_02: { name: 'Euruskan IFF Chip LVL2', faction: 'Euruskan', level: 2 },
  IFF_Euruskan_03: { name: 'Euruskan IFF Chip LVL3', faction: 'Euruskan', level: 3 }
};

let _repairTimer = null;       // setInterval handle
let _repairData = null;        // last fetched status, for live countdown
let _repairFilter = 'owned';
let _repairQuery = '';

function formatDuration(ms) {
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${h}:${pad(m)}:${pad(s)}`;
}

function formatWhen(iso) {
  return new Date(iso).toLocaleString();
}

function repairJobPanel(state, benchUnlocked, job) {
  const built = benchUnlocked ? '' : `
    <button type="button" class="btn-ghost" data-action="show-page" data-page-target="hub-upgrades">Open Innards</button>`;
  if (state === 'empty') {
    return benchUnlocked
      ? '<h3>Bench available</h3><p>Start your next repair in-game.</p>'
      : `<h3>Bench not built</h3><p>Build the Repair Bench in Innards to start repairs.</p>${built}`;
  }
  const repairing = canSkipTimer(state);
  return `<div class="repair-job-main">
    <div>
      <h3>${repairing ? 'Repair in progress' : 'Repair finished'}</h3>
      <p>${repairing ? 'Collect the weapon in-game once the timer ends.' : 'Collect the repaired weapon in-game to free the bench.'}</p>
    </div>
    ${repairing ? `<div class="repair-job-actions">
      <span class="repair-countdown" id="repairCountdown" role="timer" aria-label="Time remaining">${formatDuration(job.remainingMs)}</span>
      <button type="button" class="btn-ghost" data-action="collect-repair">Skip timer</button>
    </div>` : ''}
  </div>
  ${built ? `<p>Repair Bench upgrade is missing.</p>${built}` : ''}
  <details class="repair-job-details">
    <summary>Job details</summary>
    <dl>
      <div><dt>Weapon</dt><dd>${job.weapon ? esc(job.weapon) : 'Not recorded in the save'}</dd></div>
      <div><dt>${repairing ? 'Finishes at' : 'Finished at'}</dt><dd>${esc(formatWhen(job.completionIso))}</dd></div>
    </dl>
  </details>`;
}

function repairRecipeCard(row) {
  const { rec, iffMeta, materialsReady, missingBroken, missingIff } = row;
  const status = materialsReady ? 'Materials ready' :
    missingBroken ? (missingIff ? 'Need weapon and IFF' : 'Need damaged weapon') : 'Need IFF';
  return entityCard({
    compact: true,
    cardClass: 'repair-card',
    data: { 'repair-status': row.status },
    headingLevel: 4,
    title: rec.product,
    statusHtml: statusBadgeHtml(status, {
      tone: materialsReady ? 'success' : 'warning',
      className: 'repair-availability'
    }),
    bodyHtml: `<dl class="repair-requirements">
      <div><dt>Damaged weapon</dt><dd class="${missingBroken ? 'short' : ''}">${esc(row.haveBrokenQty)} / ${esc(row.needBroken)}</dd></div>
      <div><dt>${esc(iffMeta.name)}</dt><dd class="${missingIff ? 'short' : ''}">${esc(row.haveIffQty)} / ${esc(rec.iffQty)}</dd></div>
    </dl>
    <div class="repair-card-time">Repair time ${recipeTimeHtml(rec.duration)}</div>`
  });
}

function renderRepairStatus(data) {
  _repairData = data;
  const el = document.getElementById('repairStatus');
  const state = benchState(data);
  const benchUnlocked = data.benchUnlocked;
  const benchBusy = state !== 'empty' || !benchUnlocked;
  const iffs = data.iffs || [];
  const iffOpen = el.querySelector('.repair-iff-stock')?.open;
  const jobOpen = el.querySelector('.repair-job-details')?.open;
  const searchFocused = document.activeElement?.id === 'repairRecipeSearch';
  const iffQty = Object.fromEntries(iffs.map(chip => [chip.tag, chip.quantity]));
  const brokenQty = data.destroyed || {};
  const rows = REPAIR_RECIPES.map(rec => {
    const iffMeta = IFF_LABELS[rec.iff] || { name: rec.iff };
    return { rec, iffMeta, ...recipeReadiness(rec, { iffQty, brokenQty }, { benchBusy, iffName: iffMeta.name }) };
  });
  const filters = [
    ['owned', 'On hand', rows.filter(row => row.haveBrokenQty > 0).length],
    ['ready', 'Materials ready', rows.filter(row => row.materialsReady).length],
    ['missing', 'Missing supplies', rows.filter(row => !row.materialsReady).length],
    ['all', 'All recipes', rows.length]
  ];
  const chips = iffs.map(chip => `<div class="iff-card${chip.quantity <= 0 ? ' zero' : ''}"><dt>${esc(IFF_LABELS[chip.tag]?.name || chip.tag)}</dt><dd>${esc(chip.quantity)}</dd></div>`).join('');

  setRenderedHtml(el, `
    <section class="repair-job-panel" data-bench-state="${state}" aria-label="Bench status">
      ${repairJobPanel(state, benchUnlocked, data.repair || {})}
    </section>
    <section class="repair-cards-wrap" aria-labelledby="repairRecipesTitle">
      <h3 id="repairRecipesTitle">Repair recipes</h3>
      <div class="repair-controls">
        <label>Show recipes <select id="repairRecipeFilter">
          ${filters.map(([key, label, count]) => `<option value="${key}"${key === _repairFilter ? ' selected' : ''}>${label} (${count})</option>`).join('')}
        </select></label>
        <label>Search recipes <input type="search" id="repairRecipeSearch" placeholder="Weapon or IFF chip…" value="${esc(_repairQuery)}" autocomplete="off"></label>
      </div>
      <details class="repair-iff-stock"${iffOpen ? ' open' : ''}>
        <summary>IFF chips on hand</summary>
        <dl aria-label="Faction IFF chip inventory">${chips || '<div><dt>IFF chips</dt><dd>0</dd></div>'}</dl>
      </details>
      <p class="repair-result-count" role="status"></p>
      <div class="repair-cards"></div>
    </section>`);

  if (jobOpen && el.querySelector('.repair-job-details')) el.querySelector('.repair-job-details').open = true;
  const search = document.getElementById('repairRecipeSearch');
  if (searchFocused) search.focus({ preventScroll: true });
  const filter = document.getElementById('repairRecipeFilter');
  const list = el.querySelector('.repair-cards');
  const resultCount = el.querySelector('.repair-result-count');
  function updateRecipes() {
    const query = _repairQuery.trim();
    const matches = query ? filterAndRank(rows, query, row => [row.rec.product, row.iffMeta.name, row.rec.productItemId]) : rows;
    const shown = arrangeRecipes(matches, _repairFilter);
    resultCount.textContent = shown.length ? `${shown.length} recipe${shown.length === 1 ? '' : 's'} shown · Quantities on hand / needed` : '';
    const empty = _repairFilter === 'owned' && !query
      ? noMatchesHtml('No damaged weapons on hand', 'Choose All recipes to browse repair requirements.')
      : noMatchesHtml('No recipes match', 'Try another search or recipe filter.');
    setRenderedHtml(list, shown.length ? shown.map(repairRecipeCard).join('') : empty);
  }
  filter.addEventListener('change', () => { _repairFilter = filter.value; updateRecipes(); });
  search.addEventListener('input', () => { _repairQuery = search.value; updateRecipes(); });
  updateRecipes();

  clearInterval(_repairTimer);
  _repairTimer = canSkipTimer(state) ? setInterval(tickRepairCountdown, 1000) : null;
}

function tickRepairCountdown() {
  const cd = document.getElementById('repairCountdown');
  if (!cd || !_repairData || !_repairData.repair) return;
  const remaining = new Date(_repairData.repair.completionIso).getTime() - Date.now();
  if (remaining > 0) {
    cd.textContent = formatDuration(remaining);
    return;
  }
  // The timer ran out while the page was open: move to Finished without a refetch.
  clearInterval(_repairTimer);
  _repairTimer = null;
  _repairData = { ..._repairData, state: 'finished', repair: { ..._repairData.repair, state: 'finished', active: false, ready: true, remainingMs: remaining } };
  renderRepairStatus(_repairData);
}

async function loadRepair({ refresh = false } = {}) {
  const el = document.getElementById('repairStatus');
  if (!refresh) showLoading(el, 4, 'Loading repair bench');
  try {
    const data = await api('/repair');
    renderRepairStatus(data);
  } catch (err) {
    clearInterval(_repairTimer);
    _repairTimer = null;
    setRenderedHtml(el, loadErrorHtml('the repair bench', err));
  }
}

async function collectRepair() {
  if (!await confirmAction('Sets the repair timer to done so the weapon is ready. You still have to collect it in-game to free the bench. This does not change your inventory or weapons.', { title: 'Finish repair now?', acceptLabel: 'Finish now', icon: 'collect' })) return;
  const result = await api('/repair/collect', { method: 'POST' });
  if (!result.success) {
    setOperationFeedback('repairOperationStatus', 'Repair collection failed verification.', result, 'error');
    return;
  }
  setOperationFeedback('repairOperationStatus', 'Repair timer finished. Collect the weapon in-game to free the bench.', result, result.afterIntegrity.passed ? 'success' : 'error');
  await loadRepair({ refresh: true });
}

// EXPERIMENTAL: tell the game a quest's conditions are met (Quests.Status = 2).
// The game then shows the turn-in prompt; you still open the game to hand it in.
async function markQuestReady(questId) {
  if (!await confirmAction('Marks this quest ready to turn in. You still need to open the game to turn it in and get the reward.', { title: 'Mark quest ready?', acceptLabel: 'Mark ready', tone: 'warning', icon: 'check' })) return;
  try {
    const result = await api(`/quests/${questId}/ready`, { method: 'POST' });
    if (!result.success) {
      setOperationFeedback('dashboardOperationStatus', 'Quest update failed verification.', result, 'error');
      return;
    }
    setOperationFeedback('dashboardOperationStatus', `Quest ${questId} is marked ready. Open the game to turn it in.`, result, result.afterIntegrity.passed ? 'success' : 'error');
    loadDashboard();
  } catch (e) {
    setOperationFeedback('dashboardOperationStatus', userMessage(e, 'The quest could not be marked ready.'), e.payload, 'error', e);
  }
}

expose({ loadVendors, setFactionScore, toggleTrader, loadRepair, collectRepair, markQuestReady });

// ---- Settings page ----
// Lets the user optionally override the save directory. Keys are loaded from
// the local application resource and are never accepted by this settings UI.
