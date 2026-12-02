const { runShell } = require('../../utils/validation');
const { getSavePaths } = require('./paths');
const { toNumber, toInteger, sqlStr, requireChangedRows } = require('./validators');
const { withWriteReceipt } = require('./receipt');
const { PRESTIGE_MAX_LEVEL, PRESTIGE_PREFIX, PRESTIGE_HEALTH_PREFIX, PRESTIGE_SPEED_PREFIX, prestigeHealthRowNames } = require('./prestige-rule');

const { prestigeXpCap } = require('./prestige-caps');
const { loadPointsSummaries } = require('./skills');

// Character XP lives in ScopedCounterValues (Scope.Character.<Key>, Counter.XP)
// in three windows:
//   DataWindow.Persistent = lifetime XP (drives skill points)  -> lifetimeXp
//   DataWindow.TugOfWar   = mirror of Persistent (fallback only)
//   DataWindow.Limit      = prestige progress, capped at the current level's
//                           cap (what PUT /xp writes)             -> prestigeXp
const xpWindowSql = windowName => `(SELECT MAX(s.Value) FROM ScopedCounterValues s
          JOIN Names sc ON sc.NameID = s.ScopeID
          JOIN Names cc ON cc.NameID = s.CounterID
          JOIN Names wc ON wc.NameID = s.WindowID
        WHERE sc.Name = 'Scope.Character.' || REPLACE(c.CharacterGameplayTag, 'Pawn.Player.', '')
          AND cc.Name = 'Counter.XP' AND wc.Name = '${windowName}')`;

function parseXp(raw) {
  return raw != null && raw !== '' && Number.isFinite(parseFloat(raw)) ? parseFloat(raw) : null;
}

// Returns, per character: { characterId, name, level, lifetimeXp, prestigeXp,
// prestigeCap, xp, points }.
//  - lifetimeXp: DataWindow.Persistent (TugOfWar fallback, else 0)
//  - prestigeXp: DataWindow.Limit (0 if the row is missing)
//  - prestigeCap: cap for the current level (see prestige-caps.js)
//  - xp: DEPRECATED alias of lifetimeXp (the value this field always held);
//        new code must use lifetimeXp / prestigeXp.
//  - points: SkillV2 summary (computePoints fields + skillAvailable) or null
//        when the character has no SkillV2 tree.
async function listCharacters(key) {
  const dbPath = getSavePaths()[0];
  const results = await runShell(dbPath, key, [
    `SELECT c.CharacterTypeID, c.CharacterGameplayTag, c.Level,
       ${xpWindowSql('DataWindow.Persistent')}, ${xpWindowSql('DataWindow.Limit')}, ${xpWindowSql('DataWindow.TugOfWar')}
     FROM Characters c ORDER BY c.CharacterTypeID`
  ]);
  const characters = results.map(r => {
    const parts = r.split('|');
    const level = parseInt(parts[2], 10);
    const persistent = parseXp(parts[3]);
    const limit = parseXp(parts[4]);
    const tug = parseXp(parts[5]);
    const lifetimeXp = persistent != null ? persistent : (tug != null ? tug : 0);
    return {
      characterId: parts[0],
      name: parts[1],
      level,
      lifetimeXp,
      prestigeXp: limit != null ? limit : 0,
      prestigeCap: prestigeXpCap(level),
      xp: lifetimeXp
    };
  });
  const points = await loadPointsSummaries(dbPath, key, characters);
  return characters.map(c => ({ ...c, points: points.get(String(c.characterId)) || null }));
}

async function updateCharacterLevel(key, characterId, level) {
  const dbPath = getSavePaths()[0];
  const lvl = toInteger(level, 'level', { min: 0, max: 1000 });
  const cid = toInteger(characterId, 'characterId', { min: 1 });

  return withWriteReceipt(dbPath, key, async () => {
    const mutation = await runShell(dbPath, key, [
      `BEGIN IMMEDIATE`,
      `UPDATE Characters SET Level = ${lvl} WHERE CharacterTypeID = ${cid}`,
      `SELECT changes()`,
      `COMMIT`
    ]);
    const changedRows = requireChangedRows(mutation[0], 1, 'Character level update');
    const verification = await runShell(dbPath,key,[`SELECT Level FROM Characters WHERE CharacterTypeID = ${cid}`]);
    if (Number.parseInt(verification[0],10) !== lvl) throw Object.assign(new Error('Character level verification failed'),{status:422});

    return {
      changedRows,
      targetVerification: { characterId: cid, level: lvl, passed: true }
    };
  });
}

