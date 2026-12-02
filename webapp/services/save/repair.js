const { runShell } = require('../../utils/validation');
const gvasService = require('../gvasService');
const { getSavePaths } = require('./paths');
const { requireChangedRows } = require('./validators');
const { withWriteReceipt } = require('./receipt');
const { ticksToDate, dateToTicks } = require('./constants');
const { recipes: repairRecipes } = require('../../data/repair-recipes.canonical.json');

// Faction IFF chips (LVL1-3 for each of the 3 factions) used to repair destroyed
// weapons of that faction. Required to repair: the matching destroyed weapon's IFF.
const IFF_TAGS = [
  'IFF_Eurasia_01', 'IFF_Eurasia_02', 'IFF_Eurasia_03',
  'IFF_Europa_01', 'IFF_Europa_02', 'IFF_Europa_03',
  'IFF_Euruskan_01', 'IFF_Euruskan_02', 'IFF_Euruskan_03'
];

// One bench state model, shared by the API and the UI:
//   empty     no TimedEvents row, or NextOccurrence 0 -- bench is free
//   repairing NextOccurrence is in the future -- timer still running
//   finished  NextOccurrence has passed -- the game keeps the row (and the bench
//             occupied) until the player collects the weapon in-game
// `active`/`ready` are kept for older clients. The save stores no weapon
// reference for the job (TimedEvents is only Name/NextOccurrence/Period/
// RepeatCount), so `weapon` is always null and `weaponKnown` false.
function deriveRepairState(ticks, nowMs) {
  if (!(ticks > 0)) return 'empty';
  return ticksToDate(ticks).getTime() > nowMs ? 'repairing' : 'finished';
}

function buildRepairJob({ name, ticks, period, repeatCount }, nowMs) {
  const completion = ticksToDate(ticks);
  const state = deriveRepairState(ticks, nowMs);
  return {
    name,
    rawTicks: ticks,
    completionIso: ticks > 0 ? completion.toISOString() : null,
    period,
    repeatCount,
    state,
    active: state === 'repairing',
    ready: state === 'finished',
    remainingMs: ticks > 0 ? completion.getTime() - nowMs : 0,
    weapon: null,
    weaponKnown: false
  };
}

async function getRepairStatus(key) {
  const dbPath = getSavePaths()[0];

  // Active repair job timer.
  const teRows = await runShell(dbPath, key, [
    `SELECT Name, NextOccurrence, Period, RepeatCount FROM TimedEvents WHERE Name = 'Recipe.RepairWeapon' LIMIT 1`
  ]);
  let repair = null;
  if (teRows.length) {
    const [name, next, period, repeat] = teRows[0].split('|');
    repair = buildRepairJob({ name, ticks: parseInt(next, 10) || 0, period: parseInt(period, 10) || 0, repeatCount: parseInt(repeat, 10) || 0 }, Date.now());
  }
  const state = repair ? repair.state : 'empty';

  // Repair Bench upgrade (terminal gate).
  const benchRows = await runShell(dbPath, key, [
    `SELECT UpgradeTag, Permanent FROM PlayerUpgrades WHERE UpgradeTag = 'Hub.Upgrade.Category.Crafting.WeaponRepairs' LIMIT 1`
  ]);
  const benchUnlocked = benchRows.length > 0;

  // Faction IFF chips on hand (from TempInventory blob). A repair only needs
  // the IFF of the destroyed weapon's origin faction; this shows what you have.
  const items = await gvasService.listInventoryItems(key);
  const inv = {};
  for (const it of items) inv[it.name] = it.quantity;

  const iffs = IFF_TAGS.map(tag => ({ tag, quantity: inv[tag] != null ? inv[tag] : 0 }));

  const destroyed = Object.fromEntries(repairRecipes.map(({ broken }) => [broken, inv[broken] ?? 0]));

  return { state, repair, benchUnlocked, iffs, destroyed };
}

// Mark the active repair as finished now: set its TimedEvents.NextOccurrence
// to the current time so it reads as "ready to collect" instead of still
// counting down. Does NOT delete the row (the game expects the record to exist
// once a repair has been started).
async function collectRepair(key) {
  const dbPath = getSavePaths()[0];

  return withWriteReceipt(dbPath, key, async () => {
    // Skipping the timer only means something while it is still running.
    const current = await runShell(dbPath, key, [`SELECT NextOccurrence FROM TimedEvents WHERE Name = 'Recipe.RepairWeapon'`]);
    const currentTicks = current.length ? parseInt(current[0], 10) || 0 : 0;
    if (deriveRepairState(currentTicks, Date.now()) !== 'repairing') {
      throw Object.assign(new Error('No repair is in progress. A finished repair is collected in-game.'), { status: 409 });
    }
    const nowTicks = dateToTicks(new Date());
    const mutation = await runShell(dbPath, key, [
      `BEGIN IMMEDIATE`,
      `UPDATE TimedEvents SET NextOccurrence = ${nowTicks} WHERE Name = 'Recipe.RepairWeapon'`,
      `SELECT changes()`,
      `COMMIT`
    ]);
    const changedRows = requireChangedRows(mutation[0], 1, 'Repair collection update');
    const verified = await runShell(dbPath, key, [`SELECT NextOccurrence FROM TimedEvents WHERE Name = 'Recipe.RepairWeapon'`]);
    if (verified.length !== 1 || verified[0].trim() !== String(nowTicks)) throw Object.assign(new Error('Repair collection verification failed'), { status: 422 });

    return {
      changedRows,
      targetVerification: { name: 'Recipe.RepairWeapon', nextOccurrence: nowTicks, passed: true }
    };
  });
}

module.exports = {
  getRepairStatus,
  collectRepair,
  deriveRepairState,
  buildRepairJob
};
