import { FW, expose } from '../runtime.mjs';
import { entityCard } from '../card-ui.mjs';
import { characterSpeedLabel } from '../game-data.mjs';

// confirmAction was missing from this destructure while both prestige paths
// called it, so every "Apply prestige" click threw "confirmAction is not
// defined" and surfaced as a failed-change banner instead of a confirmation.
const { api, esc, appIcon, actionIcon, technicalDetails, CHARACTER_META, prestigeBonus, PRESTIGE_XP_CAP, readIntegerInput, setOperationFeedback, showLoading, setRenderedHtml, confirmAction, loadErrorHtml } = FW;
function showPage(...args) { return FW.showPage(...args); }

async function loadCharacters() {
  showLoading(document.getElementById('charactersList'), 4, 'Loading characters');
  try {
    const [chars, dash] = await Promise.all([api('/characters'), api('/dashboard')]);
    const activeTag = (dash.character && dash.character.tag) || null;
    const el = document.getElementById('charactersList');
    let html = '<div class="char-hint">Each character has a <b>prestige level</b> (0&ndash;50). Prestige raises the XP cap and grants bonus max health. Use <b>Set prestige</b> to change the level only, or <b>Apply prestige</b> to also set the prestige health rows to match that level. Learned skills are kept, and skill points are tracked <b>per Scav</b> &mdash; use the Skill editor to spend them.</div>';
    html += '<div class="char-cards">';
    for (const c of chars) {
      const meta = CHARACTER_META[c.name] || { name: c.name, icon: '🔹', role: '', blurb: '', health: '?', walk: '?', sprint: '?', skills: [] };
      const lvl = parseInt(c.level, 10) || 0;
      const bonus = prestigeBonus(lvl);
      const totalHealth = (typeof meta.health === 'number') ? meta.health + bonus.health : '?';
      const isActive = c.name === activeTag;
      const xpCap = PRESTIGE_XP_CAP[lvl] != null ? PRESTIGE_XP_CAP[lvl] : null;
      const overCap = xpCap != null && c.xp != null && c.xp > xpCap;
      const xpPct = (xpCap && c.xp != null) ? Math.min(100, Math.round((c.xp / xpCap) * 100)) : null;
      html += entityCard({
        cardClass: `char-card${isActive ? ' active' : ''}`,
        data: { 'character-id': c.characterId },
        iconHtml: `<span class="char-icon">${appIcon(meta.icon)}</span>`,
        eyebrow: meta.role,
        title: meta.name,
        statusHtml: isActive ? '<span class="char-active-badge">Active</span>' : '',
        bodyHtml: `<div class="char-blurb">${esc(meta.blurb)}</div>
        <div class="char-hp">
          <div class="char-hp-total">${bonus.health && typeof totalHealth === 'number' ? '&asymp;' : ''}${totalHealth}<span class="char-hp-unit"> HP</span></div>
          <div class="char-hp-breakdown">base ${meta.health}${bonus.health ? ` + <span class="pos" title="Approximate: the game also adds an unmodelled health modifier per prestige level">&asymp;${bonus.health} prestige</span>` : ''}</div>
        </div>
        <div class="char-stats">
          <div><span class="k">Prestige Lvl</span><span class="v">${lvl}</span></div>
          <div class="stat-speed"><span class="k">Speed</span><span class="v" title="Walk is measured (wiki); max sprint is the game's cap from the game files">${characterSpeedLabel(meta)}</span></div>
          <div class="char-xp-row" style="grid-column: 1 / -1">
            <span class="k">XP</span>
            <span class="v">${c.xp != null ? c.xp.toLocaleString() : 0}${xpCap != null ? ` <small>/ ${xpCap.toLocaleString()} cap</small>` : ''}${overCap ? ' <span class="char-xp-over" title="Exceeds this level\'s XP cap">over cap</span>' : ''}</span>
            ${xpPct != null ? `<span class="char-xp-bar${overCap ? ' over' : ''}"><span class="char-xp-fill" style="width:${xpPct}%"></span></span>` : ''}
          </div>
        </div>
        <div class="char-skills"><span class="k">Skill tiers</span><div class="char-skill-tags">${meta.skills.map(s => `<span class="char-skill-tag">${esc(s)}</span>`).join('')}</div></div>`,
        footerHtml: `<div class="char-control">
          <div class="char-control-group value-editor-pair">
            <span class="char-control-label">LVL</span>
            <input type="number" id="level-${esc(c.characterId)}" value="${lvl}" min="0" max="50" step="1" class="char-control-input value-editor" aria-label="Prestige level for ${esc(meta.name)}">
            <div class="char-control-actions">
              <button type="button" class="btn-primary icon-only" data-value-submit data-action="set-level" data-id="${esc(c.characterId)}" title="Set prestige level">${actionIcon('check')}<span class="sr-only">Set</span></button>
              <button type="button" class="danger-btn icon-only" data-action="apply-prestige" data-id="${esc(c.characterId)}" title="Apply: sets the prestige level AND the prestige health rows to match it (learned skills are kept)">${actionIcon('refresh')}<span class="sr-only">Apply</span></button>
            </div>
          </div>
          <div class="char-control-group value-editor-pair">
            <span class="char-control-label" title="Prestige-cap progress (DataWindow.Limit); does not grant skill points">XP (cap)</span>
            <input type="number" id="xp-${esc(c.characterId)}" value="${esc(c.xp != null ? c.xp : 0)}" min="0" step="1" class="char-control-input value-editor" aria-label="Character XP for ${esc(meta.name)}">
            <div class="char-control-actions">
              <button type="button" class="set icon-only" data-value-submit data-action="set-character-xp" data-id="${esc(c.characterId)}" title="Set prestige-cap XP progress (DataWindow.Limit). Does not grant skill points.">${actionIcon('check')}<span class="sr-only">Set</span></button>
              <button type="button" class="btn-ghost" data-action="show-character" data-id="${esc(c.characterId)}" title="Open skill editor">${actionIcon('arrowRight')}Skill editor</button>
            </div>
          </div>
        </div>`
      });
    }
    html += '</div>';
    setRenderedHtml(el, html);
  } catch (err) {
    setRenderedHtml(document.getElementById('charactersList'), loadErrorHtml('characters', err));
  }
}

