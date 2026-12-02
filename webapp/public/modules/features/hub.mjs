import { FW, expose } from '../runtime.mjs';
import { entityCard } from '../card-ui.mjs';
import { statusBadgeHtml } from '../status-ui.mjs';

const { api, esc, appIcon, actionIcon, HUB_UPGRADE_META, HUB_UPGRADE_RECIPES, HUB_UPGRADE_TAGS, HUB_CATEGORY_LABELS, setOperationFeedback, showLoading, setRenderedHtml, confirmAction, filterAndRank, filterSummaryHtml, loadErrorHtml, noMatchesHtml, resetFilterControls } = FW;
function addCanonicalComponents(...args) { return FW.addCanonicalComponents(...args); }

let _hubInventory = {};
let _hubUnlockedTags = new Set();
let _cradleQuestProgress = {};
const CRADLE_GROUP = 'Cognition Cradle';
const CRADLE_QUEST_LABELS = ['Not started', 'In progress', 'Ready to turn in', 'Complete'];

async function loadHubUpgrades() {
  showLoading(document.getElementById('hubUpgradesList'), 8, 'Loading Innards upgrades');
  try {
    const [upgrades, items, questProgress] = await Promise.all([
      api('/hub-upgrades'), api('/inventory'), api('/hub-upgrades/quest-progress')
    ]);
    _hubInventory = Object.fromEntries(items.map(item => [item.name, item.quantity]));
    _cradleQuestProgress = questProgress;
    // PlayerUpgrades also contains GIFT.* cosmetics and unrelated gameplay flags.
    // This page models Innards construction only, so intersect the save rows with
    // the reviewed canonical upgrade tags before rendering or counting them.
    const unlockedTags = new Set(
      upgrades
        .map(upgrade => upgrade.upgradeTag)
        .filter(tag => HUB_UPGRADE_RECIPES[tag])
    );
    renderHubUpgrades(unlockedTags);
  } catch (err) {
    setRenderedHtml(document.getElementById('hubUpgradesList'), loadErrorHtml('Innards upgrades', err));
  }
}

function cradleQuestProgressHtml(questTags) {
  const stages = questTags.map((tag, index) => {
    const state = CRADLE_QUEST_LABELS[_cradleQuestProgress[tag] ?? 0] || 'Unknown';
    return `<span>Pt. ${index + 1} <strong>${state}</strong></span>`;
  });
  return `<p class="hub-quest-progress"><span>A Cost Will Be Paid</span>${stages.join('')}</p>`;
}

// Current unlocked/available/locked status for a tag, independent of search --
// used both for the status filter and to build the searchable rows below.
function hubUpgradeStatus(tag, unlockedTags) {
  const meta = HUB_UPGRADE_META[tag];
  const unlocked = unlockedTags.has(tag);
  const prereqMet = meta.prerequisiteChain.every(required => unlockedTags.has(required));
  return unlocked ? 'unlocked' : (prereqMet ? 'available' : 'locked');
}

