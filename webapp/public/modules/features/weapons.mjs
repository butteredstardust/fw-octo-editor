import { FW, expose } from '../runtime.mjs';
import { entityCard } from '../card-ui.mjs';
import { levelForXp, weaponIdFromScope, MAX_WEAPON_LEVEL, MAX_WEAPON_LEVEL_XP } from '../weapon-levels.mjs';

// validateInteger is used for the preset-supplied XP path (the per-weapon
// "Max (Lvl 50)" / "Set level" buttons passes data-value); it was missing here, so that
// button threw "validateInteger is not defined" instead of setting XP.
const { api, esc, appIcon, actionIcon, technicalDetails, itemTypeIcon, readIntegerInput, validateInteger, setOperationFeedback, confirmAction, showLoading, setRenderedHtml, filterAndRank, showToast, userMessage, loadErrorHtml, noMatchesHtml, resetFilterControls } = FW;

const WEAPON_META = {
  'PST01': { name: 'USP', cat: 'Pistols' },
  'PST02': { name: 'SOG', cat: 'Pistols' },
  'PST03': { name: '87 Target', cat: 'Pistols' },
  'PST04': { name: 'C96', cat: 'Pistols' },
  'PST05': { name: 'R8', cat: 'Pistols' },
  'PST06': { name: 'Viper', cat: 'Pistols' },
  'PST07': { name: 'M79 Sawed-off', cat: 'Pistols / Grenade Launchers' },
  'PST08': { name: 'Mateo Model J', cat: 'Pistols' },
  'PST10': { name: 'G-L 19', cat: 'Pistols' },
  'RFL01': { name: 'AK', cat: 'Rifles' },
  'RFL01.AKFamily': { name: 'AK', cat: 'Rifles' },
  'RFL01A': { name: 'AK (variant)', cat: 'Rifles' },
  'RFL01A_Surplus': { name: 'Surplus Rifle', cat: 'Rifles / Surplus' },
  'RFL02': { name: 'VH-Ambi 2', cat: 'Rifles' },
  'RFL05': { name: 'VIK-32L', cat: 'Rifles' },
  'RFL10': { name: '47 TYP', cat: 'Rifles' },
  'RFL12': { name: 'M4A1', cat: 'Rifles' },
  'RFL15': { name: 'SA58', cat: 'Rifles' },
  'RFL16': { name: 'G36', cat: 'Rifles' },
  'RFL19': { name: 'R11 RSASS', cat: 'Rifles' },
  'RFL20': { name: 'SVD', cat: 'Rifles' },
  'RFL23': { name: 'M16', cat: 'Rifles' },
  'RFL29': { name: 'VKS Vykhlop', cat: 'Rifles' },
  'RFL30': { name: 'TKB-0146', cat: 'Rifles' },
  'HRF01': { name: 'SCAR', cat: 'Heavy Rifles' },
  'HRF02': { name: '36M AntiTank', cat: 'Heavy Rifles' },
  'HRF03': { name: 'NTW-20', cat: 'Heavy Rifles' },
  'HRF04': { name: 'GM6', cat: 'Heavy Rifles' },
  'HRF05': { name: 'AT-43 MASS', cat: 'Heavy Rifles' },
  'LMG01': { name: 'MG34', cat: 'Light Machinegun' },
  'LMG02': { name: 'SAW', cat: 'Light Machinegun' },
  'LMG03': { name: 'M60', cat: 'Light Machinegun' },
  'LMG04': { name: 'RPD', cat: 'Light Machinegun' },
  'LMG06': { name: 'LMG-P', cat: 'Light Machinegun' },
  'HMG01': { name: 'Painless', cat: 'Heavy Machinegun' },
  'SHG01': { name: 'S12', cat: 'Shotguns' },
  'SHG02': { name: 'Surplus Shotgun', cat: 'Shotguns / Surplus' },
  'SHG02_Surplus': { name: 'Surplus Shotgun', cat: 'Shotguns / Surplus' },
  'SHG03': { name: 'USAS-12', cat: 'Shotguns' },
  'SHG04': { name: 'VEPR-12', cat: 'Shotguns' },
  'SHG05': { name: 'AA12', cat: 'Shotguns' },
  'SHG06': { name: 'CLAW', cat: 'Shotguns' },
  'SMG01': { name: 'Kriss Vector 45', cat: 'Submachine Guns' },
  'SMG02': { name: 'PPSH-41', cat: 'Submachine Guns' },
  'SMG03': { name: 'PM-9', cat: 'Submachine Guns' },
  'SMG04': { name: 'WLT MPL', cat: 'Submachine Guns' },
  'SMG05': { name: 'APC9 Pro', cat: 'Submachine Guns' },
  'SMG06': { name: 'P90', cat: 'Submachine Guns' },
  'SMG07': { name: 'PP-19 Vityaz', cat: 'Submachine Guns' },
  'SMG08': { name: 'Spectre M4', cat: 'Submachine Guns' },
  'SMG09': { name: 'PnP-2K', cat: 'Submachine Guns' },
  'GRL00': { name: 'Grenade Launcher (Throwable)', cat: 'Grenade Launchers' },
  'GRL01': { name: 'Grenade Launcher', cat: 'Grenade Launchers' },
  'GRL02': { name: 'XM25', cat: 'Grenade Launchers' },
  'GunHead.LMG04': { name: 'Gunhead LMG', cat: 'Gunhead' },
  'GunHead.SHG05': { name: 'Gunhead Shotgun', cat: 'Gunhead' },
  'GunHead.SMG05': { name: 'Gunhead SMG', cat: 'Gunhead' }
};

