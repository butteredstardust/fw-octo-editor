import { FW, expose } from '../runtime.mjs';
import { lifetimeSummaryHtml } from './lifetime-summary.mjs';
import { characterSpeedLabel } from '../game-data.mjs';

const { api, esc, technicalDetails, appIcon, actionIcon, readIntegerInput, setLocalBusy, setOperationFeedback, showLoading, setRenderedHtml, showToast, receiptHtml, CHARACTER_META, prestigeBonus, PRESTIGE_XP_CAP, WEAPON_META, userMessage, errorDetailHtml, loadErrorHtml, emptyStateHtml } = FW;
function describeItem(...args) { return FW.describeItem(...args); }
function loadCatalog(...args) { return FW.loadCatalog(...args); }

function loadoutWeaponName(tag) {
  if (!tag) return null;
  const m = WEAPON_META[tag];
  return m ? { name: m.name, cat: m.cat } : { name: describeItem(tag).wiki, cat: 'Weapon' };
}

// Render one weapon slot object (from /api/dashboard loadout: {weapon, nickname,
// attachments[]}). Shows the friendly name, internal tag + category, optional
// nickname, and the attached parts list.
function renderLoadoutWeapon(slot, slotLabel) {
  if (!slot || !slot.weapon) return `<span class="dash-empty">—</span>`;
  const info = loadoutWeaponName(slot.weapon);
  let html = `<span class="dash-wname" title="${esc(slot.weapon)}">${esc(info.name)}</span>${technicalDetails(slot.weapon, 'Show weapon technical ID')} <span class="dash-wtag">${esc(info.cat)}</span>`;
  if (slot.nickname) html += ` <span class="dash-wnick">“${esc(slot.nickname)}”</span>`;
  if (slot.attachments && slot.attachments.length) {
    const parts = slot.attachments.map(a => {
      const m = WEAPON_META[a.item];
      const label = m ? m.name : describeItem(a.item).wiki;
      const cat = (a.category || '').replace('ECustomizationType::', '');
      return `<span class="dash-att" title="${esc(a.item)}">${esc(label)}${technicalDetails(a.item, 'Show attachment technical ID')}<small>${esc(cat)}${a.index != null ? ' #' + Number(a.index) : ''}</small></span>`;
    }).join('');
    html += `<details class="dash-attachments-disclosure"><summary>${slot.attachments.length} attachment${slot.attachments.length === 1 ? '' : 's'}</summary><div class="dash-attachments">${parts}</div></details>`;
  }
  return html;
}

function renderDashCharacter(character, loadout) {
  const el = document.getElementById('dashCharacter');
  if (!character) {
    setRenderedHtml(el, '<p class="char-blurb">No selected character found in save (SelectedCharacterTag missing).</p>');
    return;
  }
  const meta = CHARACTER_META[character.tag] || { name: character.shortName, icon: '🔹', health: '?', walk: '?', sprint: '?' };
  const lvl = parseInt(character.level, 10) || 0;
  const bonus = prestigeBonus(lvl);
  const totalHealth = (typeof meta.health === 'number') ? meta.health + bonus.health : '?';
  const xpCap = PRESTIGE_XP_CAP[lvl] != null ? PRESTIGE_XP_CAP[lvl] : null;
  const xpPct = (xpCap && character.xp != null) ? Math.min(100, Math.round((character.xp / xpCap) * 100)) : null;

  const rig = loadout && loadout.rig
    ? `<span class="dash-wname">${esc(loadout.rig)}</span>${loadout.rigRow ? technicalDetails(loadout.rigRow, 'Show rig technical ID') : ''}`
    : '<span class="dash-empty">None equipped</span>';

  setRenderedHtml(el, `
    <div class="dash-char-head">
        <span class="dash-char-icon">${appIcon(meta.icon)}</span>
      <div>
        <div class="dash-char-name">${esc(character.shortName)} <span class="char-active-badge">Active</span></div>
        <div class="dash-char-tag">${technicalDetails(character.tag, 'Show character technical ID')}</div>
      </div>
    </div>
    <div class="char-hp">
      <div class="char-hp-total">${bonus.health && typeof totalHealth === 'number' ? '&asymp;' : ''}${totalHealth}<span class="char-hp-unit"> HP</span></div>
      <div class="char-hp-breakdown">base ${meta.health}${bonus.health ? ` + <span class="pos" title="Approximate: the game also adds an unmodelled health modifier per prestige level">&asymp;${bonus.health} prestige</span>` : ''}</div>
    </div>
    <div class="dash-stats">
      <div><span class="k">Prestige Level</span><span class="v">${lvl}</span></div>
      <div class="stat-speed"><span class="k">Speed</span><span class="v" title="Walk is measured (wiki); max sprint is the game's cap from the game files">${characterSpeedLabel(meta)}</span></div>
      <div class="char-xp-row" style="grid-column: 1 / -1">
        <span class="k">Character XP</span>
        <span class="v">${character.xp != null ? character.xp.toLocaleString() : 0}${xpCap != null ? ` <small>/ ${xpCap.toLocaleString()} cap</small>` : ''}</span>
        ${xpPct != null ? `<span class="char-xp-bar"><span class="char-xp-fill" style="width:${xpPct}%"></span></span>` : ''}
      </div>
    </div>
    <div class="dash-loadout">
      <div class="dash-loadout-row"><span class="dash-slot">Primary</span><div class="dash-slot-body">${renderLoadoutWeapon(loadout && loadout.primary, 'Primary')}</div></div>
      <div class="dash-loadout-row"><span class="dash-slot">Secondary</span><div class="dash-slot-body">${renderLoadoutWeapon(loadout && loadout.secondary, 'Secondary')}</div></div>
      <div class="dash-loadout-row"><span class="dash-slot">Rig Build</span><div class="dash-slot-body">${rig}</div></div>
    </div>`);
}