// Sets Characters.Level and makes the character's prestige rows match the rule
// in prestige-rule.js (Health.02..Health.<level> State 1; nothing above; no
// SpeedBuff). Learned tree skills are never touched. Existing SpeedBuff rows
// are deleted because the game's own Nov 2026 migration removed them.
async function setPrestige(key, characterId, targetLevel) {
  const dbPath = getSavePaths()[0];
  const lvl = toInteger(targetLevel, 'targetLevel', { min: 0, max: PRESTIGE_MAX_LEVEL });
  const cid = toInteger(characterId, 'characterId', { min: 1 });
  const expected = prestigeHealthRowNames(lvl);
  const expectedSet = new Set(expected);

  return withWriteReceipt(dbPath, key, async () => {
    const existingRows = await runShell(dbPath, key, [
      `SELECT SkillName FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName LIKE '${PRESTIGE_PREFIX}%' ORDER BY SkillName`
    ]);
    const existing = existingRows.map(row => row.trim());
    const speedToDelete = existing.filter(name => name.startsWith(PRESTIGE_SPEED_PREFIX)).length;
    const healthToDelete = existing.filter(name => name.startsWith(PRESTIGE_HEALTH_PREFIX) && !expectedSet.has(name)).length;
    const notIn = expected.length ? ` AND SkillName NOT IN (${expected.map(name => `'${sqlStr(name, 'skillName')}'`).join(', ')})` : '';

    const mutation = await runShell(dbPath, key, [
      `BEGIN IMMEDIATE`,
      `UPDATE Characters SET Level = ${lvl} WHERE CharacterTypeID = ${cid}`,
      `SELECT changes()`,
      ...expected.flatMap(name => [
        `INSERT INTO CharacterSkills(CharacterTypeID, SkillName, State) VALUES(${cid}, '${sqlStr(name, 'skillName')}', 1) ON CONFLICT(CharacterTypeID, SkillName) DO UPDATE SET State = excluded.State`,
        `SELECT changes()`
      ]),
      `DELETE FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName LIKE '${PRESTIGE_SPEED_PREFIX}%'`,
      `SELECT changes()`,
      `DELETE FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName LIKE '${PRESTIGE_HEALTH_PREFIX}%'${notIn}`,
      `SELECT changes()`,
      `COMMIT`
    ]);
    requireChangedRows(mutation[0], 1, 'Prestige character update');
    expected.forEach((name, index) => requireChangedRows(mutation[1 + index], 1, `Prestige grant ${name}`));
    requireChangedRows(mutation[1 + expected.length], speedToDelete, 'Prestige SpeedBuff cleanup');
    requireChangedRows(mutation[2 + expected.length], healthToDelete, 'Prestige Health rows above level');

    const verification = await runShell(dbPath, key, [
      `SELECT Level FROM Characters WHERE CharacterTypeID = ${cid}`,
      `SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName LIKE '${PRESTIGE_PREFIX}%' ORDER BY SkillName`
    ]);
    if (Number.parseInt(verification[0], 10) !== lvl) throw Object.assign(new Error('Prestige level verification failed'), { status: 422 });
    const actual = verification.slice(1).map(row => { const [name, state] = row.trim().split('|'); return [name, Number.parseInt(state, 10)]; });
    const exact = actual.length === expected.length && actual.every(([name, state]) => expectedSet.has(name) && state === 1) && new Set(actual.map(([name]) => name)).size === expected.length;
    if (!exact) throw Object.assign(new Error('Prestige row verification failed: row set does not match the expected set'), { status: 422 });

    const deleted = speedToDelete + healthToDelete;
    return {
      changedRows: 1 + expected.length + deleted,
      skillsUpdated: expected.length,
      skillsDeleted: deleted,
      speedBuffRemoved: speedToDelete,
      targetVerification: { characterId: cid, level: lvl, prestigeRows: expected.length, deletedRows: deleted, passed: true }
    };
  });
}

