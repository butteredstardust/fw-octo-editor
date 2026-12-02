const { runShell } = require('../../utils/validation');
const { getSavePaths } = require('./paths');
const { toInteger, sqlStr, requireChangedRows } = require('./validators');
const { withWriteReceipt } = require('./receipt');
const SKILLS_V2_DATA = require('../../data/skills-v2.canonical.json');

// SkillV2 (Nov 2026 update): each Scav has 4 tiers + 10 passives (+ Gunhead
// heads). Ownership is a CharacterSkills row (State 0 = owned/inactive,
// 1 = enabled); there is no stored points counter -- points are derived from
// UserSettings + Counter.XP (see computePoints). Gunhead heads follow the same
// State rule but exactly ONE head is equipped (State 1) at a time (verified
// in-game 2026-12-02); Characters.ActiveSkill is NOT used for heads. The canonical file is
// extracted out-of-repo from the game's SkillV2 assets and validated at load
// time so a corrupted/hand-edited copy fails fast at boot.

const XP_PER_POINT = 10000;
const TIER_COUNT = 4;
const PASSIVE_COUNT = 10;
const CHARACTER_KEYS = ['Girl', 'BagMan', 'Shaman', 'MaskMan', 'Gunhead', 'OldMan'];
const SKILL_TAG_RE = /^Skill\.SkillId\.V2\.[A-Za-z]+\.[A-Za-z0-9]+$/;
const HEAD_TAG_RE = /^PlayerSkill\.Gunhead\.Head\.[A-Z]+\d+$/;
const FREE_HEAD_TAG = 'PlayerSkill.Gunhead.Head.SMG05';
const PRESTIGE_PREFIX = 'PlayerSkill.Prestige.';
const MAX_REQUEST_ENTRIES = 60;
const MAX_GRANT_POINTS = 600;

