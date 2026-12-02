'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const snapshot=require(path.join(root,'data','wiki-recipes.snapshot.json'));
const wikiItems=require(path.join(root,'data','wiki-items.snapshot.json')).items;
const canonicalItems=require(path.join(root,'data','items.canonical.json')).items;
const overrides=require(path.join(root,'data','recipe-map-overrides.json'));
const supportedMaps=new Set(['Items','Weapons','DamagedWeapons']);
const sourceMapLabels={Items:'Items',Weapons:'Base Weapons',DamagedWeapons:'Damaged Weapons'};
const normalize=value=>String(value||'').trim().toLocaleLowerCase().replace(/[’]/g,"'").replace(/[^a-z0-9]+/g,' ').trim();
function integer(value,label,allowZero=false){const parsed=Number(value);if(!Number.isSafeInteger(parsed)||parsed<(allowZero?0:1))throw new Error(`${label} must be a ${allowZero?'non-negative':'positive'} integer`);return parsed;}
function pushIndex(index,key,value){const normalized=normalize(key);if(!normalized)return;if(!index.has(normalized))index.set(normalized,[]);if(!index.get(normalized).includes(value))index.get(normalized).push(value);}
const canonicalByName=new Map(),canonicalByPage=new Map();
for(const item of Object.values(canonicalItems)){pushIndex(canonicalByName,item.displayName,item.id);pushIndex(canonicalByPage,item.wiki&&item.wiki.page,item.id);}
const wikiByName=new Map(),wikiByPage=new Map();
for(const item of wikiItems){pushIndex(wikiByName,item.name,item);pushIndex(wikiByPage,item.page,item);}
function idFromInternalTag(tag){if(!tag||tag.includes('<br>'))return null;for(const prefix of ['Inventory.Item.','Inventory.Weapon.','Inventory.Dangly.'])if(tag.startsWith(prefix))return tag.slice(prefix.length);return null;}
function finishResolution(name,id,method){const item=id&&canonicalItems[id];if(!item)return{name,itemId:id||null,inventoryMap:null,sourceMap:null,status:'unsupported',writable:false,resolution:method};return{name,itemId:id,inventoryMap:item.inventoryMap,sourceMap:sourceMapLabels[item.inventoryMap]||null,status:method==='override'?'reviewed':'reference-verified',writable:supportedMaps.has(item.inventoryMap),resolution:method};}
function resolveItem(name){if(Object.hasOwn(overrides.itemIds||{},name))return finishResolution(name,overrides.itemIds[name],'override');const direct=canonicalByName.get(normalize(name))||[];if(direct.length===1)return finishResolution(name,direct[0],'canonical-display-name');const pages=canonicalByPage.get(normalize(name))||[];if(pages.length===1)return finishResolution(name,pages[0],'canonical-wiki-page');const wikiRows=[...(wikiByName.get(normalize(name))||[]),...(wikiByPage.get(normalize(name))||[])];const ids=[...new Set(wikiRows.map(row=>idFromInternalTag(row.internalTag)).filter(id=>canonicalItems[id]))];if(ids.length===1)return finishResolution(name,ids[0],'wiki-internal-tag');return finishResolution(name,null,direct.length>1||pages.length>1||ids.length>1?'ambiguous':'unresolved');}
const componentsByRecipe=new Map();
for(const row of snapshot.components){if(!componentsByRecipe.has(row.RecipeId))componentsByRecipe.set(row.RecipeId,[]);componentsByRecipe.get(row.RecipeId).push(row);}
function duration(row){const amount=Number(row.TimeAmount),unit=String(row.TimeUnit||'').trim();const factors={second:1,seconds:1,minute:60,minutes:60,hour:3600,hours:3600,day:86400,days:86400};return{amount,unit,seconds:Number.isFinite(amount)&&factors[unit]?amount*factors[unit]:null,label:`${amount} ${unit}`};}
function baseRecipe(row,station){let credits=0;const components=(componentsByRecipe.get(row.RecipeId)||[]).filter(component=>{if(component.Item!=='Credits')return true;credits=integer(component.Amount,`${row.RecipeId} credits`,true);return false;}).map(component=>({...resolveItem(component.Item),quantity:integer(component.Amount,`${row.RecipeId}/${component.Item}`)}));return{id:row.RecipeId,station,sourcePage:row._pageName,product:{...resolveItem(row.Product),name:row.Product,quantity:integer(row.ProductAmount,`${row.RecipeId} output`,true)},duration:duration(row),minimumWater:integer(row.MinimumWater||0,`${row.RecipeId} water`,true),credits,prerequisiteName:row.Prerequisite&&row.Prerequisite!=='None'?row.Prerequisite:null,components};}