async function listCharacterDetails(key, characterId) {
  const dbPath = getSavePaths()[0];
  const cid = toNumber(characterId, 'characterId');

  // Resolve the gameplay tag for this character (e.g. Pawn.Player.Gunhead).
  const tagRows = await runShell(dbPath, key, [
    `SELECT CharacterGameplayTag FROM Characters WHERE CharacterTypeID = ${cid}`
  ]);
  const gameplayTag = tagRows[0] ? tagRows[0].trim() : null;
  if (!gameplayTag) throw new Error(`Character ${characterId} not found`);

  // XP windows for Scope.Character.<Name> + Counter.XP (see listCharacters).
  const scopeName = `Scope.Character.${gameplayTag.replace(/^Pawn.Player./, '')}`;
  const xpRows = await runShell(dbPath, key, [
    `SELECT wc.Name, s.Value FROM ScopedCounterValues s
       JOIN Names sc ON sc.NameID = s.ScopeID
       JOIN Names cc ON cc.NameID = s.CounterID
       JOIN Names wc ON wc.NameID = s.WindowID
     WHERE sc.Name = '${sqlStr(scopeName, 'scope')}' AND cc.Name = 'Counter.XP'`
  ]);
  const windows = new Map();
  for (const row of xpRows) {
    const i = row.lastIndexOf('|');
    const value = parseXp(row.slice(i + 1));
    if (value != null) windows.set(row.slice(0, i).trim(), Math.max(windows.get(row.slice(0, i).trim()) ?? 0, value));
  }
  const lifetimeXp = windows.get('DataWindow.Persistent') ?? windows.get('DataWindow.TugOfWar') ?? 0;
  const prestigeXp = windows.get('DataWindow.Limit') ?? 0;
  const levelRows = await runShell(dbPath, key, [`SELECT Level FROM Characters WHERE CharacterTypeID = ${cid}`]);
  const level = Number.parseInt(levelRows[0], 10);
  const prestigeCap = prestigeXpCap(Number.isFinite(level) ? level : 0);

  // Skills: every CharacterSkills row for this character.
  const skillRows = await runShell(dbPath, key, [
    `SELECT SkillName, State FROM CharacterSkills WHERE CharacterTypeID = ${cid} ORDER BY SkillName`
  ]);
  const skills = skillRows.map(r => {
    const [name, state] = r.split('|');
    return { name, state: parseInt(state, 10) };
  });

  // xp = DEPRECATED alias of lifetimeXp.
  return { characterId, gameplayTag, lifetimeXp, prestigeXp, prestigeCap, xp: lifetimeXp, skills };
}