function fail(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

function malformed(detail) {
  return new Error(`skills-v2.canonical.json is malformed: ${detail}`);
}

function checkCost(cost, where) {
  if (!Number.isSafeInteger(cost) || cost < 0) throw malformed(`${where} has an invalid cost ${JSON.stringify(cost)}`);
}

function buildModel(key, raw, seenTags) {
  const claim = (tag, re, where) => {
    if (typeof tag !== 'string' || !re.test(tag)) throw malformed(`${where} has an invalid tag ${JSON.stringify(tag)}`);
    if (seenTags.has(tag)) throw malformed(`duplicate tag ${tag}`);
    seenTags.add(tag);
  };
  if (!raw || !Array.isArray(raw.tiers) || raw.tiers.length !== TIER_COUNT) throw malformed(`${key} must have ${TIER_COUNT} tiers`);
  if (!Array.isArray(raw.passives) || raw.passives.length !== PASSIVE_COUNT) throw malformed(`${key} must have ${PASSIVE_COUNT} passives`);
  const tagMap = new Map();
  const tiers = raw.tiers.map((tier, index) => {
    if (!tier || tier.tier !== index + 1 || !Array.isArray(tier.skills)) throw malformed(`${key} tier ${index + 1} is out of order or has no skills array`);
    const skills = tier.skills.map(skill => {
      claim(skill.tag, SKILL_TAG_RE, `${key} tier ${tier.tier}`);
      if (!skill.tag.startsWith(`Skill.SkillId.V2.${key}.`)) throw malformed(`${skill.tag} does not belong to ${key}`);
      checkCost(skill.cost, skill.tag);
      const entry = { ...skill, kind: 'skill', tier: tier.tier };
      tagMap.set(skill.tag, entry);
      return entry;
    });
    return { ...tier, skills };
  });
  const passives = raw.passives.map((passive, index) => {
    claim(passive.tag, SKILL_TAG_RE, `${key} passive ${index + 1}`);
    if (!passive.tag.startsWith(`Skill.SkillId.V2.${key}.`)) throw malformed(`${passive.tag} does not belong to ${key}`);
    if (passive.order !== index + 1) throw malformed(`${key} passive ${passive.tag} has order ${passive.order}, expected ${index + 1}`);
    checkCost(passive.cost, passive.tag);
    const entry = { ...passive, kind: 'passive' };
    tagMap.set(passive.tag, entry);
    return entry;
  });
  const extras = (raw.extras || []).map(extra => {
    if (extra.kind !== 'head') throw malformed(`${key} extra ${extra.tag} has unsupported kind ${extra.kind}`);
    claim(extra.tag, HEAD_TAG_RE, `${key} extras`);
    checkCost(extra.cost, extra.tag);
    const entry = { ...extra, kind: 'head', free: extra.cost === 0 };
    tagMap.set(extra.tag, entry);
    return entry;
  });
  if (extras.length && key !== 'Gunhead') throw malformed(`${key} must not have extras`);
  if (key === 'Gunhead') {
    if (tiers[0].skills.length !== 0) throw malformed('Gunhead tier 1 must have no skills (heads are extras)');
    if (!extras.some(extra => extra.tag === FREE_HEAD_TAG && extra.free)) throw malformed(`Gunhead is missing the free head ${FREE_HEAD_TAG}`);
  }
  const fullTreeCost = [...tagMap.values()].reduce((sum, entry) => sum + entry.cost, 0);
  return { key, displayName: raw.displayName, tiers, passives, extras, tagMap, fullTreeCost };
}

function loadModels(data) {
  if (!data || typeof data.characters !== 'object' || !data.characters) throw malformed('missing characters');
  const keys = Object.keys(data.characters);
  if (keys.length !== CHARACTER_KEYS.length || CHARACTER_KEYS.some(k => !keys.includes(k))) {
    throw malformed(`expected exactly the characters ${CHARACTER_KEYS.join(', ')}`);
  }
  const seen = new Set();
  const models = new Map();
  for (const key of CHARACTER_KEYS) models.set(key, buildModel(key, data.characters[key], seen));
  return models;
}

const MODELS = loadModels(SKILLS_V2_DATA);

function characterKeyFromTag(gameplayTag) {
  return typeof gameplayTag === 'string' ? gameplayTag.replace(/^Pawn\.Player\./, '') : null;
}

function getModel(characterKey) {
  const model = MODELS.get(characterKey);
  if (!model) throw fail(`No SkillV2 tree exists for character ${JSON.stringify(characterKey)}`, 422);
  return model;
}

// ---- Pure helpers -----------------------------------------------------------

function toRowMap(rows) {
  const map = new Map();
  for (const row of rows || []) map.set(row.name, Number(row.state) === 1 ? 1 : 0);
  return map;
}

function isOwned(entry, rowMap) {
  return rowMap.has(entry.tag) || entry.free === true;
}

function spentFor(model, ownedTags) {
  let spent = 0;
  for (const tag of ownedTags) {
    const entry = model.tagMap.get(tag);
    if (entry) spent += entry.cost;
  }
  return spent;
}

// earned = legacy points (migration) + 1 per 10,000 XP gained since migration.
// The newPoints rule is VERIFIED in-game (2026-12-02 probe): adding 100,000 to a
// Scav's DataWindow.Persistent Counter.XP (and 200,000 to TugOfWar, which is
// ignored) raised the displayed points 43 -> 53, i.e. +1 per 10,000 Persistent XP.
// DataWindow.Limit (prestige-cap progress) does not grant points.
// `minPoints` is the migration floor (Gunhead = 30). Unmigrated saves
// (no LegacyXP/LegacyRate) earn only from raw XP.
function computePoints({ legacyXp = null, legacyRate = null, minPoints = null, persistentXp = 0, spent = 0, fullTreeCost = 0 } = {}) {
  const persistent = Number.isFinite(persistentXp) ? Math.max(0, persistentXp) : 0;
  const migrated = Number.isFinite(legacyXp) && Number.isFinite(legacyRate) && legacyRate > 0;
  const floorPoints = Number.isFinite(minPoints) ? minPoints : null;
  const legacyPoints = migrated ? Math.max(Math.floor(legacyXp / legacyRate), floorPoints || 0) : 0;
  const newXp = migrated ? Math.max(0, persistent - legacyXp) : persistent;
  const newPoints = Math.floor(newXp / XP_PER_POINT);
  const earned = legacyPoints + newPoints;
  return {
    earned,
    spent,
    available: earned - spent,
    fullTreeCost,
    xpPerPoint: XP_PER_POINT,
    legacyXp: migrated ? legacyXp : null,
    legacyRate: migrated ? legacyRate : null,
    minPoints: floorPoints,
    legacyPoints,
    persistentXp: persistent,
    newXp,
    newPoints,
    migrated
  };
}

function tierUnlocked(model, tierNumber, ownedSet) {
  if (tierNumber <= 1) return true;
  const previous = model.tiers[tierNumber - 2];
  if (previous.skills.length) return previous.skills.some(skill => ownedSet.has(skill.tag));
  return model.extras.some(extra => ownedSet.has(extra.tag));
}

function ownedSetFrom(model, rowMap) {
  const owned = new Set();
  for (const entry of model.tagMap.values()) if (isOwned(entry, rowMap)) owned.add(entry.tag);
  return owned;
}

// Merge the canonical tree with the character's CharacterSkills rows.
// `xp` = { legacyXp, legacyRate, minPoints, persistentXp }.
function buildSkillTree(characterKey, rows, { characterId = null, gameplayTag = null, activeSkill = null, xp = {} } = {}) {
  const model = getModel(characterKey);
  const rowMap = toRowMap(rows);
  const owned = ownedSetFrom(model, rowMap);
  const points = computePoints({ ...xp, spent: spentFor(model, owned), fullTreeCost: model.fullTreeCost });

  const tiers = model.tiers.map(tier => ({
    tier: tier.tier,
    name: tier.name,
    drawback: tier.drawback,
    unlocked: tierUnlocked(model, tier.tier, owned),
    skills: tier.skills.map(skill => ({
      tag: skill.tag,
      name: skill.name,
      description: skill.description,
      mode: skill.mode,
      cost: skill.cost,
      owned: owned.has(skill.tag),
      enabled: rowMap.get(skill.tag) === 1
    }))
  }));
  const passives = model.passives.map((passive, index) => ({
    order: passive.order,
    tag: passive.tag,
    name: passive.name,
    description: passive.description,
    cost: passive.cost,
    owned: owned.has(passive.tag),
    enabled: rowMap.get(passive.tag) === 1,
    unlocked: index === 0 || owned.has(model.passives[index - 1].tag)
  }));
  // Equipped head = the head row with State 1; with none, the free default.
  const equippedHeads = new Set(model.extras.filter(extra => rowMap.get(extra.tag) === 1).map(extra => extra.tag));
  if (model.extras.length && !equippedHeads.size) equippedHeads.add(FREE_HEAD_TAG);
  const extras = model.extras.map(extra => ({
    kind: extra.kind,
    tag: extra.tag,
    name: extra.name,
    description: extra.description,
    cost: extra.cost,
    free: extra.free,
    owned: owned.has(extra.tag),
    enabled: equippedHeads.has(extra.tag),
    equipped: equippedHeads.has(extra.tag)
  }));
  const prestigeRows = [];
  const otherRows = [];
  for (const [name, state] of rowMap) {
    if (name.startsWith(PRESTIGE_PREFIX)) prestigeRows.push({ name, state });
    else if (!model.tagMap.has(name)) otherRows.push({ name, state });
  }
  return {
    characterId,
    gameplayTag: gameplayTag || `Pawn.Player.${characterKey}`,
    characterKey,
    points,
    tiers,
    passives,
    extras,
    activeSkill: activeSkill || null, // raw Characters.ActiveSkill, informational only
    prestigeRows,
    otherRows
  };
}

function normalizeRequest(model, requested) {
  if (!Array.isArray(requested) || requested.length < 1 || requested.length > MAX_REQUEST_ENTRIES) {
    throw fail(`skills must contain 1 to ${MAX_REQUEST_ENTRIES} entries`, 400);
  }
  const seen = new Set();
  const entries = requested.map((item, index) => {
    const where = `skills[${index}]`;
    if (!item || typeof item !== 'object' || typeof item.tag !== 'string') throw fail(`${where} requires a string tag`, 400);
    if (typeof item.owned !== 'boolean') throw fail(`${where} (${item.tag}) requires a boolean owned`, 400);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') throw fail(`${where} (${item.tag}) enabled must be a boolean`, 400);
    if (seen.has(item.tag)) throw fail(`Duplicate skill tag ${item.tag}`, 400);
    seen.add(item.tag);
    if (item.enabled === true && !item.owned) throw fail(`${item.tag} cannot be enabled without being owned`, 400);
    return item;
  });
  const unknown = entries.filter(item => !model.tagMap.has(item.tag));
  if (unknown.length) throw fail(`Unknown skill tag(s) for ${model.key}: ${unknown.map(item => item.tag).join(', ')}`, 422);
  return entries;
}

// Decide the rows to insert/update/delete so the character ends in the
// requested state, or throw {status:400|422}. Pure: no I/O.
// `currentRows` = [{name,state}], `requested` = [{tag,owned,enabled?}],
// `{ earned }` from the points calculation.
function planSkillTreeChange(characterKey, currentRows, requested, { earned = 0 } = {}) {
  const model = getModel(characterKey);
  const entries = normalizeRequest(model, requested);
  const current = toRowMap(currentRows);

  // Desired final rows (tag -> state) for every tree tag, starting from current.
  const finalRows = new Map();
  for (const entry of model.tagMap.values()) if (current.has(entry.tag)) finalRows.set(entry.tag, current.get(entry.tag));

  const refundedEquipped = [];
  for (const item of entries) {
    const meta = model.tagMap.get(item.tag);
    if (!item.owned) {
      if (meta.kind === 'head' && meta.free) throw fail(`${meta.name} is the free default head and cannot be removed`, 422);
      if (meta.kind === 'head' && current.get(item.tag) === 1) refundedEquipped.push(meta);
      finalRows.delete(item.tag);
    } else if (meta.kind === 'skill' || meta.kind === 'head') {
      if (meta.kind === 'head' && meta.free && !current.has(item.tag) && item.enabled === undefined) continue; // implicit default, nothing to write
      const state = item.enabled === undefined ? (current.get(item.tag) || 0) : (item.enabled ? 1 : 0);
      finalRows.set(item.tag, state);
    } else {
      finalRows.set(item.tag, 1); // passives are always State 1
    }
  }

  // Heads: exactly one equipped (State 1) in the final state.
  const headTags = model.extras.map(extra => extra.tag);
  const equippedHeads = headTags.filter(t => finalRows.get(t) === 1);
  if (equippedHeads.length > 1) throw fail(`Only one head can be equipped at a time (${equippedHeads.map(t => model.tagMap.get(t).name).join(', ')})`, 422);
  if (refundedEquipped.length && !equippedHeads.length) {
    throw fail(`${refundedEquipped[0].name} is the currently equipped head and cannot be removed; unequip it first by equipping another head`, 422);
  }
  if (headTags.some(t => finalRows.has(t)) && !equippedHeads.length) finalRows.set(FREE_HEAD_TAG, 1); // fall back to the default head

  const ownedFinal = new Set(finalRows.keys());
  for (const extra of model.extras) if (extra.free) ownedFinal.add(extra.tag);

  for (const tier of model.tiers) {
    for (const skill of tier.skills) {
      if (ownedFinal.has(skill.tag) && !tierUnlocked(model, tier.tier, ownedFinal)) {
        const need = model.tiers[tier.tier - 2];
        throw fail(`${skill.name} (tier ${tier.tier}) requires owning a tier ${need.tier} ${need.skills.length ? 'skill' : 'head'} first`, 422);
      }
    }
  }
  model.passives.forEach((passive, index) => {
    if (index > 0 && ownedFinal.has(passive.tag) && !ownedFinal.has(model.passives[index - 1].tag)) {
      throw fail(`${passive.name} (passive ${passive.order}) requires passive ${index} to be owned first`, 422);
    }
  });
  for (const tier of model.tiers) {
    const enabled = tier.skills.filter(skill => finalRows.get(skill.tag) === 1);
    if (enabled.length > 1) throw fail(`Only one skill can be enabled per tier (tier ${tier.tier}: ${enabled.map(s => s.name).join(', ')})`, 422);
  }

  const spentBefore = spentFor(model, ownedSetFrom(model, current));
  const spent = spentFor(model, ownedFinal);
  // Refunds are always allowed, even for a save that is already over budget.
  if (spent > earned && spent > spentBefore) throw fail(`Not enough skill points (need ${spent}, have ${earned})`, 422);

  const inserts = [];
  const updates = [];
  const deletes = [];
  for (const entry of model.tagMap.values()) {
    const had = current.has(entry.tag);
    const will = finalRows.has(entry.tag);
    if (!had && will) inserts.push({ tag: entry.tag, state: finalRows.get(entry.tag) });
    else if (had && !will) deletes.push({ tag: entry.tag });
    else if (had && will && current.get(entry.tag) !== finalRows.get(entry.tag)) updates.push({ tag: entry.tag, state: finalRows.get(entry.tag), from: current.get(entry.tag) });
  }
  return { inserts, updates, deletes, finalRows, spent, earned, available: earned - spent };
}

// ---- Save access ------------------------------------------------------------

function parseNumber(raw) {
  const n = Number.parseFloat(String(raw == null ? '' : raw).trim());
  return Number.isFinite(n) ? n : null;
}

async function loadCharacterState(dbPath, key, characterId) {
  const cid = toInteger(characterId, 'characterId', { min: 1 });
  const head = await runShell(dbPath, key, [
    `SELECT CharacterGameplayTag, COALESCE(ActiveSkill, '') FROM Characters WHERE CharacterTypeID = ${cid}`
  ]);
  if (!head[0]) throw fail(`Character ${characterId} not found`, 404);
  const [gameplayTag, activeSkill] = head[0].trim().split('|');
  const characterKey = characterKeyFromTag(gameplayTag);
  getModel(characterKey);

  const scope = sqlStr(`Scope.Character.${characterKey}`, 'scope');
  const xpRows = await runShell(dbPath, key, [
    `SELECT COALESCE(MAX(s.Value), 0) FROM ScopedCounterValues s
       JOIN Names sc ON sc.NameID = s.ScopeID
       JOIN Names cc ON cc.NameID = s.CounterID
       JOIN Names wc ON wc.NameID = s.WindowID
     WHERE sc.Name = '${scope}' AND cc.Name = 'Counter.XP' AND wc.Name = 'DataWindow.Persistent'`
  ]);
  const persistentXp = parseNumber(xpRows[0]) || 0;

  const names = ['LegacyXP', 'Updater.LegacyRate', 'MinPoints'].map(n => `'SkillV2.${n}.Pawn.Player.${characterKey}'`);
  const settingRows = await runShell(dbPath, key, [`SELECT Key, Value FROM UserSettings WHERE Key IN (${names.join(', ')})`]);
  const settings = new Map(settingRows.map(row => { const i = row.lastIndexOf('|'); return [row.slice(0, i), parseNumber(row.slice(i + 1))]; }));
  const xp = {
    legacyXp: settings.get(`SkillV2.LegacyXP.Pawn.Player.${characterKey}`) ?? null,
    legacyRate: settings.get(`SkillV2.Updater.LegacyRate.Pawn.Player.${characterKey}`) ?? null,
    minPoints: settings.get(`SkillV2.MinPoints.Pawn.Player.${characterKey}`) ?? null,
    persistentXp
  };

  const skillRows = await runShell(dbPath, key, [`SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = ${cid} ORDER BY SkillName`]);
  const rows = skillRows.map(row => { const [name, state] = row.trim().split('|'); return { name, state: Number.parseInt(state, 10) }; });
  return { cid, gameplayTag, characterKey, activeSkill: activeSkill || null, xp, rows };
}

async function getSkillTree(key, characterId) {
  const dbPath = getSavePaths()[0];
  const state = await loadCharacterState(dbPath, key, characterId);
  return buildSkillTree(state.characterKey, state.rows, {
    characterId: state.cid,
    gameplayTag: state.gameplayTag,
    activeSkill: state.activeSkill,
    xp: state.xp
  });
}

async function setSkillTree(key, characterId, skills) {
  const dbPath = getSavePaths()[0];
  const state = await loadCharacterState(dbPath, key, characterId);
  const cid = state.cid;
  const model = getModel(state.characterKey);
  const requestedEntries = normalizeRequest(model, skills);
  const before = buildSkillTree(state.characterKey, state.rows, { xp: state.xp, activeSkill: state.activeSkill });
  const plan = planSkillTreeChange(state.characterKey, state.rows, requestedEntries, { earned: before.points.earned });
  const total = plan.inserts.length + plan.updates.length + plan.deletes.length;
  if (!total) throw fail('No skill changes to apply', 400);

  const statements = [];
  const labels = [];
  const push = (sql, label) => { statements.push(sql, 'SELECT changes()'); labels.push(label); };
  for (const row of plan.inserts) push(`INSERT INTO CharacterSkills(CharacterTypeID, SkillName, State) VALUES(${cid}, '${sqlStr(row.tag, 'skillName')}', ${toInteger(row.state, 'state', { max: 1 })})`, `Skill insert ${row.tag}`);
  for (const row of plan.updates) push(`UPDATE CharacterSkills SET State = ${toInteger(row.state, 'state', { max: 1 })} WHERE CharacterTypeID = ${cid} AND SkillName = '${sqlStr(row.tag, 'skillName')}'`, `Skill update ${row.tag}`);
  for (const row of plan.deletes) push(`DELETE FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName = '${sqlStr(row.tag, 'skillName')}'`, `Skill delete ${row.tag}`);

  return withWriteReceipt(dbPath, key, async () => {
    const mutation = await runShell(dbPath, key, ['BEGIN IMMEDIATE', ...statements, 'COMMIT']);
    if (mutation.length !== labels.length) throw fail('Skill tree update returned an unexpected result', 422);
    mutation.forEach((raw, index) => requireChangedRows(raw, 1, labels[index]));

    const after = await runShell(dbPath, key, [`SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = ${cid} ORDER BY SkillName`]);
    const actual = new Map(after.map(row => { const [name, st] = row.trim().split('|'); return [name, Number.parseInt(st, 10)]; }));
    // Also verify rows the plan added on its own (e.g. the auto-equipped default head).
    const verifyTags = [...requestedEntries.map(item => item.tag), ...[...plan.inserts, ...plan.updates].map(row => row.tag).filter(t => !requestedEntries.some(item => item.tag === t))];
    const verified = verifyTags.map(tagName => {
      const item = { tag: tagName };
      const expectState = plan.finalRows.get(item.tag);
      const have = actual.get(item.tag);
      const meta = model.tagMap.get(item.tag);
      const ok = expectState === undefined ? have === undefined : have === expectState;
      // The free default head may legitimately have no row.
      if (!ok) throw fail(`Skill verification failed for ${item.tag}`, 422);
      return { tag: item.tag, owned: have !== undefined || meta.free === true, state: have === undefined ? null : have };
    });

    return {
      changedRows: total,
      inserted: plan.inserts.length,
      updated: plan.updates.length,
      deleted: plan.deletes.length,
      points: { earned: plan.earned, spent: plan.spent, available: plan.available },
      targetVerification: { characterId: cid, skills: verified, passed: true }
    };
  });
}

const XP_COUNTER_SQL = (scopeSql, windowName) => `ScopeID = (SELECT NameID FROM Names WHERE Name = '${scopeSql}') AND WindowID = (SELECT NameID FROM Names WHERE Name = '${windowName}') AND CounterID = (SELECT NameID FROM Names WHERE Name = 'Counter.XP')`;

// Adds `points` x 10,000 XP to the Scav's lifetime XP: DataWindow.Persistent
// (the verified points counter) and DataWindow.TugOfWar (kept mirrored, as in
// real saves). Never touches DataWindow.Limit or Scope.Player.
async function grantSkillPoints(key, characterId, points) {
  const dbPath = getSavePaths()[0];
  const n = toInteger(points, 'points', { min: 1, max: MAX_GRANT_POINTS });
  const delta = n * XP_PER_POINT;
  const state = await loadCharacterState(dbPath, key, characterId);
  const scope = sqlStr(`Scope.Character.${state.characterKey}`, 'scope');
  const where = windowName => XP_COUNTER_SQL(scope, windowName);
  const readValue = async windowName => {
    const rows = await runShell(dbPath, key, [`SELECT Value FROM ScopedCounterValues WHERE ${where(windowName)}`]);
    if (rows.length > 1) throw fail(`${windowName} has more than one XP row for ${state.characterKey}`, 422);
    return rows.length ? parseNumber(rows[0]) : null;
  };
  const persistentBefore = await readValue('DataWindow.Persistent');
  if (persistentBefore == null) throw fail(`No Persistent XP row exists for ${state.characterKey}; cannot grant skill points`, 422);
  const tugBefore = await readValue('DataWindow.TugOfWar');
  const warnings = [];
  if (tugBefore == null) warnings.push('DataWindow.TugOfWar XP row is missing; only Persistent XP was updated.');

  return withWriteReceipt(dbPath, key, async () => {
    const statements = ['BEGIN IMMEDIATE',
      `UPDATE ScopedCounterValues SET Value = Value + ${delta} WHERE ${where('DataWindow.Persistent')}`, 'SELECT changes()'];
    if (tugBefore != null) statements.push(`UPDATE ScopedCounterValues SET Value = Value + ${delta} WHERE ${where('DataWindow.TugOfWar')}`, 'SELECT changes()');
    statements.push('COMMIT');
    const mutation = await runShell(dbPath, key, statements);
    const changedRows = requireChangedRows(mutation[0], 1, 'Persistent XP update') + (tugBefore != null ? requireChangedRows(mutation[1], 1, 'TugOfWar XP update') : 0);

    const persistentAfter = await readValue('DataWindow.Persistent');
    if (persistentAfter !== persistentBefore + delta) throw fail('Persistent XP verification failed', 422);
    let tugAfter = null;
    if (tugBefore != null) {
      tugAfter = await readValue('DataWindow.TugOfWar');
      if (tugAfter !== tugBefore + delta) throw fail('TugOfWar XP verification failed', 422);
    }
    const after = await loadCharacterState(dbPath, key, characterId);
    const summary = buildSkillTree(after.characterKey, after.rows, { xp: after.xp }).points;
    return {
      characterId: state.cid,
      pointsGranted: n,
      xpAdded: delta,
      changedRows,
      warnings,
      points: summary,
      targetVerification: {
        characterId: state.cid,
        counter: 'Counter.XP',
        persistent: { before: persistentBefore, after: persistentAfter },
        tugOfWar: tugBefore == null ? null : { before: tugBefore, after: tugAfter },
        passed: true
      }
    };
  });
}

// True when the in-game "SKILL AVAILABLE" popup would show: points are
// available and at least one unowned, unlocked skill, passive or head costs no
// more than the available points. Pure; takes a buildSkillTree() result.
function hasAffordableSkill(tree) {
  const available = tree.points.available;
  if (!(available > 0)) return false;
  const ok = entry => !entry.owned && entry.cost > 0 && entry.cost <= available;
  return tree.tiers.some(tier => tier.unlocked && tier.skills.some(ok))
    || tree.passives.some(passive => passive.unlocked && ok(passive))
    || tree.extras.some(ok);
}

// Per-character points summary for list views: computePoints() fields plus
// `skillAvailable`. Pure; `rows` = [{name,state}].
function summarizePoints(characterKey, rows, xp) {
  const tree = buildSkillTree(characterKey, rows, { xp });
  return { ...tree.points, skillAvailable: hasAffordableSkill(tree) };
}

// Batch version for GET /api/characters: one UserSettings query and one
// CharacterSkills query for ALL characters (no N+1). `characters` =
// [{characterId, name (gameplay tag), lifetimeXp}]. Returns Map(characterId ->
// summary); characters without a SkillV2 tree are omitted.
async function loadPointsSummaries(dbPath, key, characters) {
  const settingRows = await runShell(dbPath, key, [`SELECT Key, Value FROM UserSettings WHERE Key LIKE 'SkillV2.%'`]);
  const settings = new Map(settingRows.map(row => { const i = row.lastIndexOf('|'); return [row.slice(0, i), parseNumber(row.slice(i + 1))]; }));
  const skillRows = await runShell(dbPath, key, [`SELECT CharacterTypeID, SkillName, State FROM CharacterSkills ORDER BY CharacterTypeID, SkillName`]);
  const rowsById = new Map();
  for (const raw of skillRows) {
    const [id, name, state] = raw.trim().split('|');
    if (!rowsById.has(id)) rowsById.set(id, []);
    rowsById.get(id).push({ name, state: Number.parseInt(state, 10) });
  }
  const out = new Map();
  for (const c of characters) {
    const characterKey = characterKeyFromTag(c.name);
    if (!MODELS.has(characterKey)) continue;
    const xp = {
      legacyXp: settings.get(`SkillV2.LegacyXP.Pawn.Player.${characterKey}`) ?? null,
      legacyRate: settings.get(`SkillV2.Updater.LegacyRate.Pawn.Player.${characterKey}`) ?? null,
      minPoints: settings.get(`SkillV2.MinPoints.Pawn.Player.${characterKey}`) ?? null,
      persistentXp: c.lifetimeXp || 0
    };
    out.set(String(c.characterId), summarizePoints(characterKey, rowsById.get(String(c.characterId)) || [], xp));
  }
  return out;
}

function getCanonicalTagSet(characterKey) {
  return new Set(getModel(characterKey).tagMap.keys());
}

module.exports = {
  XP_PER_POINT,
  CHARACTER_KEYS,
  loadModels,
  computePoints,
  buildSkillTree,
  hasAffordableSkill,
  summarizePoints,
  loadPointsSummaries,
  planSkillTreeChange,
  getCanonicalTagSet,
  getSkillTree,
  setSkillTree,
  grantSkillPoints,
  MAX_GRANT_POINTS
};