// Stat deltas come straight from wiki-derived floating point math (e.g.
// 0.03065625, 11.111111111111) and are unreadable rendered raw. Round to a
// sane display precision; whole numbers (damage, magazine) pass through.
function formatNum(v) {
  if (typeof v !== 'number' || !isFinite(v)) return v;
  return Math.round(v * 1000) / 1000;
}

// Human-friendly labels for the raw stat keys in weapon-builds.canonical.json
// (accuracy, adsSpeed, damage, fov, magazine, recoilArm, recoilWrist,
// reloadSpeed, rof, stability, stabilizationLength, stabilizationSpeed).
const STAT_LABELS = {
  accuracy: 'Accuracy', adsSpeed: 'ADS Speed', damage: 'Damage', fov: 'FOV', magazine: 'Magazine',
  recoilArm: 'Recoil (Arm)', recoilWrist: 'Recoil (Wrist)', reloadSpeed: 'Reload Speed', rof: 'Rate of Fire',
  stability: 'Stability', stabilizationLength: 'Stabilization (Length)', stabilizationSpeed: 'Stabilization (Speed)'
};

function weaponLabel(scope) {
  const suffix = scope.replace(/^Scope\.Weapon\./, '');
  const meta = WEAPON_META[suffix];
  if (meta) return meta;
  // Fallback: prettify the suffix (e.g. RFL01B -> RFL01B).
  return { name: suffix, cat: 'Other' };
}

let _weaponXp = [];
// Weapon level curve from GET /api/weapon-levels ({levels, flatHandlingWeapons});
// null when it could not be loaded (the page then omits level details).
let _weaponLevels = null;

// Primary target: weapon Level 50 = 100,000 cumulative XP (game data, build
// 27071276). The old per-weapon 100%-reference-save XP is no longer shown: it
// was an arbitrary save snapshot (PST02 = 186, GRL02 ~ 505k), not a game goal.
const TARGET_XP = MAX_WEAPON_LEVEL_XP;