async function setCharacterXp(key, characterId, xp) {
  const dbPath = getSavePaths()[0];
  const cid = toInteger(characterId, 'characterId', { min: 1 });
  const tagRows = await runShell(dbPath, key, [
    `SELECT CharacterGameplayTag FROM Characters WHERE CharacterTypeID = ${cid}`
  ]);
  const gameplayTag = tagRows[0] ? tagRows[0].trim() : null;
  if (!gameplayTag) throw new Error(`Character ${characterId} not found`);

  const scopeId = await runShell(dbPath, key, [
    `SELECT NameID FROM Names WHERE Name = 'Scope.Character.${gameplayTag.replace(/^Pawn\.Player\./, '')}'`
  ]);
  const scopeNameId = scopeId[0] ? scopeId[0].trim() : null;
  if (!scopeNameId) throw new Error(`Character XP scope not found for ${gameplayTag}`);

  const value = toInteger(xp, 'xp', { min: 0 });
  const levelRows = await runShell(dbPath, key, [`SELECT Level FROM Characters WHERE CharacterTypeID = ${cid}`]);
  const level = Number.parseInt(levelRows[0], 10);
  const levelForCap = Number.isFinite(level) ? level : 0;
  const cap = prestigeXpCap(levelForCap);
  if (value > cap) {
    throw Object.assign(new Error(`Prestige progress at level ${levelForCap} is capped at ${cap.toLocaleString('en-US')}; ${value.toLocaleString('en-US')} is too high. Lifetime XP (skill points) is separate and is not changed here.`), { status: 422 });
  }

  return withWriteReceipt(dbPath, key, async () => {
    const mutation = await runShell(dbPath, key, [
      `BEGIN IMMEDIATE`,
      `UPDATE ScopedCounterValues SET Value = ${value} WHERE ScopeID = ${scopeNameId} AND WindowID = (SELECT NameID FROM Names WHERE Name = 'DataWindow.Limit') AND CounterID = (SELECT NameID FROM Names WHERE Name = 'Counter.XP')`,
      `SELECT changes()`,
      `COMMIT`
    ]);
    const changedRows=requireChangedRows(mutation[0],1,'Character XP update');
    const verified=await runShell(dbPath,key,[`SELECT Value FROM ScopedCounterValues WHERE ScopeID=${scopeNameId} AND WindowID=(SELECT NameID FROM Names WHERE Name='DataWindow.Limit') AND CounterID=(SELECT NameID FROM Names WHERE Name='Counter.XP')`]);
    if(Number.parseInt(verified[0],10)!==value)throw Object.assign(new Error('Character XP verification failed'),{status:422});

    return {
      characterId,
      xp,
      changedRows,
      targetVerification:{characterId:cid,window:'DataWindow.Limit',counter:'Counter.XP',value,passed:true}
    };
  });
}

async function setCharacterSkills(key, characterId, skills) {
  const dbPath = getSavePaths()[0];
  const cid = toInteger(characterId, 'characterId', { min: 1 });
  if (!Array.isArray(skills) || skills.length < 1 || skills.length > 250) throw Object.assign(new Error('skills must contain 1 to 250 entries'), { status: 400 });
  const normalized = skills.map(skill => {
    if (!skill || typeof skill.name !== 'string' || typeof skill.state !== 'boolean') throw Object.assign(new Error('Each skill requires a name and boolean state'), { status: 400 });
    return { rawName: skill.name, name: sqlStr(skill.name, 'skillName'), state: skill.state ? 1 : 0 };
  });
  if (new Set(normalized.map(s => s.rawName)).size !== normalized.length) throw Object.assign(new Error('Duplicate skill names are not allowed'), { status: 400 });
  const existing = await runShell(dbPath, key, [`SELECT SkillName FROM CharacterSkills WHERE CharacterTypeID = ${cid}`]);
  const existingNames = new Set(existing.map(row => row.trim()));
  const missing = normalized.filter(skill => !existingNames.has(skill.rawName));
  if (missing.length) throw Object.assign(new Error(`Unknown character skills: ${missing.map(s => s.rawName).join(', ')}`), { status: 422 });

  return withWriteReceipt(dbPath, key, async () => {
    const mutation = await runShell(dbPath, key, [
      `BEGIN IMMEDIATE`,
      ...normalized.flatMap(skill => [`UPDATE CharacterSkills SET State = ${skill.state} WHERE CharacterTypeID = ${cid} AND SkillName = '${skill.name}'`, `SELECT changes()`]),
      `COMMIT`
    ]);
    mutation.forEach((raw, index) => requireChangedRows(raw, 1, `Character skill ${normalized[index].rawName}`));
    const verified = await runShell(dbPath, key, normalized.map(skill => `SELECT State FROM CharacterSkills WHERE CharacterTypeID = ${cid} AND SkillName = '${skill.name}'`));
    if (verified.length !== normalized.length || normalized.some((skill, index) => Number.parseInt(verified[index], 10) !== skill.state)) throw Object.assign(new Error('Character skill verification failed'), { status: 422 });

    return {
      changedRows: normalized.length,
      skillsUpdated: normalized.length,
      targetVerification: { characterId: cid, skills: normalized.map(s => ({ name: s.rawName, state: s.state })), passed: true }
    };
  });
}

module.exports = {
  listCharacters,
  updateCharacterLevel,
  setPrestige,
  listCharacterDetails,
  setCharacterXp,
  setCharacterSkills
};