function renderHubUpgrades(unlockedTags) {
  _hubUnlockedTags = unlockedTags;
  const el = document.getElementById('hubUpgradesList');
  const byCat = { terminals: [], welfare: [] };
  for (const tag of HUB_UPGRADE_TAGS) {
    const meta = HUB_UPGRADE_META[tag];
    byCat[meta.category].push(tag);
  }

  const query = (document.getElementById('hubSearch')?.value || '').trim();
  const statusFilter = document.getElementById('hubStatusFilter')?.value || '';
  const searchRows = HUB_UPGRADE_TAGS.map(tag => ({ tag, meta: HUB_UPGRADE_META[tag] }));
  const searched = query ? filterAndRank(searchRows, query, r => [r.meta.name, r.meta.group || '', r.meta.desc || '', r.tag]) : searchRows;
  const matchingTags = new Set(searched.map(r => r.tag).filter(tag => !statusFilter || hubUpgradeStatus(tag, unlockedTags) === statusFilter));

  const summaryEl = document.getElementById('hubFilterSummary');
  if (summaryEl) {
    const parts = [];
    if (statusFilter) parts.push(statusFilter);
    if (query) parts.push(`"${query}"`);
    summaryEl.innerHTML = (query || statusFilter) ? filterSummaryHtml(matchingTags.size, parts) : '';
  }

  let html = '<div class="hub-toolbar">' +
    '<span class="hub-bulk-actions" hidden>' +
    `<button data-action="bulk-hub" data-enabled="true">${actionIcon('unlock')}Unlock all known</button> ` +
    `<button class="danger-btn" data-action="bulk-hub" data-enabled="false">${actionIcon('trash')}Clear all</button>` +
    '</span>' +
    '<span class="hub-count" id="hubCount"></span>' +
    '</div>';

  let anyCategoryVisible = false;
  for (const cat of Object.keys(byCat)) {
    if (!byCat[cat].length) continue;
    const catId = `hubcat-${cat}`;
    const groups = {};
    for (const tag of byCat[cat]) {
      const g = HUB_UPGRADE_META[tag].group || 'Other';
      (groups[g] = groups[g] || []).push(tag);
    }
    const catBuilt = Object.values(groups).reduce((n, tags) => n + tags.filter(t => unlockedTags.has(t)).length, 0);
    const catTotal = Object.values(groups).reduce((n, tags) => n + tags.length, 0);
    let catBodyHtml = '';
    let catHasVisible = false;
     for (const [group, tags] of Object.entries(groups)) {
        const visibleTags = tags.filter(t => matchingTags.has(t))
          .sort((a, b) => HUB_UPGRADE_META[a].prerequisiteChain.length - HUB_UPGRADE_META[b].prerequisiteChain.length);
        if (!visibleTags.length) continue;
        catHasVisible = true;
        const groupBuilt = tags.filter(t => unlockedTags.has(t)).length;
        const groupTotal = tags.length;
        const isCradle = group === CRADLE_GROUP;
        const questProgress = isCradle ? cradleQuestProgressHtml(HUB_UPGRADE_META[tags[0]].questUpgradeTags) : '';
        const progress = `<span class="hub-group-progress ${groupBuilt === groupTotal ? 'complete' : ''}">${groupBuilt} / ${groupTotal} built</span>`;
        catBodyHtml += `<section class="hub-group" aria-label="${esc(group)}">
          <h4 class="hub-group-heading"><span class="hub-group-title">${esc(group)}</span>${progress}</h4>
          ${questProgress}
          <div class="hub-cards">`;
        for (const tag of visibleTags) {
          const meta = HUB_UPGRADE_META[tag];
          const unlocked = unlockedTags.has(tag);
          const permanent = !!meta.permanent;
          const prereqMet = meta.prerequisiteChain.every(required => unlockedTags.has(required));
          const prerequisites = meta.prerequisiteChain.map(required =>
            `<div class="hub-prereq ${unlockedTags.has(required) ? '' : 'unmet'}">Requires: ${esc(HUB_UPGRADE_META[required].name)}${unlockedTags.has(required) ? ' ✓' : ' ✗'}</div>`
          ).join('');
          const questGate = !isCradle && meta.questUpgradeTags.length
            ? `<div class="hub-prereq hub-quest-gate">Quest-gated: ${esc(meta.questUpgradeTags.join(', '))}</div>`
            : '';
          const water = meta.water;
          const credits = meta.credits;
          const time = meta.time;
          const reqs = Array.isArray(meta.reqs) ? meta.reqs : [];
          const reqRows = reqs.map(r => {
            const owned = r.itemId && r.writable ? (_hubInventory[r.itemId] || 0) : null;
            const missing = owned == null ? null : Math.max(0, r.qty - owned);
            const status = owned == null ? '<span class="recipe-unverified">not safely writable</span>' : (missing ? '<span class="recipe-missing">missing ' + missing + '</span>' : '<span class="recipe-enough">ready</span>');
            return `<li><span>${r.qty}× ${esc(r.item)}</span><span>${owned == null ? 'holding unknown' : 'have ' + owned} · ${status}</span></li>`;
          }).join('');
          const addableMissing = reqs.filter(r => r.writable && r.itemId && Math.max(0, r.qty - (_hubInventory[r.itemId] || 0)) > 0).length;
          const metaChips = [
            water ? `<span class="hub-meta-chip hub-meta-water" title="Water cost">${appIcon('water')}${esc(water)} days water</span>` : '',
            (credits && credits > 0) ? `<span class="hub-meta-chip" title="Credit cost">${appIcon('credits')}${credits.toLocaleString()} CR</span>` : '',
            time ? `<span class="hub-meta-chip" title="Build time">${appIcon('time')}${esc(time)}</span>` : ''
          ].filter(Boolean).join('');
          const metaRow = metaChips ? `<div class="hub-meta-row">${metaChips}</div>` : '';
          const reqBlock = reqs.length
            ? `<details class="hub-reqs"><summary>Required materials (${reqs.length})</summary><ul>${reqRows}</ul></details>`
            : '';
          const canUnlock = !unlocked && prereqMet && !permanent;
          const blockingDependentTag = unlocked ? findDependentTags(tag).find(t => unlockedTags.has(t)) : null;
          const blockingDependentName = blockingDependentTag ? (HUB_UPGRADE_META[blockingDependentTag]?.name || blockingDependentTag) : '';
          const canRemove = unlocked && !blockingDependentTag && !permanent;
          const status = unlocked ? 'unlocked' : (prereqMet ? 'available' : 'locked');
          const statusLabel = unlocked ? 'Unlocked' : (prereqMet ? (isCradle ? 'No build recorded' : 'Available to unlock') : 'Locked — needs prerequisite');
          const canAddMaterials = !unlocked && prereqMet && !permanent && addableMissing > 0;
          let actions;
          if (permanent) {
            actions = `<button disabled class="hub-btn perm-btn" title="Permanent unlock — cannot be changed or removed">Permanent</button>
              <p class="hub-action-help">DLC gift. Fixed in the save.</p>`;
          } else if (unlocked) {
            actions = `<button class="hub-btn lock-btn" ${canRemove ? '' : 'disabled'} data-action="toggle-upgrade" data-tag="${esc(tag)}" data-enabled="false"${blockingDependentTag ? ` title="Remove ${esc(blockingDependentName)} first"` : ''}>${actionIcon('lock')}Remove</button>
              <p class="hub-action-help">Deletes the upgrade row from the save.</p>`;
          } else {
            const materialsHelp = !prereqMet ? 'Build the required upgrades first.' : (reqs.length ? (addableMissing ? 'Adds the missing materials to your inventory. You still pay water and credits in-game.' : 'Required materials are already on hand.') : 'No materials listed for this upgrade.');
            actions = `<button class="hub-btn unlock-btn" ${canUnlock ? '' : 'disabled'} data-action="toggle-upgrade" data-tag="${esc(tag)}" data-enabled="true">${actionIcon('unlock')}Grant (free)</button>
              <p class="hub-action-help">Writes the upgrade straight into the save. No water, credits or materials are spent.</p>
              <button type="button" class="hub-btn btn-ghost materials-btn" ${canAddMaterials ? '' : 'disabled'} data-action="add-upgrade-materials" data-tag="${esc(tag)}">${actionIcon('add')}Add materials to build in-game</button>
              <p class="hub-action-help">${materialsHelp}</p>`;
          }
          catBodyHtml += entityCard({
            cardClass: `hub-card ${status} ${permanent ? 'perm' : ''}`,
            data: { 'upgrade-tag': tag },
            headingLevel: 5,
            iconHtml: `<span class="hub-icon">${appIcon(meta.icon)}</span>`,
            title: meta.name,
            statusHtml: statusBadgeHtml(statusLabel, {
              tone: status === 'unlocked' ? 'success' : status === 'available' ? 'info' : 'danger',
              className: `hub-pill ${status}`
            }),
            bodyHtml: `<div class="hub-desc">${esc(meta.desc || '')}</div>
            ${metaRow}
            ${prerequisites}
            ${questGate}
            ${blockingDependentTag ? `<div class="hub-prereq unmet">Blocks removal: ${esc(blockingDependentName)} is still unlocked</div>` : ''}
            ${reqBlock}`,
            footerHtml: actions
          });
        }
        catBodyHtml += '</div></section>';
      }
    if (!catHasVisible) continue;
    anyCategoryVisible = true;
    html += `<section class="hub-section" aria-label="${esc(HUB_CATEGORY_LABELS[cat])}">
      <h3 class="hub-category-heading"><button type="button" class="hub-cat collapsible" data-action="toggle-section" data-target="${catId}" aria-expanded="true" aria-controls="${catId}"><span class="hub-cat-title">${esc(HUB_CATEGORY_LABELS[cat])}</span><span class="hub-cat-count">${catBuilt} / ${catTotal} built</span><span class="hub-chevron" aria-hidden="true">▾</span></button></h3>
      <div class="hub-section-body" id="${catId}">${catBodyHtml}</div></section>`;
   }

  if (!anyCategoryVisible) {
    html += noMatchesHtml('No upgrades match these filters', 'Try a different search or status.');
  }

  setRenderedHtml(el, html);
  updateHubCount(unlockedTags);
}

