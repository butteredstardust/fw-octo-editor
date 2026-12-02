import { RECIPE_DATA } from './recipe-data.mjs';

// Friendly metadata for playable characters, keyed by the save's
// CharacterGameplayTag. Provenance (game build 27071276):
//  - health: EXTRACTED, base max health from BP_Player_<Char> FWHealthComponent
//    (Gunhead 2250, BagMan 1500, OldMan 1000, MaskMan 1150, Shaman 900,
//    Girl 800). An earlier revision had Gunhead/BagMan/OldMan shuffled.
//  - sprint: EXTRACTED, the game's MAX sprint speed cap in m/s from
//    DD_Player_<Char>.MaxSprintSpeed (cm/s / 100, shown to 2 decimals). It is a
//    cap, not the Level-1 speed.
//  - walk: MEASURED, not in game data (runtime). From the pre-update wiki
//    Level-1 table (https://theforeverwinter.wiki.gg/wiki/Characters).
//  - Gunhead cannot be downed (bDisableDownEvent = true in his health component).
export const CHARACTER_META = {
  'Pawn.Player.Gunhead': {
    name: 'Gunhead', icon: '🤖', role: 'Heavy platform',
    blurb: 'A cyborg chassis with the highest health in the game (2250) and no downed state: he cannot be put down, only killed. Pins a squad down or pulls every gun in the area onto himself.',
    health: 2250, walk: 2.67, sprint: 4.06,
    skills: ['Head Variant', 'Unstoppable', 'Fire Base', 'Last Stand']
  },
  'Pawn.Player.Shaman': {
    name: 'Shaman', icon: '🥁', role: 'Seer / scout',
    blurb: 'Reads the battlefield and the loot in ways no one else can. Fast and agile, on a light 900 HP frame.',
    health: 900, walk: 2.51, sprint: 5.46,
    skills: ['Second Sight', 'Reading', 'Omen', 'Unnerve']
  },
  'Pawn.Player.MaskMan': {
    name: 'Mask Man', icon: '😶', role: 'Machine hacker',
    blurb: 'Turns machines against each other and is left exposed while doing it.',
    health: 1150, walk: 1.97, sprint: 4.28,
    skills: ['Subversion', 'Deep Hack', 'Retrofit', 'Ghost Signal']
  },
  'Pawn.Player.BagMan': {
    name: 'Bag Man', icon: '🎒', role: 'Hauler',
    blurb: 'Sends his whole haul home mid-raid and keeps fighting gun in hand. The toughest Scav (1500 HP) but the slowest sprinter.',
    health: 1500, walk: 2.85, sprint: 3.56,
    skills: ['Pack Mule+', 'Heavy Lifting', 'Ballast', 'Emergency Eject']
  },
  'Pawn.Player.Girl': {
    name: 'Scav Girl', icon: '👧', role: 'Stealth skirmisher',
    blurb: 'Vanishes from enemy awareness but must travel light. The fastest character in the game, with the lowest base health.',
    health: 800, walk: 1.9, sprint: 5.7,
    skills: ['Ghost Protocol', 'Misdirection', 'Slipstream', 'Outrun']
  },
  'Pawn.Player.OldMan': {
    name: 'Old Man', icon: '👴', role: 'Squad reviver',
    blurb: 'Brings the whole squad back from the floor, once, at a price.',
    health: 1000, walk: 2.19, sprint: 4.75,
    skills: ['Steady Hand', 'Bedside', 'Old Habits', 'Last Word']
  }
};

// Shared "Walk ≈ X m/s · Max sprint Y m/s" text (walk is measured, sprint is
// the extracted cap). Returns '?' parts for unknown characters.
export function characterSpeedLabel(meta) {
  return `<span class="speed-pair"><span>Walk &asymp; ${meta.walk} m/s</span><span>Max sprint ${meta.sprint} m/s</span></span>`;
}

// Prestige max-health bonus. Extracted from GE_Skill_Prestige_HealthBoost_Lvl_NN /
// DT_PrestigeLevels, build 27071276: level 1 grants nothing; each level 2..50
// grants one PlayerSkill.Prestige.Health.NN row worth MaxHealth +40, except
// level 25 which is +80. No level grants speed. Each level also adds a
// HealthModifier +0.025 (FWPlayerAttributeSet_SkillTree) whose effect is
// unknown and not modelled, so totals are shown as approximations ("≈").
const PRESTIGE_MAX_LEVEL = 50;
export function prestigeHealthBonus(level) {
  const lvl = Math.max(0, Math.min(parseInt(level, 10) || 0, PRESTIGE_MAX_LEVEL));
  if (lvl < 2) return 0;
  return 40 * (lvl - 1) + (lvl >= 25 ? 40 : 0);
}