let presetData=null;
async function loadPresets(){showLoading(document.getElementById('presetContent'),6,'Loading presets');try{presetData=await api('/presets');document.getElementById('presetType').value=sessionStorage.getItem('presetType')||'weapons';renderPresets();}catch(error){setRenderedHtml(document.getElementById('presetContent'),loadErrorHtml('presets',error));}}
function presetToken(row){return JSON.stringify(row).toLowerCase();}
function presetPartsHtml(parts, emptyText) {
  if (!parts.length) return `<p class="preset-empty">${esc(emptyText)}</p>`;
  const rowHtml = part => `<div class="preset-part ${part.placeholder ? 'placeholder' : ''}"><span>${esc(part.label)}</span><b>${esc(part.name)}</b>${technicalDetails(part.itemId)}</div>`;
  const visible = parts.slice(0, 4).map(rowHtml).join('');
  const remaining = parts.slice(4).map(rowHtml).join('');
  return `<div class="preset-parts">${visible}</div>${remaining ? `<details class="preset-more"><summary>Show ${parts.length - 4} more ${parts.length - 4 === 1 ? 'override' : 'overrides'}</summary><div class="preset-parts">${remaining}</div></details>` : ''}`;
}
function renderPresets() {
  if (!presetData) return;
  const q = document.getElementById('presetSearch').value.trim().toLowerCase();
  const type = document.getElementById('presetType').value;
  const weaponRows = (type === 'rigs' ? [] : presetData.weapons)
    .filter(row => !q || presetToken(row).includes(q))
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.bisScore ?? -1) - (a.bisScore ?? -1));
  const rigRows = (type === 'weapons' ? [] : presetData.rigs)
    .filter(row => !q || presetToken(row).includes(q));
  const cards = [];

  for (const row of weaponRows) {
    const badges = `${row.active ? '<span class="preset-badge active">Active</span>' : ''}${row.hasPreview ? '<span class="preset-badge preview">Preview found</span>' : '<span class="preset-badge muted">No preview</span>'}${row.bisScore != null ? `<span class="preset-badge score">Build score ${esc(row.bisScore)}</span>` : ''}`;
    const parts = row.attachments.map(part => ({ ...part, label: part.slot }));
    const overrides = row.savedOverrides != null ? row.savedOverrides : row.attachments.filter(part => !part.placeholder).length;
    const comparison = row.bisSupported
      ? `<div class="preset-comparison"><span><b>${esc(row.bisMatches)}</b> recommended ${row.bisMatches === 1 ? 'match' : 'matches'}</span><span><b>${esc(row.bisMissing.length)}</b> recommended ${row.bisMissing.length === 1 ? 'part' : 'parts'} absent</span></div>${row.bisMissing.length ? `<details class="preset-missing"><summary>Review missing recommended parts</summary><ul>${row.bisMissing.map(part => `<li><span>${esc(part.slot)}</span><b>${esc(part.name)}</b></li>`).join('')}</ul></details>` : '<span class="preset-ready">All recommended overrides are represented.</span>'}`
      : '<span class="preset-unavailable">No recommended-build comparison available.</span>';
    cards.push(entityCard({
      cardClass: `preset-card ${row.active ? 'is-active' : ''}`,
      iconHtml: itemTypeIcon('weapon'),
      eyebrow: `${row.category} · slot ${row.saveIndex}`,
      title: row.name,
      titleHtml: ` ${technicalDetails(row.weaponId, 'Show weapon technical ID')}`,
      subtitle: row.weaponName,
      statusHtml: badges ? `<div class="preset-badges">${badges}</div>` : '',
      bodyHtml: `<div class="preset-facts"><span><b>${overrides}</b> saved overrides</span><span><b>${row.attachments.length}</b> recorded slots</span></div>${presetPartsHtml(parts, 'No changed attachment overrides.')}`,
      footerHtml: comparison
    }));
  }

  for (const row of rigRows) {
    const parts = [...row.containers.map(part => ({ ...part, kind: 'Container' })), ...row.frames.map(part => ({ ...part, kind: 'Frame' }))]
      .map(part => ({ ...part, label: `${part.kind} ${part.slot}` }));
    const badges = `${row.active ? '<span class="preset-badge active">Active</span>' : ''}${row.hasPreview ? '<span class="preset-badge preview">Preview found</span>' : '<span class="preset-badge muted">No preview</span>'}`;
    cards.push(entityCard({
      cardClass: `preset-card ${row.active ? 'is-active' : ''}`,
      iconHtml: itemTypeIcon('rig equipment'),
      eyebrow: `Rig preset · slot ${row.saveIndex}`,
      title: row.name,
      titleHtml: ` ${technicalDetails(row.rigId, 'Show rig technical ID')}`,
      subtitle: row.rigName,
      statusHtml: `<div class="preset-badges">${badges}</div>`,
      bodyHtml: `<div class="preset-facts"><span><b>${parts.length}</b> saved rig overrides</span></div>${presetPartsHtml(parts, 'No changed rig overrides.')}`
    }));
  }

  const total = presetData.summary.weaponPresets + presetData.summary.rigPresets;
  document.getElementById('presetStatus').textContent = `Showing ${cards.length} of ${total} saved presets.`;
  setRenderedHtml(document.getElementById('presetContent'), `<div class="preset-summary" aria-label="Saved preset summary">
    <div><span>Weapon presets</span><strong>${esc(presetData.summary.weaponPresets)}</strong></div>
    <div><span>Rig presets</span><strong>${esc(presetData.summary.rigPresets)}</strong></div>
    <div><span>Preview files found</span><strong>${esc(presetData.summary.previewsMatched ?? 0)}<small> / ${total}</small></strong></div>
    <div class="preset-summary-active"><span>Active weapon preset</span><strong>${esc(presetData.summary.activeWeaponPreset || 'None')}</strong></div>
  </div><div class="preset-grid">${cards.join('') || noMatchesHtml('No presets match these filters')}</div>`);
}

function clearPresetFilters() {
  resetFilterControls({ presetSearch: '', presetType: 'weapons' }, { focusId: 'presetSearch' });
  sessionStorage.setItem('presetType', 'weapons');
  renderPresets();
}

let weaponBuildData=null;
async function loadWeaponBuilds(){showLoading(document.getElementById('weaponBuildContent'),4,'Loading weapon builds');try{weaponBuildData=await api('/weapon-builds');const category=document.getElementById('weaponBuildCategory');category.innerHTML='<option value="">All categories</option>'+weaponBuildData.categories.map(value=>`<option value="${esc(value)}">${esc(value)}</option>`).join('');category.value=sessionStorage.getItem('weaponBuildCategory')||'';updateOwnedWeaponBuildAction();renderWeaponBuildSelector();}catch(error){setRenderedHtml(document.getElementById('weaponBuildContent'),loadErrorHtml('weapon builds',error));}}