const gameRecipes = require('../data/game-recipes.snapshot.json');
const gameHub = require('../data/game-hub-upgrades.snapshot.json');
const catalog = require('../public/catalog.json');
if (gameRecipes.gameBuild !== gameHub.gameBuild) throw new Error('Recipe and hub snapshots must use the same game build');

const craftingPrefix = 'Hub.Upgrade.Category.Crafting.';
const stationTags = { workshop: craftingPrefix + 'WeaponParts', munitions: craftingPrefix + 'Ammo' };
const stationNames = { workshop: 'Workshop', munitions: 'Munitions Printer' };
const repairGroup = 'Recipe.RepairWeapon';
const gameOnlyCandidates = new Set(['Grenade_Smoke', 'DroneComponent_Inventory.Item.RareLoot_28_MilitaryCables']);
const placeholderUpgrades = new Set(['01', '02', '03'].map(tier => 'Hub.Upgrade.Category.TransRoom.' + tier));
const catalogIds = new Map(Object.keys(canonicalItems).map(id => [id.toLowerCase(), id]));
const gameItemId = id => catalogIds.get(id.toLowerCase()) || id;
// This alias only matches the wiki recipe to its game row. The generated item uses the game ID.
const wikiProductIds = { IEDxplosive: 'RIG_EQUIPMENT_IED' };

function isCrewWeapon(row) {
  return row.id.startsWith('Recipe.CRW01.') || row.id.startsWith('Recipe.CRW02.');
}

function gameItem({ itemId, quantity }, previous) {
  const id = gameItemId(itemId);
  const item = canonicalItems[id];
  const entry = catalog[id];
  const name = previous?.itemId === id ? previous.name : item?.displayName || itemId;
  const writable = Boolean(item?.dataTablePath && entry?.dataTablePath === item.dataTablePath &&
    entry.inventoryMap === item.inventoryMap && supportedMaps.has(item.inventoryMap));
  return { ...finishResolution(name, id, 'game-datatable'), status: writable ? 'game-verified' : 'unsupported', writable, quantity };
}

function gameComponents(ingredients, previous = []) {
  const byId = new Map(ingredients.map(ingredient => [gameItemId(ingredient.itemId), ingredient]));
  const ordered = [];
  for (const component of previous) {
    const ingredient = byId.get(component.itemId);
    if (!ingredient) continue;
    ordered.push(gameItem(ingredient, component));
    byId.delete(component.itemId);
  }
  return [...ordered, ...[...byId.values()].map(ingredient => gameItem(ingredient))];
}

function durationLabel(seconds) {
  if (seconds === 0) return '—';
  if (seconds % 86400 === 0) return `${seconds / 86400} d`;
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return remainder ? `${minutes} min ${remainder} s` : `${minutes} min`;
  }
  return `${Number(seconds.toFixed(2))} s`;
}

function gameDuration(seconds, boosterSeconds = null) {
  return {
    seconds,
    label: durationLabel(seconds),
    boosterSeconds,
    boosterLabel: boosterSeconds == null ? null : durationLabel(boosterSeconds)
  };
}

function componentSignature(components) {
  return components.map(({ itemId, quantity }) => `${gameItemId(itemId)}:${quantity}`).sort().join('|');
}

const gameCrafting = gameRecipes.recipes.filter(row => row.group !== repairGroup && !isCrewWeapon(row));
const usedRows = new Set();
const durationChanges = [];
const skippedRecipes = [];
const admittedRecipes = [];

function craftRecipe(row, station, previous = {}) {
  const { name: gameName } = row;
  const product = gameItem(row.product, previous.product);
  return {
    ...previous,
    id: previous.id || row.id,
    gameRow: row.id,
    station,
    sourcePage: previous.sourcePage || null,
    product: { ...product, name: previous.product?.name || canonicalItems[product.itemId]?.displayName || gameName },
    duration: gameDuration(row.craftSeconds, row.boosterSeconds),
    minimumWater: previous.minimumWater || 0,
    credits: previous.credits || 0,
    prerequisiteName: stationNames[station],
    components: gameComponents(row.components, previous.components)
  };
}