function filterHubUpgrades() {
  renderHubUpgrades(_hubUnlockedTags);
}

function clearHubFilters() {
  resetFilterControls({ hubSearch: '', hubStatusFilter: '' }, { focusId: 'hubSearch' });
  filterHubUpgrades();
}

// A downstream upgrade blocks removal even if intermediate rows are missing.
function findDependentTags(tag) {
  return HUB_UPGRADE_TAGS.filter(candidate => HUB_UPGRADE_META[candidate].prerequisiteChain.includes(tag));
}

function toggleSection(id, control) {
  const body = document.getElementById(id);
  if (!body) return;
  const header = control || body.previousElementSibling;
  const collapsed = body.classList.toggle('collapsed');
  if (header) header.classList.toggle('collapsed', collapsed);
  if (header) header.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}

async function confirmBulkHub(unlockAll) {
  const msg = unlockAll
    ? 'Unlocks every known Innards upgrade, replacing what you have now.'
    : "Removes every Innards upgrade you've unlocked. Restore a backup to undo this.";
  const options = unlockAll
    ? { title: 'Unlock all upgrades?', acceptLabel: 'Unlock all', tone: 'warning', icon: 'unlock' }
    : { title: 'Remove all upgrades?', acceptLabel: 'Remove all', tone: 'danger', icon: 'trash' };
  if (await confirmAction(msg, options)) await setHubUpgrades(unlockAll ? HUB_UPGRADE_TAGS : []);
}

