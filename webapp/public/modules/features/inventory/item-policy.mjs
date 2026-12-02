// Pure item rules for the Items page (no DOM, no FW) so they stay unit-testable.
//
// An item is "stackable" when its quantity is a plain count the player can
// reasonably top up (ammo, meds, crafting inputs, loot, drones, codex pages).
// Everything else -- base/destroyed weapons, attachments, weapon parts, rig
// equipment, large items, quest items and anything uncategorised -- is a
// unique or fixed-count record, so it gets no quick "+10/+100" buttons. There
// is deliberately no "Max" shortcut anywhere: a large number is never a safe
// default for an item the game does not expect to stack.

// Categories come from itemPresentation() in catalog.mjs.
export const STACKABLE_CATEGORIES = Object.freeze(['Ammo', 'Consumables', 'Materials', 'Loot']);
// Drones (Drone_FastTravel/Construction/Recovery) and Codex pages are counted
// inventory items whatever bucket the wiki taxonomy files them under.
const STACKABLE_ID = /^(?:Drone_(?:FastTravel|Construction|Recovery)$|Codex)/i;
export const QUICK_ADD_AMOUNTS = Object.freeze([10, 100]);
export const MAX_QUANTITY = 2147483647;

export function isStackable({ id = '', cat = '' } = {}) {
  return STACKABLE_CATEGORIES.includes(cat) || STACKABLE_ID.test(String(id));
}

// The "+N" amounts offered for an item, or none for unique/non-stack types.
export function quickAddAmounts(item) {
  return isStackable(item) ? QUICK_ADD_AMOUNTS.slice() : [];
}

// Clamp so a quick add can never overflow the save's 32-bit quantity field.
export function quantityAfterAdd(current, amount) {
  return Math.min(MAX_QUANTITY, Math.max(0, Number(current) || 0) + amount);
}

export const OWNERSHIP_MODES = Object.freeze(['all', 'owned', 'missing', 'empty']);
export const DEFAULT_OWNERSHIP = 'owned';

// Row shape: { hasRow, quantity }. "owned" = quantity above zero, "empty" = a
// row that exists in the save with 0, "missing" = known to the catalog but
// with no row in the save at all.
export function matchesOwnership(row, mode) {
  if (mode === 'owned') return row.hasRow && row.quantity > 0;
  if (mode === 'missing') return !row.hasRow;
  if (mode === 'empty') return row.hasRow && row.quantity === 0;
  return true;
}

export function matchesQuantity(row, mode) {
  if (mode === 'gte10') return row.quantity >= 10;
  if (mode === 'gte100') return row.quantity >= 100;
  return true;
}