const craftingByStation = {};
for (const [station, stationName] of Object.entries(stationNames)) {
  craftingByStation[station] = snapshot.recipes.filter(row => row.RecipeType === 'Crafting' && row.Prerequisite === stationName).map(row => {
    const previous = baseRecipe(row, station);
    const output = wikiProductIds[previous.product.itemId] || previous.product.itemId;
    let matches = gameCrafting.filter(game => gameItemId(game.product.itemId) === output &&
      game.stations.some(entry => entry.stationTag === stationTags[station]));
    if (matches.length > 1) {
      const signature = componentSignature(previous.components);
      matches = matches.filter(game => componentSignature(game.components) === signature);
    }
    if (matches.length !== 1 || usedRows.has(matches[0].id)) {
      throw new Error(`Expected one unused game recipe for ${previous.id}; found ${matches.map(game => game.id).join(', ')}`);
    }
    const [game] = matches;
    usedRows.add(game.id);
    if (previous.duration.seconds !== game.craftSeconds) {
      durationChanges.push({ id: previous.id, gameRow: game.id, previousSeconds: previous.duration.seconds,
        craftSeconds: game.craftSeconds, boosterSeconds: game.boosterSeconds });
    }
    return craftRecipe(game, station, previous);
  });
}

for (const row of gameRecipes.recipes) {
  if (usedRows.has(row.id) || row.group === repairGroup) continue;
  const station = Object.keys(stationTags).find(key => row.stations.some(entry => entry.stationTag === stationTags[key]));
  if (!gameOnlyCandidates.has(row.id) || !station) {
    skippedRecipes.push({ id: row.id, name: row.name, reason: isCrewWeapon(row) ? 'Unreleased crew-weapon content' : 'No reviewed planner station' });
    continue;
  }
  const recipe = craftRecipe(row, station);
  const unsupported = [recipe.product, ...recipe.components].filter(item => !item.writable);
  if (unsupported.length) {
    skippedRecipes.push({ id: row.id, name: row.name, reason: 'Missing writable catalog entries', itemIds: unsupported.map(item => item.itemId) });
    continue;
  }
  craftingByStation[station].push(recipe);
  admittedRecipes.push({ id: row.id, name: recipe.product.name });
}

const upgrades = snapshot.recipes.filter(row => row.RecipeType === 'Building').map(row => {
  const previous = baseRecipe(row, 'upgrades');
  const upgradeTag = overrides.upgradeTags[row.Product];
  const game = gameHub.upgrades.find(entry => entry.tag === upgradeTag && !placeholderUpgrades.has(entry.tag));
  if (!game) throw new Error(`No managed game upgrade for ${row.Product}`);
  return {
    ...previous,
    upgradeTag,
    prerequisiteName: null,
    // The Cradle tables list the quest gates. The construction sequence is
    // documented at https://theforeverwinter.wiki.gg/wiki/Cognition_Cradle.
    requiredUpgradeTags: [...new Set([...game.requiredUpgradeTags, ...(overrides.upgradePrerequisites[upgradeTag] || [])])],
    questUpgradeTags: game.questUpgradeTags,
    category: game.category,
    minimumWater: game.water,
    credits: game.credits,
    duration: gameDuration(game.buildSeconds),
    components: gameComponents(game.items, previous.components)
  };
});

const upgradesByTag = new Map(upgrades.map(recipe => [recipe.upgradeTag, recipe]));
function prerequisiteChain(tag, visiting = new Set()) {
  const upgrade = upgradesByTag.get(tag);
  if (!upgrade) throw new Error(`Unknown hub prerequisite ${tag}`);
  if (visiting.has(tag)) throw new Error(`Hub prerequisite cycle at ${tag}`);
  const path = new Set([...visiting, tag]);
  return [...new Set(upgrade.requiredUpgradeTags.flatMap(required => [...prerequisiteChain(required, path), required]))];
}
for (const upgrade of upgrades) upgrade.prerequisiteChain = prerequisiteChain(upgrade.upgradeTag);

const repairs = gameRecipes.recipes.filter(row => row.group === repairGroup).map(row => {
  const broken = row.components.find(component => !component.itemId.startsWith('IFF_'));
  const iff = row.components.find(component => component.itemId.startsWith('IFF_'));
  if (!broken || !iff || row.components.length !== 2) throw new Error(`Unexpected repair inputs for ${row.id}`);
  const product = gameItem(row.product);
  return {
    id: row.id, product: product.name, productItemId: product.itemId, outputQty: product.quantity,
    broken: gameItemId(broken.itemId), brokenQty: broken.quantity, iff: gameItemId(iff.itemId), iffQty: iff.quantity,
    duration: gameDuration(row.craftSeconds, row.boosterSeconds)
  };
}).sort((a, b) => a.id.localeCompare(b.id));