function updateOwnedWeaponBuildAction() {
  const button = document.getElementById('weaponBuildAddOwned');
  const summary = document.getElementById('weaponBuildOwnedSummary');
  if (!button || !summary || !weaponBuildData) return;
  const affected = weaponBuildData.weapons.filter(weapon => weapon.weaponOwned && weapon.build.missing > 0);
  const partCount = affected.reduce((sum, weapon) => sum + weapon.build.missing, 0);
  button.disabled = partCount === 0;
  button.title = partCount
    ? `Add ${partCount} missing recommended ${partCount === 1 ? 'part' : 'parts'} for ${affected.length} owned ${affected.length === 1 ? 'weapon' : 'weapons'}.`
    : 'All supported owned weapons already have their recommended parts.';
  summary.innerHTML = partCount
    ? `<strong>Owned weapon loadout kit</strong><small>${partCount} missing ${partCount === 1 ? 'part' : 'parts'} across ${affected.length} owned ${affected.length === 1 ? 'weapon' : 'weapons'}.</small>`
    : '<strong>Owned weapon loadout kit</strong><small>Nothing missing for supported owned weapons.</small>';
}

// Weapons matching the current search + category filters (same rows feed
// both the <select> and the ranked list below it, so they always agree).
function filteredBuildWeapons() {
  if (!weaponBuildData) return [];
  const q = document.getElementById('weaponBuildSearch').value.toLowerCase();
  const category = document.getElementById('weaponBuildCategory').value;
  return weaponBuildData.weapons.filter(w => (!category || w.category === category) && (!q || `${w.name} ${w.id}`.toLowerCase().includes(q)));
}

function renderWeaponBuildSelector() {
  if (!weaponBuildData) return;
  sessionStorage.setItem('weaponBuildCategory', document.getElementById('weaponBuildCategory').value);
  const rows = filteredBuildWeapons();
  const select = document.getElementById('weaponBuildSelect'), wanted = sessionStorage.getItem('weaponBuildId');
  select.innerHTML = rows.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
  if (rows.some(w => w.id === wanted)) select.value = wanted;
  sessionStorage.setItem('weaponBuildId', select.value || '');
  renderWeaponBuildRanking(rows);
  renderWeaponBuild();
}

// Jump to a weapon from the ranked list without disturbing the current filters.
function selectWeaponBuild(id) {
  const select = document.getElementById('weaponBuildSelect');
  if (![...select.options].some(o => o.value === id)) return;
  select.value = id;
  sessionStorage.setItem('weaponBuildId', id);
  renderWeaponBuild();
  for (const row of document.querySelectorAll('#weaponBuildRanking .wbr-row')) {
    const selected = row.dataset.id === id;
    row.classList.toggle('active', selected);
    row.setAttribute('aria-pressed', String(selected));
  }
}

// Scores are calculated against peers in the same weapon category.
function renderWeaponBuildRanking(rows) {
  const el = document.getElementById('weaponBuildRanking');
  if (!el) return;
  if (!rows.length) { el.innerHTML = ''; return; }
  const category = rows[0].category;
  if (rows.some(weapon => weapon.category !== category)) {
    el.innerHTML = '<p class="wbr-title">Select a category to compare its builds by score.</p>';
    return;
  }
  if (rows.length === 1) { el.innerHTML = ''; return; }
  const selectedId = document.getElementById('weaponBuildSelect').value;
  const ranked = rows.slice().sort((a, b) => b.build.score - a.build.score);
  el.innerHTML = `<div class="wbr-title">${esc(category)} ranked by balanced score <span class="wbr-count">${ranked.length} matches</span></div>
    <div class="wbr-list">${ranked.map((w, i) => `
      <button type="button" class="wbr-row${w.id === selectedId ? ' active' : ''}" aria-pressed="${w.id === selectedId}" data-action="select-weapon-build" data-id="${esc(w.id)}">
        <span class="wbr-rank">#${i + 1}</span>
        <span class="wbr-name">${esc(w.name)}<span class="wbr-cat">${esc(w.category)}</span></span>
        <span class="wbr-score">${esc(w.build.score)}</span>
        <span class="wbr-parts">${w.build.owned}/${w.build.owned + w.build.missing} parts</span>
        <span class="wbr-suppressed ${w.build.suppressed ? 'yes' : ''}" title="${w.build.suppressed ? 'Has a compatible suppressor' : 'No compatible suppressor'}">${w.build.suppressed ? 'Suppressed' : ''}</span>
      </button>`).join('')}</div>`;
}

