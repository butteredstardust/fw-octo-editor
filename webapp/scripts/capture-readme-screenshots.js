/* Capture README visuals from local static assets and deliberately fictional API data. */
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const catalog = require('../public/catalog.json');
const { gameBuild } = require('../data/weapon-levels.canonical.json');
const { getWeaponLevels } = require('../services/weaponLevels');
const { buildSkillTree, hasAffordableSkill } = require('../services/save/skills');
const { prestigeHealthRowNames } = require('../services/save/prestige-rule');
const { getWeapon, selectBuild } = require('../services/weaponBuildService');
const catalogEntries = Object.entries(catalog).map(([id, item]) => ({ ...item, id }));

const root = path.join(__dirname, '..');
const output = path.join(root, '..', 'docs', 'screenshots');
const status = { gameRunning: [], compatibility: { compatible: true, gameBuild: { verified: true, detected: { version: gameBuild } } }, writeReady: true, mutation: {}, activeSaveDir: 'Demo save', appVersion: require('../package.json').version, blockingReasons: [] };
const trees = new Map();
const characters = [
  ['Gunhead', 30, 278450, 320000], ['Shaman', 30, 560400, 610000],
  ['MaskMan', 24, 164300, 240000], ['BagMan', 28, 202000, 290000],
  ['Girl', 30, 329500, 485000], ['OldMan', 20, 64900, 175000]
].map(([key, level, prestigeXp, lifetimeXp]) => {
  const characterId = `demo-${key}`;
  const name = `Pawn.Player.${key}`;
  const skills = prestigeHealthRowNames(level).map(rowName => ({ name: rowName, state: 1 }));
  if (key === 'Gunhead') skills.push({ name: 'PlayerSkill.Gunhead.Head.RFL01', state: 1 });
  const tree = buildSkillTree(key, skills, { characterId, gameplayTag: name, xp: { persistentXp: lifetimeXp } });
  trees.set(characterId, tree);
  return { name, characterId, level, prestigeXp, lifetimeXp, points: { ...tree.points, skillAvailable: hasAffordableSkill(tree) } };
});

const destroyed = { RFL01_Broken: 1, GRL01_Broken: 2, GRL02_Broken: 1, HRF01_Broken: 1, RFL23_Broken: 1 };
const iffStock = { IFF_Eurasia_01: 5, IFF_Eurasia_02: 3, IFF_Eurasia_03: 0, IFF_Europa_01: 9, IFF_Europa_02: 4, IFF_Europa_03: 3, IFF_Euruskan_01: 6, IFF_Euruskan_02: 0, IFF_Euruskan_03: 2 };
const inventory = Object.entries({
  RFL01: 2, RFL12: 1, SMG05: 1, PST02: 1, GRL01: 1,
  'Item.Ammo.545': 1200, 'Item.Ammo.762': 850, FirstAid_Large: 12, Stim: 8,
  Drone_FastTravel: 2, Drone_Construction: 5, RareLoot_20_MilitaryComputer: 4,
  RareLoot_75_ConstructionFoam: 8, ...destroyed, ...iffStock
}).map(([name, quantity]) => ({ name, quantity, sourceMap: catalog[name].inventoryMap === 'Weapons' ? 'Base Weapons' : catalog[name].inventoryMap === 'DamagedWeapons' ? 'Damaged Weapons' : 'Items', dataTablePath: catalog[name].dataTablePath, validLayout: true }));
const dashboard = {
  character: { ...characters[0], tag: characters[0].name, shortName: 'Gunhead' },
  loadout: { rig: 'Medium Equipment Gunrunner Rig', primary: { weapon: 'RFL01', nickname: 'Ash Runner' }, secondary: { weapon: 'SMG05' } },
  quests: [
    { id: 1, tag: 'Quest.Demo.Recon', name: 'Recon patrol', state: 'in_progress', progress: 3, steps: [{ value: 3 }] },
    { id: 2, tag: 'Quest.Demo.Supplies', name: 'Supply run', state: 'ready' }
  ],
  inventory,
  currencies: { WaterBarrels: 42, TestCurrency: 12500 }
};
const stats = { player: { kills: 842, deaths: 38, extractions: 116, downed: 57, attacks: 1540, xp: 284000 }, damage: { Europa: { damage: 173000, kills: 302 }, Euruska: { damage: 129000, kills: 231 } }, factions: { Europa: { attacks: 510, kills: 302 }, Euruska: { attacks: 420, kills: 231 } }, characters: { Gunhead: { kills: 448, extractions: 62, deaths: 16 }, OldMan: { kills: 241, extractions: 37, deaths: 12 } }, maps: [{ map: 'L_AshenMesa_WP', entry: 93, extract: 71, death: 18 }, { map: 'L_MechTrenches_WP', entry: 67, extract: 45, death: 20 }], territory: [{ location: 'AshenMesa', factions: { Europa: .6, Euruska: .4 } }] };
const weapons = ['RFL01', 'RFL12', 'RFL16', 'SMG05'].map(id => {
  const weapon = getWeapon(id);
  const build = selectBuild(weapon);
  const parts = build.parts.map((part, index) => ({ ...part, owned: index < 3 ? 1 : 0, missing: index >= 3, requirementMet: part.requiredXp <= 78000 }));
  return { id, name: weapon.name, category: weapon.category, weaponOwned: id !== 'RFL16', stats: weapon.stats, build: { ...build, parts, owned: parts.filter(part => !part.missing).length, missing: parts.filter(part => part.missing).length } };
});
const weaponBuilds = { categories: [...new Set(weapons.map(weapon => weapon.category))], weapons };
const weaponXp = Object.entries({ 'RFL01.AKFamily': 78100, RFL12: 112400, RFL16: 42560, SMG05: 6500, GRL01: 21140, PST02: 18800 })
  .map(([id, xp]) => ({ weapon: `Scope.Weapon.${id}`, xp }));