const { workshop, munitions } = craftingByStation;
const crafting = [...workshop, ...munitions];
const recipes = [...crafting, ...upgrades];
if (new Set(recipes.map(recipe => recipe.id)).size !== recipes.length) throw new Error('Duplicate recipe ID');
if (upgradesByTag.size !== upgrades.length) throw new Error('Duplicate upgrade tag');
const dependencies = new Map();
for (const recipe of crafting) {
  const id = recipe.product.itemId;
  dependencies.set(id, new Set([...(dependencies.get(id) || []), ...recipe.components.map(component => component.itemId)]));
}
function checkCraftingCycles(id, visiting = new Set(), visited = new Set()) {
  if (visited.has(id) || !dependencies.has(id)) return;
  if (visiting.has(id)) throw new Error(`Crafting dependency cycle at ${id}`);
  visiting.add(id);
  for (const component of dependencies.get(id)) checkCraftingCycles(component, visiting, visited);
  visiting.delete(id);
  visited.add(id);
}
for (const id of dependencies.keys()) checkCraftingCycles(id);

const unresolved = [];
for (const recipe of recipes) {
  if (recipe.station !== 'upgrades' && !recipe.product.writable) unresolved.push({ recipeId: recipe.id, role: 'product', ...recipe.product });
  for (const component of recipe.components) {
    if (!component.writable) unresolved.push({ recipeId: recipe.id, role: 'component', ...component });
  }
}
const duplicateOutputs = [];
for (const [station, rows] of Object.entries(craftingByStation)) {
  const groups = new Map();
  for (const recipe of rows) {
    const id = recipe.product.itemId;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(recipe.id);
  }
  for (const [itemId, recipeIds] of groups) {
    if (recipeIds.length > 1) duplicateOutputs.push({ station, itemId, recipeIds });
  }
}

const { gameBuild } = gameRecipes;
const generatedAt = [gameRecipes.generatedAt, gameHub.generatedAt, snapshot.fetchedAt].sort().at(-1);
const data = {
  schemaVersion: 1, generatedAt, gameBuild,
  source: { url: snapshot.sourceUrl, fetchedAt: snapshot.fetchedAt, attribution: snapshot.attribution, pages: snapshot.pages },
  recipes: { workshop, munitions, upgrades }
};
const repairData = { schemaVersion: 1, generatedAt, gameBuild, recipes: repairs };
const audit = {
  schemaVersion: 1, generatedAt, gameBuild,
  counts: {
    workshop: workshop.length, munitions: munitions.length, upgrades: upgrades.length,
    components: recipes.reduce((sum, recipe) => sum + recipe.components.length, 0),
    unsupportedComponents: unresolved.filter(row => row.role === 'component').length,
    unsupportedProducts: unresolved.filter(row => row.role === 'product').length
  },
  unresolved, duplicateOutputs, admittedRecipes, skippedRecipes, durationChanges,
  skippedUpgrades: gameHub.upgrades.filter(upgrade => placeholderUpgrades.has(upgrade.tag))
    .map(({ tag, water, credits }) => ({ tag, water, credits, reason: 'Placeholder with no item requirements' })),
  productIdChanges: [{
    recipeId: 'IED1', previousItemId: 'IEDxplosive', itemId: 'RIG_EQUIPMENT_IED',
    reason: 'The recipe produces IED Equipment, which the catalog resolves on DamagedWeapons using DanglyDetailsData. IEDxplosive is a separate Items row.'
  }]
};
const hubProjection = {
  schemaVersion: 1, sourceUrl: 'https://theforeverwinter.wiki.gg/wiki/Innards',
  verifiedAt: gameHub.generatedAt, supportedGameVersion: gameBuild, attribution: snapshot.attribution,
  upgrades: upgrades.map(recipe => ({ tag: recipe.upgradeTag, recipeId: recipe.id, prerequisiteChain: recipe.prerequisiteChain }))
};

for (const [file, value] of Object.entries({
  'recipes.canonical.json': data, 'repair-recipes.canonical.json': repairData, 'recipe-audit.json': audit, 'hub-upgrades.json': hubProjection
})) {
  fs.writeFileSync(path.join(root, 'data', file), `${JSON.stringify(value, null, 2)}\n`);
}
fs.writeFileSync(path.join(root, 'public', 'modules', 'recipe-data.mjs'),
  `// Generated by scripts/generate-recipe-data.js. Do not edit by hand.\nexport const RECIPE_DATA = ${JSON.stringify(data)};\nexport const REPAIR_RECIPES = ${JSON.stringify(repairs)};\n`);
console.log(JSON.stringify(audit.counts, null, 2));