function statChips(stats){const entries=Object.entries(stats).filter(([,v])=>v);if(!entries.length)return'<span class="stat-chip neutral">Compatibility / core assembly</span>';return entries.map(([k,v])=>`<span class="stat-chip">${esc(STAT_LABELS[k]||k)}<b>${v>0?'+':''}${esc(formatNum(v))}</b></span>`).join('');}
// Base weapon stats are absolute magnitudes (damage 20000, magazine 4), not
// deltas like part stats, so no +/- sign prefix.
function baseStatChips(stats){return['damage','rof','accuracy','magazine'].filter(k=>stats[k]!=null).map(k=>`<span class="stat-chip">${esc(STAT_LABELS[k]||k)}<b>${esc(formatNum(stats[k]))}</b></span>`).join('');}
// Parts without a real weapon-level gate (requiredXp 0) render no badge --
// most parts have no gate, so this keeps the handful of real ones visible.
function requirementBadge(p){if(!p.requiredXp)return'';return `<span class="req-badge ${p.requirementMet?'met':'unmet'}">Lvl ${p.level} &middot; ${p.requiredXp.toLocaleString()} XP &middot; ${p.requirementMet?'met':'not met'}</span>`;}
// "Weapon attachment X" used to include the literal word "weapon", which hit
// itemTypeIcon's weapon-silhouette branch before the attachment branch could
// match -- every part rendered the full-gun icon regardless of slot. Optics
// get the dedicated target icon since it's a strong, already-drawn match.
function partIcon(slot){return /optic|scope/i.test(slot)?appIcon('🎯','weapon-part-icon'):itemTypeIcon('attachment',slot);}
const BUILD_SCORE_HINT = 'Category-aware balanced score (0-100) from per-dimension percentile ranking against other weapons in the same category: accuracy, stability, recoil control, damage, rate of fire, and magazine capacity (base + selected recommended parts), plus a suppression-capability bonus for classes where staying unsuppressed draws aggro (shotguns and grenade launchers are exempt -- going loud is expected for those). Weighted toward the traits community consensus rates highest: suppression, magazine/drum capacity, and one-shot damage. Only meaningful for comparing weapons within the same category.';
function renderWeaponBuild(){const id=document.getElementById('weaponBuildSelect').value,w=weaponBuildData?.weapons.find(x=>x.id===id),el=document.getElementById('weaponBuildContent');if(!w){setRenderedHtml(el,noMatchesHtml('No matching supported weapon'));return;}const b=w.build;setRenderedHtml(el,`<section class="weapon-build-summary"><div><span class="eyebrow">${esc(w.category)}</span><h3>${esc(w.name)} ${technicalDetails(w.id)}</h3><div class="weapon-part-stats"><span class="k">Base stats</span>${baseStatChips(w.stats)}</div></div><div class="build-metrics"><strong>${esc(b.score)}</strong><span title="${esc(BUILD_SCORE_HINT)}">balanced score</span><b class="${b.suppressed?'ready':'neutral'}">${esc(b.suppressionMessage)}</b>${w.weaponOwned?'':'<span class="req-badge unmet">Weapon not owned</span>'}<span class="req-badge ${b.missing?'unmet':'met'}">${b.owned} owned / ${b.missing} missing parts</span></div></section><div class="weapon-build-actions"><button type="button" data-action="weapon-build-add-bundle" data-id="${esc(w.id)}" ${(!w.weaponOwned||b.missing)?'':'disabled'} title="Adds the base weapon (if not already owned) plus every missing recommended part at quantity one. Already-owned items are left untouched.">${actionIcon('add')}Add weapon + missing parts</button></div><div class="weapon-part-grid">${b.parts.map(p=>`<article class="weapon-part-card ${p.missing?'is-missing':'is-owned'}">${partIcon(p.slot)}<div class="weapon-part-body"><span class="eyebrow">${esc(p.slot)}</span><h4>${esc(p.name)} ${technicalDetails(p.itemId)}</h4><div class="weapon-part-stats">${statChips(p.stats)}</div>${p.dependencies.length?`<div class="weapon-part-deps"><span class="k">Requires</span>${p.dependencies.map(d=>`<span class="dep-chip">${esc(d.name)}</span>`).join('')}</div>`:''}${requirementBadge(p)}<div class="weapon-part-state"><b class="${p.missing?'missing':'owned'}">${p.missing?'Missing':'Owned ×'+p.owned}</b>${p.missing?`<button type="button" class="mini icon-only" data-action="weapon-build-add-part" data-weapon-id="${esc(w.id)}" data-part-id="${esc(p.itemId)}" title="Add this part">${actionIcon('add')}<span class="sr-only">Add</span></button>`:''}</div></div></article>`).join('')}</div><aside class="source-disclosure"><strong>Equip manually in-game:</strong> open weapon customization, install the listed parts, then save a preset.</aside>`);}
async function addWeaponBuildPart(weaponId,partId,button){
  const partName=button.closest('.weapon-part-card')?.querySelector('h4')?.textContent.trim()||'this recommended part';
  const ok=await confirmAction(`Adds ${partName} at quantity one. Existing quantities are not increased.`,{title:'Add part?',acceptLabel:'Add part',icon:'add'});
  if(!ok)return;
  button.disabled=true;
  try{
    const result=await api(`/weapon-builds/${encodeURIComponent(weaponId)}/parts/${encodeURIComponent(partId)}/add`,{method:'POST',body:'{}'});
    setOperationFeedback('weaponBuildsOperationStatus',`Added ${result.part.name}.`,result,result.success?'success':'error');
    await loadWeaponBuilds();
    const next=document.querySelector(`[data-action="weapon-build-add-part"][data-part-id="${CSS.escape(partId)}"]`);
    (next||document.getElementById('weaponBuildSelect')).focus();
  }catch(error){
    setOperationFeedback('weaponBuildsOperationStatus',userMessage(error,'That part could not be added.'),error.payload,'error',error);
    showToast(userMessage(error,'That part could not be added.'),'error');
    button.disabled=false;
  }
}
async function addMissingWeaponBuildBundle(id,button){
  const ok=await confirmAction('Adds the base weapon (if not already owned) and every missing recommended part at quantity one.',{title:'Add weapon and parts?',acceptLabel:'Add weapon and parts',icon:'add'});
  if(!ok)return;
  button.disabled=true;
  try{
    const result=await api(`/weapon-builds/${encodeURIComponent(id)}/add-missing-with-weapon`,{method:'POST',body:'{}'});
    setOperationFeedback('weaponBuildsOperationStatus',`Added ${result.added.length} item(s).`,result,result.success?'success':'error');
    await loadWeaponBuilds();
  }catch(error){
    setOperationFeedback('weaponBuildsOperationStatus',userMessage(error,'The weapon and its missing parts could not be added.'),error.payload,'error',error);
    showToast(userMessage(error,'The weapon and its missing parts could not be added.'),'error');
    button.disabled=false;
  }
}
async function addMissingForOwnedWeapons(){
  const button=document.getElementById('weaponBuildAddOwned');
  if (button.disabled) return;
  const ok=await confirmAction('Adds every missing recommended part at quantity one for each supported weapon you own. Existing quantities are not increased.',{title:'Add recommended parts?',acceptLabel:'Add recommended parts',icon:'add'});
  if(!ok)return;
  button.disabled=true;
  try{
    const result=await api('/weapon-builds/add-missing-owned',{method:'POST',body:'{}'});
    setOperationFeedback('weaponBuildsOperationStatus',`Added ${result.added.length} unique parts for ${result.weaponCount} owned weapons.`,result,result.success?'success':'error');
    await loadWeaponBuilds();
  }catch(error){
    setOperationFeedback('weaponBuildsOperationStatus',userMessage(error,'Missing parts for owned weapons could not be added.'),error.payload,'error',error);
    showToast(userMessage(error,'Missing parts for owned weapons could not be added.'),'error');
  }finally{
    updateOwnedWeaponBuildAction();
  }
}