// Best-effort wiki-sourced quest detail (faction/location/objectives/rewards),
// resolved server-side in saveService.js's questFriendlyData(). Most save
// quest tags don't have a reviewed mapping yet, so q.wiki is null more often
// than not -- that's expected, not a bug (see data/quest-map-overrides.json).
function questWikiDisclosure(wiki) {
  if (!wiki) return '';
  const meta = [wiki.faction, wiki.location, wiki.taskType].filter(Boolean).map(esc).join(' · ');
  const objectives = wiki.objectives.length ? `<ul class="dash-quest-objectives">${wiki.objectives.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : '';
  const rewards = wiki.rewards.length ? `<div class="dash-quest-rewards">${wiki.rewards.map(r => `<span class="dash-quest-reward">${esc(r.item)}${r.quantity ? ` ×${r.quantity.toLocaleString()}` : ''}</span>`).join('')}</div>` : '';
  return `<details class="dash-quest-disclosure"><summary title="Wiki-sourced quest details">Details</summary>${meta ? `<div class="dash-quest-meta">${meta}</div>` : ''}${objectives}${rewards}</details>`;
}

function renderDashQuests(quests) {
  const el = document.getElementById('dashQuests');
  if (!quests || !quests.length) {
    setRenderedHtml(el, emptyStateHtml('No quests found', 'Your save has no tracked quests right now.'));
    return;
  }
  const complete = quests.filter(q => q.state === 'complete').length;
  const ready = quests.filter(q => q.state === 'ready').length;
  const inProgress = quests.filter(q => q.state === 'in_progress').length;
  const notStarted = quests.filter(q => q.state === 'not_started').length;
  // Active = not yet turned in (ready + in progress + not started).
  const active = quests.filter(q => q.state === 'ready' || q.state === 'in_progress');

  let html = `<div class="dash-quest-summary">
    <span class="dash-badge complete">${complete} Complete</span>
    <span class="dash-badge ready">${ready} Ready to Turn In</span>
    <span class="dash-badge inprog">${inProgress} In Progress</span>
    <span class="dash-badge notstart">${notStarted} Not Started</span>
  </div>`;

  if (active.length) {
    html += '<div class="dash-quest-list">';
    // Order: ready (most urgent) first, then in progress, then not started.
    const order = { ready: 0, in_progress: 1, not_started: 2 };
    const sorted = [...active].sort((a, b) => order[a.state] - order[b.state]);
    for (const q of sorted.slice(0, 5)) {
      const cls = q.state === 'ready' ? 'ready' : q.state === 'in_progress' ? 'inprog' : 'notstart';
      const statusTxt = q.state === 'ready' ? 'Ready to Turn In' : q.state === 'in_progress' ? 'In Progress' : 'Not Started';
      let detail = '';
      if (q.state === 'in_progress') {
        const done = q.steps.filter(s => s.value > 0).length;
        const total = q.steps.length;
      const progress = Number(q.progress) || 0;
      const prog = progress > 0 ? ` · progress ${progress.toLocaleString()}` : '';
        if (total > 0) detail = `<span class="dash-quest-sub">${done}/${total} objectives${prog}</span>`;
        else if (progress > 0) detail = `<span class="dash-quest-sub">progress ${progress.toLocaleString()}</span>`;
      } else if (q.state === 'ready') {
        detail = `<span class="dash-quest-sub">all conditions met</span>`;
      }
      // Only in-progress quests can be marked ready (experimental).
      const action = q.state === 'in_progress'
        ? `<button class="dash-quest-btn" data-action="quest-ready" data-id="${esc(q.id)}">${actionIcon('check')}Mark Ready to Turn In</button>`
        : '';
      html += `<div class="dash-quest-row ${cls}"><span class="dash-quest-status">${statusTxt}</span><span class="dash-quest-name">${esc(q.name)}${technicalDetails(q.tag, 'Show internal quest tag')}${detail}</span>${questWikiDisclosure(q.wiki)}${action}</div>`;
    }
    html += '</div>';
    if (sorted.length > 5) {
      html += `<details class="dash-quest-more"><summary>Show all ${sorted.length} actionable quests</summary><div class="dash-quest-list">`;
      for (const q of sorted.slice(5)) html += `<div class="dash-quest-row ${q.state === 'ready' ? 'ready' : 'inprog'}"><span class="dash-quest-status">${q.state === 'ready' ? 'Ready to Turn In' : 'In Progress'}</span><span class="dash-quest-name">${esc(q.name)}</span>${questWikiDisclosure(q.wiki)}</div>`;
      html += '</div></details>';
    }
  } else {
    html += '<p class="char-blurb">All quests complete.</p>';
  }
  setRenderedHtml(el, html);
}

function renderDashInventory(inventory) {
  const el = document.getElementById('dashInventory');
  if (!inventory || !inventory.length) {
    setRenderedHtml(el, emptyStateHtml('Inventory is empty', 'Add an item to get started.', {
      actionHtml: `<button type="button" class="mini" data-action="show-page" data-page-target="add-items">${actionIcon('add')}Open Add items</button>`
    }));
    return;
  }
  const total = inventory.reduce((a, i) => a + i.quantity, 0);
  const categories = new Map();
  for (const item of inventory) {
    const category = describeItem(item.name).cat || 'Other';
    const current = categories.get(category) || { types: 0, units: 0 };
    current.types += 1;
    current.units += Number(item.quantity) || 0;
    categories.set(category, current);
  }
  const categoryRows = [...categories.entries()].sort((a, b) => b[1].units - a[1].units).slice(0, 5);
  const mix = categoryRows.map(([category, values]) => {
    const width = total > 0 ? Math.max(2, Math.min(100, values.units / total * 100)) : 0;
    return `<div class="inventory-mix-row">
      <span class="inventory-mix-name">${esc(category)}</span>
      <span class="inventory-mix-track" aria-hidden="true"><span style="width:${width.toFixed(1)}%"></span></span>
      <span class="inventory-mix-value">${values.units.toLocaleString()} <small>units · ${values.types} ${values.types === 1 ? 'type' : 'types'}</small></span>
    </div>`;
  }).join('');
  setRenderedHtml(el, `<div class="overview-metric-grid inventory-overview-metrics">
      <div class="overview-metric"><span>Item types</span><strong>${inventory.length.toLocaleString()}</strong><small>Distinct inventory entries</small></div>
      <div class="overview-metric"><span>Total units</span><strong>${total.toLocaleString()}</strong><small>Across every item stack</small></div>
    </div>
    <div class="inventory-overview-body">
      <div class="inventory-mix"><div class="overview-subhead"><h3>Largest categories</h3><span>by total units</span></div>${mix}</div>
      <div class="inventory-overview-actions"><button class="shortcut overview-primary-action" data-action="show-page" data-page-target="inventory">${actionIcon('arrowRight')}Manage inventory</button><button class="btn-ghost" data-action="show-page" data-page-target="add-items">${actionIcon('add')}Add items</button></div>
    </div>`);
}

// Kept local to this module: ES modules do not share vendor-page helpers.
// The overview uses the same three-stage display without depending on the
// Vendors page having loaded first.
const TRUST_PRESETS = {
  untrusted: -1000,
  trusted: 239000
};

const TRUST_TIER_LABEL = {
  untrusted: 'Untrusted (I)',
  neutral: 'Neutral (II)',
  trusted: 'Trusted (III)'
};

function trustTier(score) {
  if (score >= 150000) return 'trusted';
  if (score >= 0) return 'neutral';
  return 'untrusted';
}

function trustProgress(score) {
  const n = Number(score) || 0;
  if (n < 0) return Math.max(0, Math.min(33, ((n - TRUST_PRESETS.untrusted) / -TRUST_PRESETS.untrusted) * 33));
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
function renderDashFactionTrust(factions) {
  const el = document.getElementById('dashFactionTrust');
  if (!factions || !factions.length) {
    setRenderedHtml(el, emptyStateHtml('No faction scores found'));
    return;
  }
  const tierOrder = { untrusted: 0, neutral: 1, trusted: 2 };
  const ordered = [...factions].sort((a, b) => tierOrder[trustTier(a.score)] - tierOrder[trustTier(b.score)] || Number(a.score) - Number(b.score));
  const counts = ordered.reduce((result, faction) => {
    result[trustTier(faction.score)] += 1;
    return result;
  }, { untrusted: 0, neutral: 0, trusted: 0 });
  const summary = ['untrusted', 'neutral', 'trusted'].map(tier => `<span class="trust-summary-item trust-summary-item--${tier}"><b>${counts[tier]}</b> ${tier}</span>`).join('');
  setRenderedHtml(el, `<div class="overview-trust-summary" aria-label="Faction trust summary">${summary}</div><div class="overview-trust-grid">${ordered.map(f => {
    const tier = trustTier(f.score);
    return `<article class="overview-trust-card overview-trust-card--${tier}">
    <span class="overview-trust-monogram" aria-hidden="true">${esc(String(f.faction || '?').trim().charAt(0).toUpperCase() || '?')}</span>
    <div class="overview-trust-content"><div class="overview-trust-meta"><span class="overview-trust-name">${esc(f.faction)}</span><span class="overview-trust-tier">${esc(TRUST_TIER_LABEL[tier])}</span></div>
    ${trustTrack(f.score)}
    <span class="overview-trust-score">Score ${Number(f.score).toLocaleString()}</span></div>
  </article>`; }).join('')}</div>`);
}

// Resource cards: Water + Credits (Currencies table), the three drones, and
// the nine Codex variants (all TempInventory items; Drones/Codex reuse the
// inventory update/add endpoints). Codex items are the highest-value loot
// in the game (boss-drop crafting/quest materials -- see
// https://theforeverwinter.wiki.gg/wiki/Codex), not a lore/collectible
// system, so they're presented the same way as any other trackable
// resource. All nine the wiki documents are listed: each is a distinct
// DataTable row in items.canonical.json, named after the boss that drops it.
//
// Water and Credits keep the full card -- they're the two values most often
// edited, and their magnitudes are worth the space. Drones and codexes are
// small fixed sets of like-for-like counters, so they render as compact rows
// where the name, the count and the editor sit on one line: nine full-height
// codex cards pushed everything below them off the first screen.
const RESOURCE_DEFS = [
  { id: 'WaterBarrels', kind: 'currency', label: 'Water', icon: '💧', cat: 'Resource', group: 'primary' },
  { id: 'TestCurrency', kind: 'currency', label: 'Credits', icon: '💰', cat: 'Credits', group: 'primary' },
  { id: 'Drone_FastTravel', kind: 'inventory', label: 'Fast Travel', icon: '🚁', cat: 'Utility Drone', group: 'drones' },
  { id: 'Drone_Construction', kind: 'inventory', label: 'Construction', icon: '🔧', cat: 'Utility Drone', group: 'drones' },
  { id: 'Drone_Recovery', kind: 'inventory', label: 'Recovery', icon: '🛰️', cat: 'Utility Drone', group: 'drones' },
  { id: 'Codex.RatKing', kind: 'inventory', label: 'Rat King', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.MediumMech', kind: 'inventory', label: 'Medium Mech', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.Grabber', kind: 'inventory', label: 'Grabber', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'CodexShieldOfficer', kind: 'inventory', label: 'Shield Officer', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.MotherCourage', kind: 'inventory', label: 'Mother Courage', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.Opal', kind: 'inventory', label: 'Opal', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.Orga', kind: 'inventory', label: 'Orga', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'Codex.Toothy', kind: 'inventory', label: 'Toothy', icon: '📖', cat: 'Codex', group: 'codex' },
  { id: 'CodexMeatMan', kind: 'inventory', label: 'Kotleta', icon: '📖', cat: 'Codex', group: 'codex' }
];

const RESOURCE_GROUPS = [
  { key: 'primary', className: 'resource-primary' },
  { key: 'drones', className: 'resource-compact', title: 'Utility drones' },
  { key: 'codex', className: 'resource-compact', title: 'Codexes', hint: 'One per boss — the rarest loot in the game.' }
];

// The editor is identical for every resource; only the surrounding card
// changes between the full and compact presentations. The compact rows drop
// the category off the visible name to stay on one line, so the accessible
// name puts it back -- "Rat King" alone doesn't say what is being edited.
function resourceEditor(def, owned, accessibleName) {
  return `<div class="res-controls value-editor-pair">
      <input type="number" class="res-input value-editor" id="res-${def.id}" placeholder="qty" min="0" max="2147483647" step="1" aria-label="New quantity for ${esc(accessibleName)}">
      ${def.kind === 'currency' || owned ? `<button type="button" class="res-set icon-only" data-value-submit data-action="set-resource" data-id="${esc(def.id)}" data-kind="${esc(def.kind)}" title="Set ${esc(accessibleName)} quantity">${actionIcon('check')}<span class="sr-only">Set ${esc(accessibleName)}</span></button>` : ''}
      ${def.kind === 'inventory' && !owned ? `<button type="button" class="res-add icon-only" data-value-submit data-action="add-resource" data-id="${esc(def.id)}" title="Add ${esc(accessibleName)}">${actionIcon('add')}<span class="sr-only">Add ${esc(accessibleName)}</span></button>` : ''}
    </div>`;
}

function resourceCard(def, current, owned) {
  return `<div class="res-card ${def.kind === 'currency' ? 'metric' : 'utility'}">
      <div class="res-head">
        <span class="res-icon">${appIcon(def.icon)}</span>
        <span class="res-name">${esc(def.label)}</span>
        <span class="res-cat">${esc(def.cat)}</span>
      </div>
      <output class="res-value" id="resvalue-${def.id}">${Number(current).toLocaleString()}</output>
      ${resourceEditor(def, owned, def.label)}
      <div class="res-msg" id="resmsg-${def.id}" role="status" aria-live="polite"></div>
    </div>`;
}

function resourceRow(def, current, owned) {
  return `<div class="res-row ${owned || def.kind === 'currency' ? '' : 'is-absent'}">
      <span class="res-row__icon">${appIcon(def.icon)}</span>
      <span class="res-row__name" title="${esc(def.label)} ${esc(def.cat)}">${esc(def.label)}</span>
      <output class="res-row__value" id="resvalue-${def.id}">${Number(current).toLocaleString()}</output>
      ${resourceEditor(def, owned, `${def.label} ${def.cat}`)}
      <div class="res-msg" id="resmsg-${def.id}" role="status" aria-live="polite"></div>
    </div>`;
}

function renderDashResources(dash) {
  const el = document.getElementById('dashResources');
  const currencies = (dash && dash.currencies) || {};
  const invByName = {};
  if (dash && dash.inventory) {
    for (const i of dash.inventory) invByName[i.name] = i.quantity;
  }
  const valueOf = def => (def.kind === 'currency'
    ? (currencies[def.id] != null ? currencies[def.id] : 0)
    : (invByName[def.id] != null ? invByName[def.id] : 0));

  const html = RESOURCE_GROUPS.map(group => {
    const defs = RESOURCE_DEFS.filter(def => def.group === group.key);
    if (!defs.length) return '';
    const cells = defs.map(def => {
      const owned = def.kind === 'inventory' && invByName[def.id] != null;
      return group.key === 'primary' ? resourceCard(def, valueOf(def), owned) : resourceRow(def, valueOf(def), owned);
    }).join('');
    const heading = group.title
      ? `<div class="resource-group__head"><h3 class="resource-group__title">${esc(group.title)}</h3>${group.hint ? `<p class="resource-group__hint">${esc(group.hint)}</p>` : ''}</div>`
      : '';
    return `<section class="resource-group">${heading}<div class="${group.className}">${cells}</div></section>`;
  }).join('');
  setRenderedHtml(el, html);
}

async function setResource(id, kind) {
  const def = RESOURCE_DEFS.find(d => d.id === id);
  const input = document.getElementById('res-' + id);
  const msg = document.getElementById('resmsg-' + id);
  let qty;
  try { qty = readIntegerInput(input, 'Quantity', { min: 0, max: 2147483647 }); } catch (error) {
    msg.className = 'res-msg err';
    msg.textContent = error.message;
    return;
  }
  msg.className = 'res-msg';
  msg.textContent = 'Saving…';
  try {
    const result = kind === 'currency'
      ? await api('/currencies/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ amount: qty }) })
      : await api('/inventory/update', { method: 'POST', body: JSON.stringify({ itemId: id, quantity: qty }) });
    if (!result.afterIntegrity || !result.afterIntegrity.passed) throw new Error('integrity check failed');
    msg.className = 'res-msg ok';
    msg.innerHTML = `Set to ${qty.toLocaleString()}.${receiptHtml(result)}`;
    document.getElementById('resvalue-' + id).textContent = qty.toLocaleString();
    input.value = '';
    showToast(`${def ? def.label : id} set to ${qty.toLocaleString()}.`);
  } catch (err) {
    msg.className = 'res-msg err';
    msg.innerHTML = errorDetailHtml(err, 'This value could not be saved.');
    showToast(`Could not set ${def ? def.label : id}: ${userMessage(err, 'see the error for details')}`, 'error');
  }
}

async function addResource(id) {
  const def = RESOURCE_DEFS.find(d => d.id === id);
  const input = document.getElementById('res-' + id);
  const msg = document.getElementById('resmsg-' + id);
  let qty;
  try { qty = input.value === '' ? 1 : readIntegerInput(input, 'Quantity', { min: 1, max: 2147483647 }); } catch (error) { msg.className = 'res-msg err'; msg.textContent = error.message; return; }
  msg.className = 'res-msg';
  msg.textContent = 'Adding…';
  try {
    // /inventory/add appends a new row when the resource is absent and
    // INCREMENTS the existing row when it is already present, so added: false
    // still means the quantity went up by qty. It is not a failure signal and
    // must not be followed by an absolute /inventory/update — that used to
    // overwrite the whole stack with qty (add 5 to a stack of 100 left you
    // with 5). The receipt's quantity is the authoritative new total.
    const result = await api('/inventory/add', { method: 'POST', body: JSON.stringify({ itemId: id, quantity: qty }) });
    if (!result.afterIntegrity || !result.afterIntegrity.passed) throw new Error('integrity check failed');
    msg.className = 'res-msg ok';
    msg.innerHTML = `Added ${qty.toLocaleString()}.${receiptHtml(result)}`;
    const newTotal = Number(result.quantity);
    document.getElementById('resvalue-' + id).textContent = Number.isFinite(newTotal) ? newTotal.toLocaleString() : '—';
    input.value = '';
    showToast(`Added ${qty.toLocaleString()} ${def ? def.label : id}.`);
  } catch (err) {
    msg.className = 'res-msg err';
    msg.innerHTML = errorDetailHtml(err, 'This item could not be added.');
    showToast(`Could not add ${def ? def.label : id}: ${userMessage(err, 'see the error for details')}`, 'error');
  }
}

// The Vault (home stash) is a separate GVAS blob from TempInventory/Currencies
// -- items and credits stashed here never show up in the Inventory pages or
// the Resources card above, so it gets its own read-only summary. See
// getVaultInventory() in gvasService.js.
function renderDashVault(vault) {
  const el = document.getElementById('dashVault');
  if (!vault) { setRenderedHtml(el, loadErrorHtml('the vault', null)); return; }
  const items = vault.items || [];
  const amount = (vault.currency && vault.currency.amount) || 0;
  const totalUnits = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const ordered = [...items].sort((a, b) => Number(b.quantity) - Number(a.quantity));
  const itemRow = item => {
    const meta = WEAPON_META[item.name];
    const label = meta ? meta.name : describeItem(item.name).wiki;
    return `<div class="vault-item-row"><span>${esc(label)} ${technicalDetails(item.tag || item.name, 'Show vault item technical ID')}</span><b>&times;${Number(item.quantity).toLocaleString()}</b></div>`;
  };
  const visible = ordered.slice(0, 5).map(itemRow).join('');
  const remaining = ordered.slice(5).map(itemRow).join('');
  setRenderedHtml(el, `
    <div class="overview-metric-grid vault-overview-metrics">
      <div class="overview-metric"><span>Credits</span><strong>${amount.toLocaleString()}</strong></div>
      <div class="overview-metric"><span>Item types</span><strong>${items.length.toLocaleString()}</strong></div>
      <div class="overview-metric"><span>Total units</span><strong>${totalUnits.toLocaleString()}</strong></div>
    </div>
    ${items.length ? `<div class="vault-item-list">${visible}</div>${remaining ? `<details class="vault-more"><summary>Show ${ordered.length - 5} more ${ordered.length - 5 === 1 ? 'item' : 'items'}</summary><div class="vault-item-list">${remaining}</div></details>` : ''}` : '<p class="dash-empty vault-empty">No items in the vault</p>'}
  `);
}

async function loadDashboard() {
  showLoading(document.getElementById('dashCharacter'), 1, 'Loading character');
  showLoading(document.getElementById('dashQuests'), 3, 'Loading quests');
  showLoading(document.getElementById('dashInventory'), 1, 'Loading inventory');
  showLoading(document.getElementById('dashFactionTrust'), 3, 'Loading faction trust');
  showLoading(document.getElementById('dashResources'), 5, 'Loading resources');
  showLoading(document.getElementById('dashVault'), 2, 'Loading vault');
  showLoading(document.getElementById('dashLifetime'), 2, 'Loading lifetime summary');
  try {
    await loadCatalog();
    // Game/writes status pills are refreshSafetyStatus()'s responsibility
    // (system.mjs) -- it's the single source of truth, called on its own
    // poll interval, so this doesn't duplicate that fetch.
    const [dash, vendors, vault, stats] = await Promise.all([
      api('/dashboard').catch(() => null),
      api('/vendors').catch(() => null),
      api('/vault').catch(() => null),
      api('/stats').catch(() => null)
    ]);
    if (dash) {
      renderDashCharacter(dash.character, dash.loadout);
      renderDashQuests(dash.quests);
      renderDashInventory(dash.inventory);
      renderDashResources(dash);
    } else {
      const failMsg = loadErrorHtml('dashboard data', null);
      setRenderedHtml(document.getElementById('dashCharacter'), failMsg);
      setRenderedHtml(document.getElementById('dashQuests'), failMsg);
      setRenderedHtml(document.getElementById('dashInventory'), failMsg);
      setRenderedHtml(document.getElementById('dashResources'), failMsg);
    }
    renderDashFactionTrust(vendors && vendors.factions);
    renderDashVault(vault);
    setRenderedHtml(document.getElementById('dashLifetime'), stats
      ? lifetimeSummaryHtml(stats.player)
      : loadErrorHtml('lifetime statistics', null));
  } catch (err) {
    const failMsg = loadErrorHtml('dashboard data', err);
    setRenderedHtml(document.getElementById('dashCharacter'), failMsg);
    setRenderedHtml(document.getElementById('dashQuests'), failMsg);
    setRenderedHtml(document.getElementById('dashInventory'), failMsg);
    setRenderedHtml(document.getElementById('dashFactionTrust'), failMsg);
    setRenderedHtml(document.getElementById('dashResources'), failMsg);
    setRenderedHtml(document.getElementById('dashVault'), failMsg);
    setRenderedHtml(document.getElementById('dashLifetime'), failMsg);
  }
}

expose({ loadDashboard, setResource, addResource });