async function setLevel(charId) {
  const level = readIntegerInput(document.getElementById(`level-${charId}`), 'Prestige level', { min: 0, max: 50 });
  const result = await api(`/characters/${charId}/level`, {
    method: 'PUT',
    body: JSON.stringify({ level })
  });
  setOperationFeedback('charactersOperationStatus', `Prestige level set to ${level}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacters();
}

async function prestige(charId) {
  const level = readIntegerInput(document.getElementById(`level-${charId}`), 'Prestige level', { min: 0, max: 50 });
  if (!await confirmAction(`Sets prestige to level ${level} and rewrites this character's prestige health rows to match (rows above that level are removed). Learned skills are kept.`, { title: 'Apply prestige?', acceptLabel: 'Apply prestige', tone: 'danger', icon: 'refresh' })) return;
  const result = await api('/characters/prestige', {
    method: 'POST',
    body: JSON.stringify({ characterId: charId, targetLevel: level })
  });
  setOperationFeedback('charactersOperationStatus', `Prestige applied at level ${level}; ${result.skillsUpdated} prestige health rows set, ${result.skillsDeleted || 0} removed.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacters();
}

async function setCharXp(charId) {
  const xp = readIntegerInput(document.getElementById(`xp-${charId}`), 'Character XP', { min: 0 });
  const result = await api(`/characters/${charId}/xp`, {
    method: 'PUT',
    body: JSON.stringify({ xp })
  });
  setOperationFeedback('charactersOperationStatus', `Character XP set to ${xp.toLocaleString()}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacters();
}

// ---- Per-character detail page (SkillV2 tree) ----

// Client-side staging for the skill tree. `tree` is the last GET /skill-tree
// payload; `staged` maps tag -> desired {owned, enabled} only where it differs
// from the saved state. Nothing is written until applySkillTree().
const skillTreeState = { charId: null, tree: null, staged: new Map(), nodes: new Map() };

function indexSkillTree(tree) {
  const nodes = new Map();
  (tree.tiers || []).forEach(t => (t.skills || []).forEach(s => nodes.set(s.tag, { kind: 'skill', tier: t.tier, cost: s.cost, owned: !!s.owned, enabled: !!s.enabled, free: false, ref: s })));
  (tree.passives || []).forEach(p => nodes.set(p.tag, { kind: 'passive', order: p.order, cost: p.cost, owned: !!p.owned, enabled: !!p.owned, free: false, ref: p }));
  (tree.extras || []).forEach(x => nodes.set(x.tag, { kind: 'head', cost: x.cost, owned: !!x.owned, enabled: !!x.equipped, free: !!x.free, ref: x }));
  return nodes;
}

function skillNow(tag) {
  const base = skillTreeState.nodes.get(tag);
  const st = skillTreeState.staged.get(tag);
  return st ? { owned: st.owned, enabled: st.enabled } : { owned: base.owned, enabled: base.enabled };
}

function stageSkillState(tag, owned, enabled) {
  const base = skillTreeState.nodes.get(tag);
  const isPassive = base.kind === 'passive';
  const next = { owned: !!owned, enabled: owned ? (isPassive ? true : !!enabled) : false };
  if (next.owned === base.owned && next.enabled === base.enabled) skillTreeState.staged.delete(tag);
  else skillTreeState.staged.set(tag, next);
}

function skillSpent() {
  let spent = 0;
  for (const [tag, n] of skillTreeState.nodes) if (skillNow(tag).owned) spent += n.cost;
  return spent;
}

function tierSkills(tier) {
  const t = (skillTreeState.tree.tiers || []).find(x => x.tier === tier);
  return t ? t.skills || [] : [];
}

function anyOwned(tags) { return tags.some(tag => skillNow(tag).owned); }

function tierUnlockedNow(tier) {
  if (tier <= 1) return true;
  const prev = tierSkills(tier - 1);
  if (prev.length) return anyOwned(prev.map(s => s.tag));
  return anyOwned((skillTreeState.tree.extras || []).map(x => x.tag));
}

function tierHasAnyOwned(tier) { return anyOwned(tierSkills(tier).map(s => s.tag)); }

// Returns { ok, reason } for an operation on a tag under the staged state.
function skillRule(tag, op) {
  const tree = skillTreeState.tree;
  const n = skillTreeState.nodes.get(tag);
  const now = skillNow(tag);
  const after = tree.points.earned - skillSpent();
  const no = reason => ({ ok: false, reason });
  if (op === 'buy') {
    if (now.owned) return no('Already owned.');
    if (n.kind === 'skill' && !tierUnlockedNow(n.tier)) return no(`Locked: own a Tier ${romanTier(n.tier - 1)} skill first.`);
    if (n.kind === 'passive' && n.order > 1) {
      const prev = (tree.passives || []).find(p => p.order === n.order - 1);
      if (prev && !skillNow(prev.tag).owned) return no(`Passives are bought in order: buy passive ${n.order - 1} first.`);
    }
    if (n.cost > after) return no(`Not enough points (costs ${n.cost}, ${after} available).`);
    return { ok: true, reason: `Buy for ${n.cost} point${n.cost === 1 ? '' : 's'}.` };
  }
  if (op === 'refund') {
    if (!now.owned) return no('Not owned.');
    if (n.kind === 'head') {
      if (n.free) return no('The default head is free and cannot be refunded.');
      if (now.enabled) return no('This head is equipped. Equip another head first.');
    }
    if (n.kind === 'skill') {
      const siblings = tierSkills(n.tier).filter(s => s.tag !== tag);
      if (!anyOwned(siblings.map(s => s.tag)) && tierHasAnyOwned(n.tier + 1)) return no(`Blocked: refunding this would orphan Tier ${romanTier(n.tier + 1)}. Refund the higher tier first.`);
    }
    if (n.kind === 'passive') {
      const next = (tree.passives || []).find(p => p.order === n.order + 1);
      if (next && skillNow(next.tag).owned) return no(`Blocked: passive ${n.order + 1} depends on this one. Refund it first.`);
    }
    return { ok: true, reason: `Refund ${n.cost} point${n.cost === 1 ? '' : 's'}.` };
  }
  if (op === 'activate') {
    if (!now.owned) return no('Buy this skill first.');
    if (now.enabled) return no('Already active.');
    return { ok: true, reason: 'Activate (deactivates the other skill in this tier).' };
  }
  if (op === 'equip') {
    if (!now.owned) return no('Buy this head first.');
    if (now.enabled) return no('Already equipped.');
    return { ok: true, reason: 'Equip (unequips the current head).' };
  }
  if (op === 'deactivate') {
    if (!now.enabled) return no('Not active.');
    return { ok: true, reason: 'Deactivate (stays owned).' };
  }
  return no('Unknown action.');
}

function romanTier(n) { return ['', 'I', 'II', 'III', 'IV', 'V'][n] || String(n); }

function stageSkill(control) {
  if (control.getAttribute('aria-disabled') === 'true') return;
  const tag = control.dataset.tag;
  const op = control.dataset.op;
  if (!skillTreeState.nodes.has(tag)) return;
  const rule = skillRule(tag, op);
  if (!rule.ok) return;
  const n = skillTreeState.nodes.get(tag);
  const now = skillNow(tag);
  if (op === 'buy') stageSkillState(tag, true, false);
  else if (op === 'refund') stageSkillState(tag, false, false);
  else if (op === 'activate') {
    if (n.kind === 'skill') {
      for (const sib of tierSkills(n.tier)) if (sib.tag !== tag && skillNow(sib.tag).enabled) stageSkillState(sib.tag, true, false);
    }
    stageSkillState(tag, true, true);
  } else if (op === 'equip') {
    for (const [otherTag, other] of skillTreeState.nodes) if (other.kind === 'head' && otherTag !== tag && skillNow(otherTag).enabled) stageSkillState(otherTag, true, false);
    stageSkillState(tag, true, true);
  } else if (op === 'deactivate') stageSkillState(tag, now.owned, false);
  renderSkillTree({ focusTag: tag, focusOp: op });
}

function discardSkillChanges() {
  skillTreeState.staged.clear();
  renderSkillTree({});
}

function skillChanges() {
  return [...skillTreeState.staged].map(([tag, v]) => ({ tag, owned: v.owned, enabled: v.enabled }));
}

function skillBtn(tag, op, label, extraClass = '') {
  const rule = skillRule(tag, op);
  return `<button type="button" class="sk-btn ${extraClass}" data-action="skill-stage" data-tag="${esc(tag)}" data-op="${op}" aria-disabled="${rule.ok ? 'false' : 'true'}" title="${esc(rule.reason)}">${esc(label)}</button>`;
}

function skillTileHtml(s, tier) {
  const now = skillNow(s.tag);
  const base = skillTreeState.nodes.get(s.tag);
  const staged = skillTreeState.staged.has(s.tag);
  const unlocked = tierUnlockedNow(tier);
  const modeCls = s.mode === 'TRIGGERED' ? 'triggered' : 'always';
  const buttons = !now.owned
    ? skillBtn(s.tag, 'buy', `Buy (${s.cost})`, 'primary')
    : `${now.enabled ? skillBtn(s.tag, 'deactivate', 'Deactivate') : skillBtn(s.tag, 'activate', 'Activate', 'primary')}${skillBtn(s.tag, 'refund', `Refund (${s.cost})`, 'danger')}`;
  const state = now.enabled ? 'Active' : now.owned ? 'Owned, inactive' : unlocked ? 'Not owned' : 'Locked';
  return `<div class="sk-tile${now.enabled ? ' enabled' : ''}${now.owned ? ' owned' : ''}${staged ? ' staged' : ''}${unlocked ? '' : ' locked'}" data-skill-tag="${esc(s.tag)}">
    <div class="sk-tile-head"><span class="sk-name">${esc(s.name)}</span><span class="sk-badge ${modeCls}">${esc(s.mode)}</span></div>
    <p class="sk-desc">${esc(s.description || '')}</p>
    <div class="sk-meta"><span class="sk-cost">${s.cost} pt${s.cost === 1 ? '' : 's'}</span><span class="sk-state">${esc(state)}</span>${staged ? `<span class="sk-badge staged">Staged${base.owned !== now.owned ? (now.owned ? ': buy' : ': refund') : (now.enabled ? ': activate' : ': deactivate')}</span>` : ''}</div>
    <div class="sk-actions">${buttons}</div>
  </div>`;
}

function extraTileHtml(x) {
  const now = skillNow(x.tag);
  const staged = skillTreeState.staged.has(x.tag);
  const buttons = !now.owned
    ? skillBtn(x.tag, 'buy', `Buy (${x.cost})`, 'primary')
    : `${now.enabled ? '' : skillBtn(x.tag, 'equip', 'Equip', 'primary')}${x.free ? '' : skillBtn(x.tag, 'refund', `Refund (${x.cost})`, 'danger')}`;
  const stagedLabel = skillTreeState.nodes.get(x.tag);
  const stagedText = !staged ? '' : stagedLabel.owned !== now.owned ? (now.owned ? 'buy' : 'refund') : (now.enabled ? 'equip' : 'unequip');
  return `<div class="sk-tile${now.owned ? ' owned' : ''}${now.enabled ? ' enabled' : ''}${staged ? ' staged' : ''}" data-skill-tag="${esc(x.tag)}">
    <div class="sk-tile-head"><span class="sk-name">${esc(x.name)}</span><span class="sk-badge always">HEAD</span></div>
    <p class="sk-desc">${esc(x.description || '')}</p>
    <div class="sk-meta"><span class="sk-cost">${x.free ? 'Free' : `${x.cost} pt${x.cost === 1 ? '' : 's'}`}</span><span class="sk-state">${now.owned ? 'Owned' : 'Not owned'}</span>${now.enabled ? '<span class="sk-badge equipped" title="The equipped head (CharacterSkills State 1)">Equipped</span>' : ''}${staged ? `<span class="sk-badge staged">Staged: ${stagedText}</span>` : ''}</div>
    <div class="sk-actions">${buttons}</div>
  </div>`;
}

function tierStatus(t) {
  if (!tierUnlockedNow(t.tier)) return 'LOCKED';
  if (t.skills && t.skills.length) return t.skills.some(s => skillNow(s.tag).enabled) ? 'ACTIVE' : 'INACTIVE';
  return (skillTreeState.tree.extras || []).some(x => skillNow(x.tag).owned) ? 'ACTIVE' : 'INACTIVE';
}

function skillTreeHtml() {
  const tree = skillTreeState.tree;
  const pts = tree.points;
  const spent = skillSpent();
  const after = pts.earned - spent;
  const changes = skillChanges();
  const total = pts.fullTreeCost || 1;
  const pct = Math.max(0, Math.min(100, Math.round((after / total) * 100)));
  const xpPer = (pts.xpPerPoint || 10000).toLocaleString();
  let html = `<div class="sk-points">
    <div class="sk-points-main"><span class="sk-points-label">Points</span> <strong class="sk-points-value">${after}</strong><span class="sk-points-total"> / ${pts.fullTreeCost}</span> <span class="sk-points-rate">${xpPer} XP per point</span></div>
    <div class="sk-bar" role="progressbar" aria-label="Skill points available" aria-valuemin="0" aria-valuemax="${pts.fullTreeCost}" aria-valuenow="${Math.max(0, after)}"><span class="sk-bar-fill" style="width:${pct}%"></span></div>
    <div class="sk-points-break">Earned <b>${pts.earned}</b> &middot; Spent <b>${spent}</b>${changes.length ? ` &middot; <span class="sk-after">Saved: ${pts.available} available, ${after} after apply</span>` : ''}</div>
    <div class="sk-grant">
      <label class="sk-grant-label" for="grant-points-input">Grant points <input type="number" id="grant-points-input" class="value-editor sk-grant-input" value="1" min="1" max="600" step="1" aria-describedby="grant-points-help"></label>
      <button type="button" class="btn-ghost sk-grant-btn" data-action="grant-skill-points" data-id="${esc(skillTreeState.charId)}">${actionIcon('check')}Grant points</button>
      <span class="sk-grant-help" id="grant-points-help">Adds N &times; 10,000 XP to this Scav's lifetime (Persistent) XP &mdash; verified in-game to convert to skill points.</span>
    </div>
    ${pts.migrated === false ? '<div class="sk-note">This save has no SkillV2 migration data, so earned points are derived from character XP only.</div>' : ''}
  </div>`;
  html += `<div class="sk-section"><h4 class="sk-heading">Active skills</h4>`;
  for (const t of tree.tiers || []) {
    const status = tierStatus(t);
    html += `<section class="sk-tier ${status.toLowerCase()}" aria-label="Tier ${romanTier(t.tier)} ${esc(t.name)}">
      <header class="sk-tier-head"><span class="sk-roman">${romanTier(t.tier)}</span><div class="sk-tier-title"><span class="sk-tier-name">${esc(t.name)}</span>${t.drawback ? `<span class="sk-drawback"><b>Drawback:</b> ${esc(t.drawback)}</span>` : ''}</div><span class="sk-status ${status.toLowerCase()}">${status}</span></header>
      <div class="sk-tiles">${(t.skills || []).map(s => skillTileHtml(s, t.tier)).join('')}${!(t.skills || []).length && (tree.extras || []).length ? (tree.extras || []).map(extraTileHtml).join('') : ''}</div>
    </section>`;
  }
  html += '</div>';
  html += `<div class="sk-section"><h4 class="sk-heading">Passive skills</h4><ol class="sk-passives">`;
  for (const p of tree.passives || []) {
    const now = skillNow(p.tag);
    const staged = skillTreeState.staged.has(p.tag);
    const locked = !now.owned && !skillRule(p.tag, 'buy').ok && /in order/.test(skillRule(p.tag, 'buy').reason);
    const btn = now.owned ? skillBtn(p.tag, 'refund', `Refund (${p.cost})`, 'danger') : skillBtn(p.tag, 'buy', `Buy (${p.cost})`, 'primary');
    html += `<li class="sk-passive${now.owned ? ' owned' : ''}${staged ? ' staged' : ''}${locked ? ' locked' : ''}" data-skill-tag="${esc(p.tag)}"><span class="sk-order">${p.order}</span><div class="sk-passive-body"><span class="sk-name">${esc(p.name)}</span><p class="sk-desc">${esc(p.description || '')}</p></div><div class="sk-passive-side"><span class="sk-cost">${p.cost} pts</span><span class="sk-state">${now.owned ? 'Owned' : locked ? 'Locked by order' : 'Not owned'}</span>${staged ? `<span class="sk-badge staged">Staged: ${now.owned ? 'buy' : 'refund'}</span>` : ''}${btn}</div></li>`;
  }
  html += '</ol></div>';
  html += `<div class="sk-apply-bar"><span class="sk-pending" role="status">${changes.length ? `${changes.length} staged change${changes.length === 1 ? '' : 's'}` : 'No staged changes'}</span>
    <button type="button" class="btn-ghost" data-action="discard-skill-changes"${changes.length ? '' : ' disabled'}>Discard</button>
    <button type="button" class="hub-btn unlock-btn sk-apply" data-action="apply-skill-tree" data-id="${esc(skillTreeState.charId)}"${changes.length ? '' : ' disabled'}>${actionIcon('save')}Apply skill changes</button></div>`;
  const other = tree.otherRows || [];
  if (other.length) {
    html += `<details class="sk-other"><summary>Other skill rows (${other.length}, read-only)</summary><ul>${other.map(r => `<li><code>${esc(r.name)}</code> <span>state ${esc(r.state)}</span></li>`).join('')}</ul></details>`;
  }
  return html;
}

function renderSkillTree({ focusTag, focusOp } = {}) {
  const root = document.getElementById('skillTreeRoot');
  if (!root || !skillTreeState.tree) return;
  const grantInput = document.getElementById('grant-points-input');
  const grantValue = grantInput ? grantInput.value : null;
  setRenderedHtml(root, skillTreeHtml());
  const grantNext = document.getElementById('grant-points-input');
  if (grantNext && grantValue != null) grantNext.value = grantValue;
  if (focusTag) {
    const btns = [...root.querySelectorAll('[data-action="skill-stage"]')].filter(b => b.dataset.tag === focusTag);
    const target = btns.find(b => b.dataset.op === focusOp && b.getAttribute('aria-disabled') !== 'true') || btns.find(b => b.getAttribute('aria-disabled') !== 'true') || btns[0];
    if (target) target.focus();
  }
}

async function showCharacter(charId) {
  showPage('character', { param: charId });
  await loadCharacterDetail(charId);
}

async function loadCharacterDetail(charId) {
  const el = document.getElementById('characterDetail');
  showLoading(el, 3, 'Loading character');
  try {
    const chars = await api('/characters');
    const c = chars.find(x => x.characterId === charId) || { characterId: charId, name: charId, level: 0, xp: 0 };
    const [details, treeResult] = await Promise.all([
      api(`/characters/${charId}/details`),
      api(`/characters/${charId}/skill-tree`).then(tree => ({ tree }), error => ({ error }))
    ]);
    skillTreeState.charId = charId;
    skillTreeState.staged.clear();
    skillTreeState.tree = treeResult.tree && treeResult.tree.points && Array.isArray(treeResult.tree.tiers) ? treeResult.tree : null;
    skillTreeState.nodes = skillTreeState.tree ? indexSkillTree(skillTreeState.tree) : new Map();
    renderCharacterDetail(c, details, treeResult.error || (skillTreeState.tree ? null : new Error('Skill tree response was empty.')));
  } catch (err) {
    setRenderedHtml(el, loadErrorHtml('character details', err));
  }
}

function renderCharacterDetail(c, details, treeError) {
  const el = document.getElementById('characterDetail');
  const meta = CHARACTER_META[c.name] || { name: c.name.replace('Pawn.Player.', ''), icon: '🔹', role: '', blurb: '', health: '?', walk: '?', sprint: '?' };
  const lvl = parseInt(c.level, 10) || 0;
  const bonus = prestigeBonus(lvl);
  const totalHealth = (typeof meta.health === 'number') ? meta.health + bonus.health : '?';
  const tree = skillTreeState.tree;
  const prestigeSkills = tree && Array.isArray(tree.prestigeRows)
    ? tree.prestigeRows
    : (details.skills || []).filter(s => s.name.startsWith('PlayerSkill.Prestige.'));
  const detailXp = details.xp != null ? details.xp : c.xp;
  const detailXpCap = PRESTIGE_XP_CAP[lvl] != null ? PRESTIGE_XP_CAP[lvl] : null;
  const detailOverCap = detailXpCap != null && detailXp != null && detailXp > detailXpCap;

  let html = `<button class="char-back btn-ghost" data-action="show-page" data-page-target="characters">${actionIcon('arrowLeft')}Back to characters</button>`;
  html += `<div class="char-detail-head">
    <span class="char-icon">${appIcon(meta.icon)}</span>
    <div>
      <div class="char-name">${esc(meta.name)}</div>
      <div class="char-role">${esc(meta.role)}</div>
    </div>
  </div>`;
  html += `<div class="char-blurb" style="margin-bottom:.75rem">${esc(meta.blurb)}</div>`;
  html += `<div class="char-detail-stats">
    <span>Prestige Lvl: <b>${lvl}</b></span>
    <span>Speed: <b>${typeof meta.walk === 'number' ? characterSpeedLabel(meta) : '?'}</b></span>
    <span>Total Health: <b>${bonus.health && typeof totalHealth === 'number' ? '&asymp;' : ''}${totalHealth}</b>${bonus.health ? ` <small class="pos" title="Approximate: the game also adds an unmodelled health modifier per prestige level">(&asymp;+${bonus.health})</small>` : ''}</span>
    <span>XP: <b>${detailXp != null ? detailXp.toLocaleString() : 0}</b>${detailXpCap != null ? ` <small>/ ${detailXpCap.toLocaleString()} cap</small>` : ''}${detailOverCap ? ' <span class="char-xp-over" title="Exceeds this level\'s XP cap">over cap</span>' : ''}</span>
  </div>`;
  html += `<div class="char-detail-actions">
    <div class="value-editor-pair">
      <label>Prestige level <input type="number" class="char-level-input value-editor" id="d-level-${esc(c.characterId)}" value="${lvl}" min="0" max="50" step="1" aria-label="Prestige level for ${esc(meta.name)}"></label>
      <button type="button" class="btn-primary" data-value-submit data-action="set-detail-level" data-id="${esc(c.characterId)}">${actionIcon('check')}Set prestige</button>
      <button type="button" class="danger-btn" data-action="detail-prestige" data-id="${esc(c.characterId)}" title="Sets the prestige level AND the prestige health rows to match it (learned skills are kept)">${actionIcon('refresh')}Apply Prestige</button>
    </div>
    <div class="value-editor-pair">
      <label title="Prestige-cap progress (DataWindow.Limit). Does not grant skill points.">Prestige XP progress <input type="number" class="char-xp-input value-editor" id="d-xp-${esc(c.characterId)}" value="${esc(details.xp != null ? details.xp : c.xp)}" min="0" step="1" aria-label="Prestige-cap XP progress (DataWindow.Limit) for ${esc(meta.name)}; does not grant skill points"></label>
      <button type="button" class="set" data-value-submit data-action="set-detail-xp" data-id="${esc(c.characterId)}" title="Sets prestige-cap progress (DataWindow.Limit). Does not grant skill points; use Grant points in the skill tree.">${actionIcon('check')}Set XP</button>
    </div>
  </div>`;

  html += `<h3 class="char-section-heading">Skills</h3>`;
  html += `<p class="char-hint" style="margin-bottom:1rem">Skill points are per Scav. Stage Buy / Refund / Activate / Deactivate changes, check the points after apply, then press <b>Apply skill changes</b>. Tier N unlocks once any Tier N&minus;1 skill is owned, passives are bought in order, and only one skill per tier can be active. Prestige does not reset learned skills.</p>`;
  html += tree ? '<div id="skillTreeRoot" class="sk-root"></div>' : `<div id="skillTreeRoot" class="sk-root">${loadErrorHtml('skill tree', treeError || new Error('Unavailable'))}</div>`;

  if (prestigeSkills.length) {
    const healthSkills = prestigeSkills.filter(s => s.name.includes('.Health.'));
    const otherSkills = prestigeSkills.filter(s => !s.name.includes('.Health.'));
    const node = (s, label, title) => `<button type="button" class="skill-node prestige ${s.state ? 'on' : ''}" data-action="toggle-skill" data-skill="${encodeURIComponent(s.name)}" aria-pressed="${s.state ? 'true' : 'false'}" title="${esc(title)}"><span>${esc(label)}</span></button>`;
    html += `<h3 class="char-section-heading spaced">Prestige bonuses</h3>`;
    html += `<p class="char-hint" style="margin-bottom:1rem">These flags mirror the prestige level set above (one health row per level, from 2). They're normally kept in sync by Apply Prestige &mdash; edit them directly only if you know what you're doing.</p>`;
    html += '<div class="skill-tracks">';
    if (healthSkills.length) {
      html += `<div class="skill-track"><div class="skill-track-title">Health Bonus <span class="skill-track-sub">(one row per prestige level)</span></div><div class="skill-nodes no-sequence">`;
      healthSkills.forEach(s => {
        const lv = s.name.split('.').pop();
        html += node(s, lv, `Prestige level ${parseInt(lv, 10)}`);
      });
      html += '</div></div>';
    }
    if (otherSkills.length) {
      html += `<div class="skill-track"><div class="skill-track-title">Other prestige rows</div><div class="skill-nodes no-sequence">`;
      otherSkills.forEach(s => { html += node(s, s.name.replace('PlayerSkill.Prestige.', ''), s.name); });
      html += '</div></div>';
    }
    html += '</div>';
    html += `<div style="margin-top:1.25rem"><button class="hub-btn unlock-btn" data-action="apply-skills" data-id="${esc(c.characterId)}">${actionIcon('save')}Apply prestige bonus flags</button></div>`;
  }

  setRenderedHtml(el, html);
  if (tree) renderSkillTree({});
}

// Prestige bonus flags are the only remaining free-form toggles.
function toggleSkillNode(node) {
  node.classList.toggle('on');
  node.setAttribute('aria-pressed', node.classList.contains('on') ? 'true' : 'false');
}

async function applyDetailSkills(charId) {
  const nodes = document.querySelectorAll('#characterDetail .skill-node');
  const skills = Array.from(nodes).map(n => ({
    name: decodeURIComponent(n.dataset.skill),
    state: n.classList.contains('on')
  }));
  const result = await api(`/characters/${charId}/skills`, {
    method: 'POST',
    body: JSON.stringify({ skills })
  });
  setOperationFeedback('characterOperationStatus', `${result.skillsUpdated} prestige bonus flags applied.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

async function applySkillTree(charId) {
  const skills = skillChanges();
  if (!skills.length) return;
  const result = await api(`/characters/${charId}/skill-tree`, {
    method: 'POST',
    body: JSON.stringify({ skills })
  });
  const pts = result.points;
  const summary = pts ? ` ${pts.available} point${pts.available === 1 ? '' : 's'} available.` : '';
  setOperationFeedback('characterOperationStatus', `${skills.length} skill change${skills.length === 1 ? '' : 's'} applied.${summary}`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

async function grantSkillPoints(charId) {
  const points = readIntegerInput(document.getElementById('grant-points-input'), 'Skill points', { min: 1, max: 600 });
  const result = await api(`/characters/${charId}/skill-points`, {
    method: 'POST', body: JSON.stringify({ points })
  });
  const avail = result.points ? ` ${result.points.available} point${result.points.available === 1 ? '' : 's'} available.` : '';
  const warn = Array.isArray(result.warnings) && result.warnings.length ? ` ${result.warnings.join(' ')}` : '';
  setOperationFeedback('characterOperationStatus', `Granted ${points} skill point${points === 1 ? '' : 's'} (+${(points * 10000).toLocaleString()} XP).${avail}${warn}`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

async function setDetailLevel(charId) {
  const level = readIntegerInput(document.getElementById(`d-level-${charId}`), 'Prestige level', { min: 0, max: 50 });
  const result = await api(`/characters/${charId}/level`, {
    method: 'PUT', body: JSON.stringify({ level })
  });
  setOperationFeedback('characterOperationStatus', `Prestige level set to ${level}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

async function detailPrestige(charId) {
  const level = readIntegerInput(document.getElementById(`d-level-${charId}`), 'Prestige level', { min: 0, max: 50 });
  if (!await confirmAction(`Sets prestige to level ${level} and rewrites this character's prestige health rows to match (rows above that level are removed). Learned skills are kept.`, { title: 'Apply prestige?', acceptLabel: 'Apply prestige', tone: 'danger', icon: 'refresh' })) return;
  const result = await api('/characters/prestige', {
    method: 'POST', body: JSON.stringify({ characterId: charId, targetLevel: level })
  });
  setOperationFeedback('characterOperationStatus', `Prestige applied at level ${level}; ${result.skillsUpdated} prestige health rows set, ${result.skillsDeleted || 0} removed.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

async function setDetailXp(charId) {
  const xp = readIntegerInput(document.getElementById(`d-xp-${charId}`), 'Character XP', { min: 0 });
  const result = await api(`/characters/${charId}/xp`, {
    method: 'PUT', body: JSON.stringify({ xp })
  });
  setOperationFeedback('characterOperationStatus', `Character XP set to ${xp.toLocaleString()}.`, result, result.afterIntegrity.passed ? 'success' : 'error');
  loadCharacterDetail(charId);
}

expose({ loadCharacters, setLevel, prestige, setCharXp, showCharacter, loadCharacterDetail, setDetailLevel, detailPrestige, setDetailXp, toggleSkillNode, applyDetailSkills, grantSkillPoints, stageSkill, discardSkillChanges, applySkillTree });