// XP required to reach each prestige level = the XP cap shown for that level.
// Index = prestige level (1-based). Verified against DT_PrestigeLevels (build
// 27071276, data/prestige-levels.canonical.json) by test/prestige.test.js; the
// earlier wiki-derived values were wrong at levels 20, 22 and 24.
export const PRESTIGE_XP_CAP = {
  1: 8000, 2: 9400, 3: 11100, 4: 13000, 5: 15300, 6: 17900, 7: 20900, 8: 24400, 9: 28500, 10: 33200,
  11: 38700, 12: 45100, 13: 52500, 14: 61100, 15: 71100, 16: 82700, 17: 96200, 18: 111800, 19: 130000, 20: 151100,
  21: 175600, 22: 204000, 23: 237000, 24: 275300, 25: 318000, 26: 356200, 27: 398900, 28: 446800, 29: 500400, 30: 560400,
  31: 627600, 32: 702900, 33: 787200, 34: 881700, 35: 987500, 36: 1106000, 37: 1238700, 38: 1387300, 39: 1553800, 40: 1740300,
  41: 1949100, 42: 2183000, 43: 2445000, 44: 2738400, 45: 3067000, 46: 3435000, 47: 3847200, 48: 4308900, 49: 4826000, 50: 5405100
};

export function prestigeBonus(level) {
  return { health: prestigeHealthBonus(level) };
}

// Display names, groups, icons and descriptions for Innards cards.
export const HUB_UPGRADE_META = {
  'Hub.Upgrade.Category.Crafting.Ammo': { group: 'Crafting Stations', name: 'Munitions Printer', icon: '🔫',
    desc: 'Craft general and special ammo and grenades.' },
  'Hub.Upgrade.Category.Crafting.WeaponParts': { group: 'Crafting Stations', name: 'Workshop', icon: '🛠️',
    desc: 'Manufacture Railgun parts, Rig Equipment, Utility Drones, Drone Components.' },
  'Hub.Upgrade.Category.Crafting.WeaponRepairs': { group: 'Crafting Stations', name: 'Repair Bench', icon: '🔧',
    desc: 'Repair destroyed firearms (needs faction IFFs).' },
  'Hub.Upgrade.Category.Crafting.Booster': { group: 'Crafting Stations', name: 'Manufacture Booster', icon: '⚡',
    desc: 'Reduces manufacture times for all crafting.' },

  'Hub.Upgrade.Category.Water.V1': { group: 'Water Tank', name: 'Water Tank +16 Days', icon: '💧',
    desc: 'Increase capacity to 71 days of water.' },
  'Hub.Upgrade.Category.Water.V2': { group: 'Water Tank', name: 'Water Tank +28 Days', icon: '💧',
    desc: 'Increase capacity to 99 days of water.' },

  'Hub.Upgrade.Category.Water.WaterBot.Delivery.v1': { group: 'Water Bots', name: 'Water Bots V1', icon: '🤖',
    desc: 'Delivers 1 day of water every 2 days. May attract Water Thieves!' },
  'Hub.Upgrade.Category.Water.WaterBot.Delivery.v2': { group: 'Water Bots', name: 'Water Bots V2', icon: '🤖',
    desc: 'Delivers 1–3 extra days of water. Higher Thief risk.' },
  'Hub.Upgrade.Category.Water.WaterBot.Delivery.v3': { group: 'Water Bots', name: 'Water Bots V3', icon: '🤖',
    desc: 'Delivers 1–4 extra days of water. Highest Thief risk.' },

  'Hub.Upgrade.Category.Defense.Turrets.01': { group: 'Defense Turrets', name: 'Innards Defense Turrets V1', icon: '🎯',
    desc: 'Install defense turrets vs invading forces.' },
  'Hub.Upgrade.Category.Defense.Turrets.02': { group: 'Defense Turrets', name: 'Innards Defense Turrets V2', icon: '🎯',
    desc: 'Additional turrets.' },
  'Hub.Upgrade.Category.Defense.Turrets.03': { group: 'Defense Turrets', name: 'Innards Defense Turrets V3', icon: '🎯',
    desc: 'Additional turrets.' },

  'Hub.Upgrade.Category.ShootingRange.00': { group: 'Shooting Range', name: 'Shooting Range', icon: '🎯',
    desc: 'Unlocks the shooting range (unlimited ammo, invulnerable).' },
  'Hub.Upgrade.Category.ShootingRange.01': { group: 'Shooting Range', name: 'Shooting Range Upgrade V1', icon: '🎯',
    desc: 'Unlock damage test area.' },
  'Hub.Upgrade.Category.ShootingRange.02': { group: 'Shooting Range', name: 'Shooting Range Upgrade V2', icon: '🎯',
    desc: 'Unlock target practice area.' },
  'Hub.Upgrade.Category.ShootingRange.03': { group: 'Shooting Range', name: 'Shooting Range Upgrade V3', icon: '🎯',
    desc: 'Unlock live targets.' },

  'Hub.Upgrade.Category.BossRoom.00': { group: 'Cognition Cradle', name: 'The Cognition Cradle', icon: '🧠',
    desc: 'Unlocks the Cradle (Trophy Room / Boss Room).' },
  'Hub.Upgrade.Category.BossRoom.01': { group: 'Cognition Cradle', name: 'Cradle Frame / Power Supply', icon: '🧠',
    desc: 'Upgrade the Cradle (frame & power).' },
  'Hub.Upgrade.Category.BossRoom.02': { group: 'Cognition Cradle', name: 'Cradle Containment Chamber', icon: '🧠',
    desc: 'Upgrade the Cradle (containment).' },

  'Hub.Upgrade.Category.Garage.00': { group: 'APC Garage', name: 'APC Garage', icon: '🚙',
    desc: 'Fast travel for credits (needs Garage Days quest).' },

  'Hub.Upgrade.Category.TransRoom.00': { group: 'Transmission Tower', name: 'Transmission Tower', icon: '📡',
    desc: 'Talk to world inhabitants; new quests & lore.' },

  'Hub.Upgrade.Category.Lift': { group: 'Transport Drone', name: 'Transport Drone', icon: '🚁',
    desc: 'Access the Shooting Range, Bar, Transmission, Garage, and Trophy Room.' },

  'Hub.Upgrade.Category.PersonalQuarters.00': { group: 'Personal Quarters', name: 'Personal Quarters', icon: '🛏️',
    desc: 'Unlocks your quarters.' },
  'Hub.Upgrade.Category.PersonalQuarters.01': { group: 'Personal Quarters', name: 'Personal Quarters V1', icon: '🛏️',
    desc: '+10% health (returns 24h after death).' },
  'Hub.Upgrade.Category.PersonalQuarters.02': { group: 'Personal Quarters', name: 'Personal Quarters V2', icon: '🛏️',
    desc: '+15% health (returns 12h after death).' },
  'Hub.Upgrade.Category.PersonalQuarters.03': { group: 'Personal Quarters', name: 'Personal Quarters V3', icon: '🛏️',
    desc: '+25% health (returns 6h after death).' },

  'Hub.Upgrade.Category.TvScreens.Small': { group: 'TV Screens', name: 'TV Screens (Small)', icon: '📺',
    desc: 'Construct monitors to observe the war.' },
  'Hub.Upgrade.Category.TvScreens.Mega': { group: 'TV Screens', name: 'TV Screens (Mega)', icon: '📺',
    desc: 'Broadcast combat on gigantic screens.' },

  'Hub.Upgrade.Category.MusicSystem': { group: 'Music System', name: 'Music System', icon: '🎵',
    desc: 'Connect aging intercom to musical specialists for morale.' },
  'Hub.Upgrade.Category.DogHouse': { group: 'Dog House', name: 'Dog House', icon: '🐕',
    desc: 'A place for a dog to stay and cheer everyone up.' },
  'Hub.Upgrade.Category.Shrine': { group: 'Mech Shrine', name: 'Mech Shrine', icon: '⛩️',
    desc: 'A place to pray and make requests to the mech God.' },
  'Hub.Upgrade.Category.SpecialTree': { group: 'Special Tree', name: 'Special Tree', icon: '🌳',
    desc: 'A tree expressing your generosity and altruism.' },

  'Hub.Upgrade.Category.Bar.00': { group: 'Bar', name: 'The Bar', icon: '🍺',
    desc: 'Unlocks the bar; alcohol vaults spawn; new quests.' },
  'Hub.Upgrade.Category.Bar.01': { group: 'Bar', name: 'Bar Upgrade V1', icon: '🍺',
    desc: 'Unlocks the first bar upgrade.' },
  'Hub.Upgrade.Category.Bar.02': { group: 'Bar', name: 'Bar Upgrade V2', icon: '🍺',
    desc: 'Euruskans show up; more story.' },
  'Hub.Upgrade.Category.Bar.03': { group: 'Bar', name: 'Bar Upgrade V3', icon: '🍺',
    desc: 'Europans show up; Transmission Tower blueprint.' }
};