function updateHubCount(unlockedTags) {
  const total = HUB_UPGRADE_TAGS.length;
  const on = HUB_UPGRADE_TAGS.filter(t => unlockedTags.has(t)).length;
  const c = document.getElementById('hubCount');
  if (c) c.textContent = `${on} / ${total} known upgrades unlocked`;
}

async function setHubUpgrades(tags) {
  const result = await api('/hub-upgrades', {
    method: 'POST',
    body: JSON.stringify({ tags })
  });
  setOperationFeedback('hubOperationStatus', 'Innards upgrades updated.', result, result.afterIntegrity.passed ? 'success' : 'error');
  loadHubUpgrades();
}

// Unlock or lock a single upgrade. Reads the current unlocked set, then
// adds or removes just this tag before POSTing the full set back.
// Only includes managed upgrade tags (GIFT.* cosmetics are preserved but not sent).
async function toggleHubUpgrade(tag, unlock) {
  const name = HUB_UPGRADE_META[tag]?.name || tag;
  const msg = unlock ? `Unlocks ${name}.` : `Removes ${name}. Restore a backup to undo this.`;
  const options = unlock
    ? { title: 'Unlock upgrade?', acceptLabel: 'Unlock upgrade', tone: 'warning', icon: 'unlock' }
    : { title: 'Remove upgrade?', acceptLabel: 'Remove upgrade', tone: 'danger', icon: 'trash' };
  if (!await confirmAction(msg, options)) return;
  const upgrades = await api('/hub-upgrades');
  const tags = upgrades
    .map(u => u.upgradeTag)
    .filter(t => HUB_UPGRADE_RECIPES[t]);
  const has = tags.includes(tag);
  if (unlock && !has) tags.push(tag);
  if (!unlock && has) {
    const i = tags.indexOf(tag);
    tags.splice(i, 1);
  }
  const result = await api('/hub-upgrades', {
    method: 'POST',
    body: JSON.stringify({ tags })
  });
  setOperationFeedback('hubOperationStatus', `${unlock ? 'Unlocked' : 'Removed'} ${HUB_UPGRADE_META[tag]?.name || tag}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  await loadHubUpgrades();
}

async function addUpgradeMaterials(tag, button) {
  const recipe = HUB_UPGRADE_RECIPES[tag];
  if (!recipe) throw new Error('Upgrade recipe is unavailable.');
  const components = recipe.components.map(component => ({
    ...component,
    total: component.quantity,
    owned: component.itemId ? (_hubInventory[component.itemId] || 0) : null,
    missing: component.itemId ? Math.max(0, component.quantity - (_hubInventory[component.itemId] || 0)) : null
  }));
  const status = document.getElementById('hubCount');
  await addCanonicalComponents(components, _hubInventory, 'missing', status, [button]);
  // Re-render from the already-updated in-memory inventory instead of calling
  // loadHubUpgrades(): that would flash skeleton loaders and refetch the save.
  // addCanonicalComponents already refreshed _hubInventory, and adding materials
  // does not change which upgrades are unlocked, so reuse the cached tag set.
  renderHubUpgrades(_hubUnlockedTags);
}

expose({ loadHubUpgrades, confirmBulkHub, toggleSection, toggleHubUpgrade, addUpgradeMaterials, filterHubUpgrades, clearHubFilters });

// Friendly weapon metadata: scope suffix (after 'Scope.Weapon.') -> {name, cat}.
// Categories use the wiki's weapon classes. Gunhead-specific variants are
// tagged with their own category so they stay visually distinct.