async function loadWeaponXp({ refresh = false, focusScope } = {}) {
  const el = document.getElementById('weaponXpList');
  const openEditors = refresh ? undefined : openWeaponXpEditors();
  document.getElementById('setWeaponReferenceButton').disabled = true;
  if (!refresh) showLoading(el, 6, 'Loading weapon XP');
  try {
    const [xp, levels] = await Promise.all([
      api('/weapon-xp'),
      api('/weapon-levels').catch(() => null)
    ]);
    _weaponXp = xp;
    _weaponLevels = Array.isArray(levels?.levels) && levels.levels.length ? levels : null;

    // Populate category filter.
    const cats = [...new Set(xp.map(w => weaponLabel(w.weapon).cat))].sort();
    const sel = document.getElementById('weaponFilter');
    const selectedCategory = sel.value;
    sel.innerHTML = '<option value="">All categories</option>' +
      cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (cats.includes(selectedCategory)) sel.value = selectedCategory;

    renderWeaponXp({ openEditors, focusScope });
  } catch (err) {
    _weaponXp = [];
    _weaponLevels = null;
    document.getElementById('weaponXpFilterSummary').textContent = '';
    setRenderedHtml(el, loadErrorHtml('weapon XP', err));
  }
}

function openWeaponXpEditors() {
  return new Set([...document.querySelectorAll('#weaponXpList .weapon-xp-editor[open]')]
    .map(editor => editor.closest('.weapon-card').dataset.weaponScope));
}