// Ordered list of all known upgrade tags.
export const HUB_UPGRADE_RECIPES = Object.fromEntries(RECIPE_DATA.recipes.upgrades.map(recipe => [recipe.upgradeTag, recipe]));
for (const recipe of RECIPE_DATA.recipes.upgrades) {
  const meta = HUB_UPGRADE_META[recipe.upgradeTag] || (HUB_UPGRADE_META[recipe.upgradeTag] = { group: 'Other', name: recipe.product.name, icon: 'upgrade', desc: '' });
  meta.reqs = recipe.components.map(component => ({ qty: component.quantity, item: component.name, itemId: component.itemId, sourceMap: component.sourceMap, writable: component.writable, status: component.status }));
  meta.credits = recipe.credits;
  meta.time = recipe.duration.label;
  meta.water = recipe.minimumWater;
  meta.prerequisiteChain = recipe.prerequisiteChain;
  meta.questUpgradeTags = recipe.questUpgradeTags;
  meta.category = recipe.category === 'Terminal' ? 'terminals' : 'welfare';
}
export const HUB_UPGRADE_TAGS = RECIPE_DATA.recipes.upgrades.map(recipe => recipe.upgradeTag);

export const HUB_CATEGORY_LABELS = {
  terminals: 'Terminals (Functional)',
  welfare: 'Welfare (Comfort)'
};