const repair = { state: 'finished', benchUnlocked: true, repair: { state: 'finished', completionIso: '2026-11-29T14:00:00Z', weapon: null }, destroyed, iffs: Object.entries(iffStock).map(([tag, quantity]) => ({ tag, quantity })) };

function response(pathname) {
  if (pathname === '/api/session') return { csrfToken: 'demo-token' };
  if (pathname === '/api/status') return status;
  if (pathname === '/api/dashboard') return dashboard;
  if (pathname === '/api/characters') return characters;
  const characterRoute = /^\/api\/characters\/([^/]+)\/(details|skill-tree)$/.exec(pathname);
  if (characterRoute) {
    const [, id, page] = characterRoute;
    return page === 'skill-tree' ? trees.get(id) : characters.find(character => character.characterId === id);
  }
  if (pathname === '/api/stats') return stats;
  if (pathname === '/api/weapon-builds') return weaponBuilds;
  if (pathname === '/api/inventory') return inventory;
  if (pathname === '/api/inventory/catalog') return catalogEntries;
  if (pathname === '/api/weapon-xp') return weaponXp;
  if (pathname === '/api/weapon-levels') return getWeaponLevels();
  if (pathname === '/api/hub-upgrades') return ['BossRoom.00', 'Crafting.Ammo', 'Crafting.WeaponRepairs'].map(tag => ({ upgradeTag: `Hub.Upgrade.Category.${tag}` }));
  if (pathname === '/api/hub-upgrades/quest-progress') return { 'Quest.SideQuest.BuildBossRoom.01.BuildBaseRoom': 3, 'Quest.SideQuest.BuildBossRoom.02.UpgradeRoom01': 1 };
  if (pathname === '/api/weapon-xp/reference') return {};
  if (pathname === '/api/rigs') return { rigs: [] };
  if (pathname === '/api/repair') return repair;
  if (pathname === '/api/presets') return { weapons: [], rigs: [], summary: {} };
  if (pathname === '/api/backups') return [];
  if (pathname === '/api/settings') return { activeSaveDir: 'demo-fixture', defaultSaveDir: 'demo-fixture', keySource: 'resource' };
  if (pathname === '/api/diagnostics') return { compatibility: { compatible: true }, inventoryRoundTrip: { byteIdentical: true }, writeReady: true };
  return { success: true, afterIntegrity: { passed: true }, afterFk: { passed: true } };
}

const PAGES = [
  ['overview', '#dashboard', '#dashCharacter .dash-char-name'], ['characters', '#characters', '.char-card'],
  ['character-skills', '#characters', '.sk-tier[open]'], ['weapon-xp', '#weapon-xp', '.weapon-card'],
  ['innards', '#hub-upgrades', '.hub-quest-progress'], ['repair', '#repair', '#repairRecipeFilter'],
  ['weapon-builds', '#weapon-builds', '#weaponBuildContent'], ['inventory', '#items', '#itemsList'],
  ['stats', '#stats', '#statsContent'], ['acknowledgements', '#dashboard', '#dashCharacter', true]
];

// `--live[=url]` captures a running server (npm start) with its real save data
// instead of serving public/ with the fictional fixtures above. Read-only: the
// script never clicks anything that mutates.
function liveUrl() {
  const arg = process.argv.slice(2).find(value => value === '--live' || value.startsWith('--live='));
  if (!arg) return null;
  return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : 'http://127.0.0.1:3000';
}

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const live = liveUrl();
  let server = null;
  if (!live) {
    const app = express();
    app.use(express.static(path.join(root, 'public')));
    server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  }
  const baseURL = live || `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    for (const [name, hash, ready, modal] of PAGES) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      await page.route('**/api/**', route => {
        const request = route.request();
        if (request.method() !== 'GET') return route.abort();
        return live ? route.continue() : route.fulfill({ contentType: 'application/json', body: JSON.stringify(response(new URL(request.url()).pathname)) });
      });
      await page.goto(`${baseURL}/${hash}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      if (name === 'character-skills') await page.getByRole('button', { name: 'Skill editor' }).first().click();
      if (name === 'innards') await page.locator('#hubSearch').fill('Cognition Cradle');
      await page.locator(ready).first().waitFor({ state: 'visible' });
      // A live save may raise the pre-flight banner; it pushes the page content
      // down and says nothing about the feature being illustrated.
      const preflightDismiss = page.locator('#preflightDismissButton');
      if (await preflightDismiss.isVisible().catch(() => false)) await preflightDismiss.click();
      if (modal) await page.locator('#infoButton').click();
      // Nav clicks move focus to the page heading; the focus ring reads as an
      // artifact in a still image.
      else await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(live ? 1000 : 250);
      await page.screenshot({ path: path.join(output, `${name}.png`) });
      console.log(`Captured ${name}.png`);
      await page.close();
    }
  } finally { await browser.close(); if (server) await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