function visibleWeaponXpRows() {
  const filter = document.getElementById('weaponFilter').value;
  const q = document.getElementById('weaponXpSearch').value.trim();
  const rows = _weaponXp
    .map(w => ({ ...w, meta: weaponLabel(w.weapon) }))
    .filter(w => !filter || w.meta.cat === filter);
  return q ? filterAndRank(rows, q, w => [w.meta.name, w.weapon, w.meta.cat]) : rows.sort((a, b) => a.meta.name.localeCompare(b.meta.name));
}

function renderWeaponXp({ openEditors = openWeaponXpEditors(), focusScope } = {}) {
  const el = document.getElementById('weaponXpList');
  const focusedCard = el.contains(document.activeElement) ? document.activeElement.closest('.weapon-card') : null;
  // The mutation gate disables the clicked control, which can move focus to
  // the document. Restore it to the editor unless the user has moved elsewhere.
  const returnScope = focusedCard?.dataset.weaponScope ?? (document.activeElement === document.body ? focusScope : null);
  const rows = visibleWeaponXpRows();
  const completed = rows.filter(w => Number(w.xp) >= TARGET_XP).length;
  document.getElementById('weaponXpFilterSummary').textContent = rows.length
    ? `${rows.length} weapon${rows.length === 1 ? '' : 's'} · ${completed} at Level ${MAX_WEAPON_LEVEL}`
    : '0 weapons';
  document.getElementById('setWeaponReferenceButton').disabled = completed === rows.length;

  if (!rows.length) {
    setRenderedHtml(el, noMatchesHtml(_weaponXp.length ? 'No weapons match these filters' : 'No weapon XP recorded in this save yet'));
    return;
  }

  const cards = rows.map(weapon => weaponXpCard(weapon, openEditors.has(weapon.weapon)));
  setRenderedHtml(el, `<section aria-labelledby="weaponXpHeading">
    <h3 id="weaponXpHeading" class="sr-only">Weapons</h3>
    <div class="weapon-grid">${cards.join('')}</div>
  </section>`);
  if (returnScope && !el.closest('.page').hidden) {
    const scope = CSS.escape(returnScope);
    el.querySelector(`[data-weapon-scope="${scope}"] .weapon-xp-editor > summary`)?.focus({ preventScroll: true });
  }
}

function weaponXpCard(weapon, open) {
  const { weapon: scope, meta } = weapon;
  const encoded = encodeURIComponent(scope);
  const xp = Number(weapon.xp) || 0;
  const done = xp >= TARGET_XP;
  const levels = _weaponLevels?.levels;
  const info = levels ? levelForXp(xp, levels) : null;
  const nextLevel = info && !done ? info.level + 1 : MAX_WEAPON_LEVEL;
  const remaining = Math.max(0, (info?.nextLevelXp ?? TARGET_XP) - xp);
  const progress = Math.round(100 * (info?.progress ?? Math.min(1, Math.max(0, xp / TARGET_XP))));
  const levelLabel = info || done ? `Level ${info?.level ?? MAX_WEAPON_LEVEL}` : '';
  const flat = _weaponLevels?.flatHandlingWeapons?.includes(weaponIdFromScope(scope));
  const handling = info ? (flat ? 'No handling bonus' : `Handling multiplier (inferred) &times;${info.handlingMultiplier}`) : '';
  const levelControl = levels ? `<div class="weapon-xp-field">
    <label for="lvl-${encoded}">Level <span class="sr-only">for ${esc(meta.name)}</span></label>
    <div class="weapon-level-set">
      <select id="lvl-${encoded}">${levels.map(l => `<option value="${l.level}"${l.level === info.level ? ' selected' : ''}>Level ${l.level} (${l.cumulativeXp.toLocaleString()} XP)</option>`).join('')}</select>
      <button type="button" class="mini btn-primary" data-action="set-weapon-level" data-weapon="${encoded}">Set level</button>
    </div>
  </div>` : '';

  return entityCard({
    cardClass: `weapon-card${done ? ' done' : ''}`,
    data: { 'weapon-scope': scope },
    iconHtml: `<span class="weapon-icon">${appIcon('weapon')}</span>`,
    title: meta.name,
    subtitle: meta.cat,
    headingLevel: 4,
    statusHtml: levelLabel ? `<span class="weapon-progress-badge${done ? ' complete' : ''}">${levelLabel}</span>` : '',
    bodyHtml: `<div class="weapon-xp-current">
      <strong>${xp.toLocaleString()} <span>XP</span></strong>
      ${done ? '' : `<span class="weapon-xp-next">${remaining.toLocaleString()} XP to Level ${nextLevel}</span>`}
    </div>
    ${done ? '' : `<div class="weapon-bar" role="progressbar" aria-label="Progress to Level ${nextLevel}" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>`}`,
    footerHtml: `<details class="weapon-xp-editor"${open ? ' open' : ''}>
      <summary>Edit XP<span class="sr-only"> for ${esc(meta.name)}</span></summary>
      <div class="weapon-xp-editor-fields">
        ${levelControl}
        <div class="weapon-xp-field">
          <label for="xp-${encoded}">Exact XP <span class="sr-only">for ${esc(meta.name)}</span></label>
          <div class="weapon-actions value-editor-pair">
            <input type="number" class="value-editor" id="xp-${encoded}" value="${xp}" min="0" step="1">
            <button type="button" class="mini" data-value-submit data-action="set-weapon-xp" data-weapon="${encoded}">Set XP</button>
          </div>
        </div>
        <button type="button" class="btn-ghost weapon-xp-raise" data-action="set-weapon-xp" data-weapon="${encoded}" data-value="${TARGET_XP}" ${done ? 'disabled' : ''}>Raise to Level ${MAX_WEAPON_LEVEL}</button>
        ${handling ? `<p class="weapon-handling">${handling}</p>` : ''}
        <p class="weapon-scope">Save ID <code>${esc(scope)}</code></p>
      </div>
    </details>`
  });
}

function clearWeaponXpFilters() {
  resetFilterControls({ weaponXpSearch: '', weaponFilter: '' }, { focusId: 'weaponXpSearch' });
  renderWeaponXp();
}

async function setWeaponXp(encWeapon, xpValue) {
  const weapon = decodeURIComponent(encWeapon);
  const xp = xpValue != null ? validateInteger(xpValue, 'Weapon XP', { min: 0 }) : readIntegerInput(document.getElementById(`xp-${encWeapon}`), 'Weapon XP', { min: 0 });
  const result = await api(`/weapon-xp/${encodeURIComponent(weapon)}`, {
    method: 'PUT',
    body: JSON.stringify({ xp })
  });
  setOperationFeedback('weaponXpOperationStatus', `Weapon XP set to ${xp.toLocaleString()}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  await loadWeaponXp({ refresh: true, focusScope: weapon });
}

async function setWeaponLevel(encWeapon) {
  if (!_weaponLevels) return;
  const select = document.getElementById(`lvl-${encWeapon}`);
  const level = _weaponLevels.levels.find(l => l.level === Number(select && select.value));
  if (!level) { setOperationFeedback('weaponXpOperationStatus', 'Choose a level from 1 to 50.', null, 'error'); return; }
  await setWeaponXp(encWeapon, level.cumulativeXp);
}

// Batch preset: raise every weapon in the current filter to Level 50
// (100,000 XP). Weapons already at or above 100,000 are skipped, never lowered.
async function setAllToReference() {
  const targets = visibleWeaponXpRows();
  if (!targets.length) { setOperationFeedback('weaponXpOperationStatus', 'No weapons are in the current filter.', null, 'info'); return; }
  const items = targets
    .filter(w => !(Number(w.xp) >= TARGET_XP))
    .map(w => ({ scope: w.weapon, xp: TARGET_XP }));
  if (!items.length) { setOperationFeedback('weaponXpOperationStatus', 'All matching weapons are already at Level 50 or above.', null, 'info'); return; }
  if (!await confirmAction(`Raises ${items.length} weapon${items.length === 1 ? '' : 's'} to Level 50 (100,000 XP) in one batch. Weapons already above 100,000 XP are left unchanged.`, { title: 'Raise weapons to level 50?', acceptLabel: 'Raise to level 50', icon: 'check' })) return;
  setOperationFeedback('weaponXpOperationStatus', `Updating ${items.length} weapon XP values…`, null, 'info');
  try {
    const r = await api('/weapon-xp/batch', {
      method: 'POST',
      body: JSON.stringify({ items })
    });
    loadWeaponXp({ refresh: true });
    setOperationFeedback('weaponXpOperationStatus', `Batch complete: ${r.updated} updated, ${r.failed} failed.`, r, r.afterIntegrity.passed && !r.failed ? 'success' : 'error');
  } catch (e) {
    setOperationFeedback('weaponXpOperationStatus', userMessage(e, 'The batch weapon XP update failed.'), e.payload, 'error', e);
    loadWeaponXp({ refresh: true });
  }
}

expose({ WEAPON_META, loadPresets, renderPresets, clearPresetFilters, loadWeaponBuilds, renderWeaponBuildSelector, renderWeaponBuild, renderWeaponBuildRanking, selectWeaponBuild, addWeaponBuildPart, addMissingWeaponBuildBundle, addMissingForOwnedWeapons, loadWeaponXp, renderWeaponXp, clearWeaponXpFilters, setWeaponXp, setWeaponLevel, setAllToReference });

