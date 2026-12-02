# FW OCTO Editor — Agent Briefing

Read this before editing the webapp or save files. The **webapp** is the only supported interface. Legacy PowerShell scripts have been retired and are not part of this repository — do not build new functionality on them; extend the webapp instead.

## TL;DR

- All save edits go through the **webapp API** (`webapp/`, port 3000). Every write runs `integrity_check` + `foreign_key_check` + SHA-256 before/after hashes.
- The game **must be closed** while the app edits the live save.
- The app edits the **primary** `.dat` only. Two known-good variants are preserved automatically.
- The DB key is loaded from a local encrypted resource (never a plaintext file) and **never logged or exposed**. Users may set their own key via Settings; it's verified against the live save and stored AES-256-GCM-encrypted at rest.
- Inventory writes use the **uesave** engine (GVAS v3 / UE5). Structured edits are verified byte-identically.
- `setQuestReady` is **experimental** — the game may re-validate quest counters on load.

---

## 1. Webapp Architecture

`webapp/` is a Node/Express app with **no build step for the app itself** — the browser loads plain ES modules directly, no bundler in the request path. `express` is the only **runtime** dependency; `chart.js` is a **devDependency** whose ESM build is vendored into `public/vendor/` by `npm run vendor:chart` (committed output, re-run only when bumping the devDependency), so `npm ci --omit=dev` still installs zero extra runtime packages. It listens on `127.0.0.1:3000` (loopback only).

### Frontend
- **Entry:** `public/index.html` loads `public/app.mjs`
- **Modules:** `public/modules/` — vanilla ES modules, no bundler:
  - `core.mjs` — shared utilities, icons, escaping
  - `runtime.mjs` — app bootstrap, page routing, state
  - `api-client.mjs` — typed fetch wrappers
  - `ui-utils.mjs` — filtering, ranking, debounce, receipts
  - `charts.mjs` — Chart.js wrapper (`createChart`/`chartFigure`/`destroyCharts`); the only module that imports `vendor/chart.mjs`. Always call `destroyCharts(container)` right before an innerHTML swap that removes old canvases, and always pair a chart with the paired data table `chartFigure()` renders — never canvas-only. Validate any multi-series (categorical) chart palette with the `dataviz` skill's `scripts/validate_palette.js` (not a repo script) before shipping it; if nothing passes, fall back to `chartFigure`'s `panels` option (small multiples — a lone series needs no legend and no CVD-separation check).
  - `features/dashboard.mjs`, `characters.mjs`, `hub.mjs`, `inventory/` (`items.mjs` Items page, `item-policy.mjs` pure stackable/ownership rules, `catalog.mjs`, `rigs.mjs`), `vendors-repair.mjs`, `settings-planners.mjs`, `weapons.mjs`
  - `recipe-planner.mjs`, `recipe-data.mjs`, `game-data.mjs`
- **Styles:** `public/styles.css` + `public/css/*.css` (foundation, shared-pages, shell, inventory, progression, people-and-vendors, planners, repair, refinements)
- **Data:** `public/catalog.json`, loaded through the native ES module graph (`game-data.mjs` → `recipe-data.mjs`) — there is no separate `workshop-recipes.js`/`munitions-recipes.js` bundle
- **Vendored:** `public/vendor/` — committed ESM build of chart.js from `npm run vendor:chart`; not hand-edited

### Backend
- **Entry:** `server.js` — Express boot, CSRF, mutation gate, loopback bind
- **Routes:** `routes/api/` — all `/api/*` endpoints, split by domain (`settings.js`, `status.js`, `characters.js`, `hub.js`, `weapons.js`, `inventory.js`, `vendors.js`, `quests.js`, `backups.js`), mounted by `routes/api/index.js`; shared helpers in `routes/lib/context.js` (`resolveKey`, `runMutation`) and `routes/lib/handler.js` (`handle`, `handleMutation`)
- **Services:**
  - `saveService.js` — facade over `services/save/*.js`; relational tables (Characters, Currencies, Hub, Quests, Vendors, Weapon XP, Repair, …)
  - `gvasService.js` — facade over `services/gvas/*.js`; TempInventory via uesave + binaryParser fallback
  - `mutationService.js` — centralized staged writes with backup, integrity, rollback
  - `backupService.js` — versioned backups with manifests, restore, delete
  - `configService.js` — save-dir override + key-file resolution
  - `compatibilityService.js` — schema/tool/row readiness checks
  - `weaponBuildService.js` — BIS weapon build recommendations
  - `presetService.js` — saved weapon/rig presets
- **Utils:** `validation.js` (runShell, integrity, FK), `keyLoader.js` (secret), `processCheck.js` (game running?)

### Key technical facts
- Save is an encrypted SQLite3MC database (`cipher_compatibility = 3`).
- Character prestige = `Characters.Level` + `CharacterSkills` rows `PlayerSkill.Prestige.Health.02`..`Health.<Level>` (all State 1, nothing above the level, no `SpeedBuff` rows — the game's Nov 2026 migration deleted them; `setPrestige` deletes any it finds). Rule + provenance in `services/save/prestige-rule.js`. The prestige HP shown in the UI (`prestigeHealthBonus` in `game-data.mjs`: +40 per level 2..50, +80 at level 25, extracted from the game files) is approximate because an extra per-level `HealthModifier` is not modelled.
- SkillV2 (Nov 2026 update): the legacy skill tree was deleted by the game's migration; each Scav has 4 tiers + 10 passives (+ Gunhead heads), defined in `data/skills-v2.canonical.json`. Ownership = a `CharacterSkills` row named by the canonical tag (`Skill.SkillId.V2.<Key>.<Name>`, Gunhead heads `PlayerSkill.Gunhead.Head.*`); State 0 = owned/inactive, 1 = enabled (passives are always 1); Gunhead heads use the same State rule but exactly ONE head is equipped (State 1) at a time, with `PlayerSkill.Gunhead.Head.SMG05` as the default when no head row is State 1 (verified in-game 2026-12-02: equipping AK inserted AK State 1 and flipped SMG05 to 0; `Characters.ActiveSkill` is not used for heads); no row = not owned. Refund = delete the row. Rules: tier N needs any tier N-1 skill owned, passive Pn needs P(n-1), one enabled skill per tier, the free head SMG05 and the equipped head cannot be removed, two equipped heads are rejected, and the plan auto-equips SMG05 if a change would leave none equipped. There is no points counter: `earned = max(floor(LegacyXP/LegacyRate), MinPoints) + floor(max(0, PersistentXP - LegacyXP)/10000)` from `UserSettings` `SkillV2.*` rows + `Counter.XP` (`DataWindow.Persistent`; verified in-game 2026-12-02: +100,000 Persistent XP raised a Scav's points 43 -> 53, TugOfWar is not used, and `DataWindow.Limit` - what `/xp` writes - grants no points); `available = earned - sum(cost of owned tags)`. Prestige no longer resets skills. Logic lives in `services/save/skills.js`.
- Weapon levels (Nov 2026 update): all 51 weapons share one 50-level curve - cumulative weapon XP per level (L1 = 0, L2 = 550, ... L50 = 100,000) plus a per-level handling multiplier (1.0 at L1 to 0.75 at L50; meaning inferred from the exe's `HandlingMultiplier`/`ScatterMultiplier`, GRL00/GRL01/GRL02/PST07 are flat 1.0). Extracted from each `DT_<wpn>_WeaponPartUnlocks` table into `data/weapon-levels.canonical.json`; loaded + validated at boot by `services/weaponLevels.js` (`levelForXp()`), served by `GET /api/weapon-levels`. Part unlock thresholds in `weapon-builds.canonical.json` were verified identical (269/269) for build 27071276. Weapon XP page target = Level 50 = 100,000 XP (the old 100%-reference-save XP is no longer a UI target; `/api/weapon-xp/reference` remains). Base character stats (health/max sprint) are extracted per character in `game-data.mjs` `CHARACTER_META` (walk is wiki-measured); prestige XP caps are verified against `data/prestige-levels.canonical.json`.
- Character XP = `ScopedCounterValues` resolved through `Names`. Never reuse numeric IDs across saves.
- **Water** = `Currencies.RowName='WaterBarrels'`; **Credits** = `Currencies.RowName='TestCurrency'`.
- Hub unlocks = `PlayerUpgrades.UpgradeTag` rows (`Permanent=0`). The generator uses `data/game-hub-upgrades.snapshot.json` for prerequisite chains and Terminal/Welfare categories, with reviewed Cognition Cradle construction prerequisites in `data/recipe-map-overrides.json`. The Cradle group shows the saved quest statuses separately from construction. Crafting and repair quantities and base/Booster times come from `data/game-recipes.snapshot.json`.
- Inventory = GVAS blob `Name='TempInventory'` inside `BinaryData.Value`. `Items` MapProperty is a JSON array of `{key, value}` pairs. To add an item, `push` onto the array — assigning by key disappears on re-serialization.
- `KnownItems` (separate `BinaryData` blob) = the game's "discovered weapon attachments / rig containers" list, not a general item log (ammo/meds/drones/codex are never in it). `ensureInventoryItems()` (`services/gvas/inventory-write.js`, re-exported from `gvasService.js`) writes it in the same transaction as TempInventory whenever it adds a weapon part (sourceMap `'Items'`), so an added BIS part is also marked discovered; base weapons are intentionally excluded (never observed there in a real save).
- `VaultInventory` (separate `BinaryData` blob) = the home stash, distinct from `TempInventory`/`Currencies` — items and Credits stored there are invisible to every other page. Read-only today (`getVaultInventory()`).
- Drones are inventory items: `Drone_FastTravel`, `Drone_Construction`, `Drone_Recovery`.

---

## 2. Safety / Mutation Model

All writes flow through `mutationService.mutate(key, label, action)`:

1. Reject if another mutation is active (409).
2. Reject if the game is running (409).
3. Run compatibility checks (schema, tables, tools).
4. Create a session backup if none exists.
5. Stage all three save variants to a temp dir.
6. Take a rollback snapshot of the primary.
7. Hash + validate (integrity + FK) the live primary before writing.
8. Execute the service action against the staged directory.
9. Validate + hash the staged primary; reject if unchanged.
10. Re-check game-closed + live-hash-unchanged.
11. Atomically copy staged primary to live.
12. Re-validate + hash live; return full receipt (operationId, backupId, before/after hashes, integrity, FK, targetVerification, warnings, rollbackStatus).
13. On any failure after install: automatic rollback from snapshot.

Frontend pages check `afterIntegrity.passed` before accepting a result.

---

## 3. Conventions

- **Frontend:** vanilla ES modules. Add UI as functions that call `FWAPI.*`, then set `el.innerHTML`. Escape dynamic values with `esc()`.
- **Backend:** add service functions in `services/save/*.js` or `services/gvas/*.js` (export them from the domain module, then from the `saveService.js`/`gvasService.js` facade), wire a route in the matching `routes/api/*.js` domain file using `handle()`/`handleMutation()` from `routes/lib/handler.js`.
- **Input validation:** use `toNumber(value, label)` and `sqlStr(value, label)` from `saveService` before SQL interpolation. Wrap writes in `BEGIN IMMEDIATE … COMMIT`.
- **Circular dependency:** `gvasService.js` and `saveService.js` require each other. Always `require('../saveService')` lazily inside functions in `services/gvas/*.js` (see `inventory-write.js`, `rigs.js`).
- **Key secrecy:** never `console.log` the key, never return it in API responses, never write it to logs. `sanitizeOutput` redacts it from shell output.

---

## 4. Frontend Pages

| Page | Route | Purpose |
|---|---|---|
| Overview | `#dashboard` | Resources, faction trust, active character/loadout, tracked quests, inventory summary |
| Characters | `#characters` | Roster with health, prestige progress, available points, and expandable prestige controls |
| Character | `#character/:id` | Character stats and prestige editing, skill points, expandable active and passive skills |
| Weapon Builds | `#weapon-builds` | BIS recommendations, add missing parts for owned weapons |
| Presets | `#presets` | Saved weapon/rig configurations with EXR preview correlation |
| Weapon XP | `#weapon-xp` | Per-weapon level (1-50), XP, handling multiplier, set XP / set level, batch raise to Level 50 |
| Vendors | `#vendors` | Faction scores + trader unlocks |
| Stats | `#stats` | Read-only lifetime combat/progression stats: kills/deaths/damage by faction, per-character combat, per-map entry/extract/death, Tug-of-War territory control |
| Hub Upgrades | `#hub-upgrades` | Innards terminals/welfare with prerequisite chains |
| Workshop | `#workshop` | Batch component planner (38 recipes) |
| Munitions | `#munitions` | Batch component planner (23 ammo/grenade recipes) |
| Repair Bench | `#repair` | Repair timer, IFF chips, collect ready repairs |
| Items | `#items` | One page for the whole item catalog (925 known) merged with TempInventory: Ownership filter (default Owned), summary strip, lazy-rendered collapsible categories, quantity Set / +10 / +100 / Remove on owned items, Add on unowned. `#inventory` and `#add-items` remain aliases that open `#items` with Ownership preset to Owned / Not owned |
| Rigs | `#rigs` | Rig ownership, container kits, class/ownership filters |
| Backups | `#backups` | Create, restore, delete versioned backups |
| Diagnostics | `#diagnostics` | Read-only readiness: compatibility, game status, inventory round-trip |
| Settings | `#settings` | Save-directory override; key is loaded from resource only |

---

## 5. API Surface

### Health / Settings / Diagnostics
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Loopback health + compatibility |
| GET | `/api/status` | Game running, schema, backup hashes, mutation state, write readiness |
| GET | `/api/diagnostics` | Full readiness: compatibility, inventory round-trip, mutation state |
| GET | `/api/settings` | Active save dir, defaults, key source |
| POST | `/api/settings` | Update save-dir override and/or set/clear a custom DB key (verified against the live save; stored encrypted) |
| GET | `/api/schema` | Current DB schema |

### Characters
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/characters` | List characters: `{characterId, name, level, lifetimeXp, prestigeXp, prestigeCap, xp, points}`. `lifetimeXp` = `DataWindow.Persistent` (drives skill points), `prestigeXp` = `DataWindow.Limit` (prestige progress, what `/xp` writes), `prestigeCap` = cap for the current level, `xp` = DEPRECATED alias of `lifetimeXp`, `points` = SkillV2 summary (`computePoints` fields + `skillAvailable`) built by one batched query pair, or null |
| PUT | `/api/characters/:id/level` | LEGACY, level-only (writes `Characters.Level` without the prestige rows, a state the game never creates). Kept for API compatibility; the UI no longer calls it. Use `/characters/prestige` |
| POST | `/api/characters/prestige` | The only prestige write the UI uses ("Set prestige"): Level + prestige Health rows (02..Level; deletes rows above and any SpeedBuff rows); learned skills kept |
| GET | `/api/characters/:id/details` | `lifetimeXp`, `prestigeXp`, `prestigeCap`, deprecated `xp` (= lifetimeXp) + skill rows |
| PUT | `/api/characters/:id/xp` | Set prestige progress (`DataWindow.Limit`), 0..cap of the character's current level (`data/prestige-levels.canonical.json`; level 0 uses level 1's cap, 422 above the cap); does NOT grant skill points |
| POST | `/api/characters/:id/skills` | Set skill states (existing rows only). Server-side only: the UI no longer toggles prestige rows (they are derived from Level; the UI offers Repair via `/characters/prestige`) |
| GET | `/api/characters/:id/skill-tree` | SkillV2 tree merged with owned rows, derived points, Gunhead heads (read-only) |
| POST | `/api/characters/:id/skill-points` | Grant skill points; body `{points}` (integer 1-600) adds `points x 10,000` XP to the Scav's `DataWindow.Persistent` and `DataWindow.TugOfWar` `Counter.XP` (mirrored; a missing TugOfWar row is a receipt warning); never touches `DataWindow.Limit` |
| POST | `/api/characters/:id/skill-tree` | Buy/refund/enable SkillV2 skills; body `{skills:[{tag,owned,enabled}]}` (1-60 entries), validated against gating/order/budget rules |

### Progression
| Method | Route | Purpose |
|---|---|---|
| GET/POST | `/api/hub-upgrades` | List / set hub upgrades |
| GET | `/api/hub-upgrades/quest-progress` | Read saved Cognition Cradle quest statuses |
| GET | `/api/weapon-xp` | Weapon XP list |
| GET | `/api/weapon-xp/reference` | 100% reference XP baselines (no longer used by the UI) |
| GET | `/api/weapon-levels` | Read-only 50-level weapon curve: `{maxLevel, maxLevelXp, levels:[{level,cumulativeXp,handlingMultiplier}], flatHandlingWeapons}` (game data, no save access) |
| POST | `/api/weapon-xp/batch` | Batch-set weapon XP |
| PUT | `/api/weapon-xp/:weapon` | Set single weapon XP |
| GET | `/api/presets` | Saved presets |
| GET | `/api/weapon-builds` | BIS weapon builds |
| POST | `/api/weapon-builds/add-missing-owned` | Add BIS parts for all owned weapons |
| POST | `/api/weapon-builds/:weaponId/add-missing` | Add missing BIS parts for one weapon |
| POST | `/api/weapon-builds/:weaponId/add-missing-with-weapon` | Add the base weapon itself plus its missing BIS parts |
| POST | `/api/weapon-builds/:weaponId/parts/:partId/add` | Add specific BIS part |
| GET | `/api/stats` | Read-only lifetime combat/progression stats |

### Vendors
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/vendors` | Faction scores + trader unlocks + read-only vendor stock economy (`NPCVendorTypes`/`NPCVendorConsumedItems`) |
| PUT | `/api/vendors/faction/:scope` | Set faction score |
| PUT | `/api/vendors/trader/:key` | Set trader unlock |

### Inventory
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/inventory` | Structured inventory (uesave) |
| GET | `/api/inventory/search?q=` | Name-substring filter |
| GET | `/api/inventory/catalog` | 100%-save catalog + current holdings |
| POST | `/api/inventory/update` | Set item quantity |
| POST | `/api/inventory/add` | Add new item row |
| GET | `/api/rigs` | List rigs |
| POST | `/api/rigs/:rigId/add` | Add rig ownership |
| POST | `/api/rigs/:rigId/high-quality-set` | Add HQ container set |
| GET | `/api/vault` | Vault (home stash) items + Credits -- a separate GVAS blob from TempInventory/Currencies; read-only |

### Currencies
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/currencies` | Water + Credits |
| PUT | `/api/currencies/:rowName` | Set Water/TestCurrency amount |

### Dashboard / Repair / Quests
| Method | Route | Purpose |
|---|---|---|
| GET | `/api/dashboard` | Character + loadout + quests + inventory + currencies |
| GET | `/api/repair` | Repair bench status: `state` (`empty`/`repairing`/`finished`), `repair` job (`state`, `completionIso`, `remainingMs`, `weapon` always null - the save stores no weapon for the job), IFF chips, destroyed weapons |
| POST | `/api/repair/collect` | Skip the running timer (NextOccurrence=now); does not collect in-game. 409 unless a repair is `repairing` |
| POST | `/api/quests/:id/ready` | Mark quest ready to turn in (experimental) |

### Backups
| Method | Route | Purpose |
|---|---|---|
| POST | `/api/backup` | Create session backup |
| POST | `/api/backups` | Create labeled backup |
| GET | `/api/backups` | List backups |
| POST | `/api/backups/:id/restore` | Restore primary from backup |
| DELETE | `/api/backups/:id` | Delete backup |

Every write route returns `beforeIntegrity/afterIntegrity`, `beforeFk/afterFk`, `beforeHashes/afterHashes`, `operationId`, `backupId`, and `rollbackStatus`. Unknown `/api/*` paths return JSON 404.

---

## 6. Run / Restart

- Start: `cd webapp && npm start` (or `start.bat`). Opens `http://127.0.0.1:3000`.
- Stop: `webapp\stop.bat` (PowerShell wrapper around `stop.ps1`).
- **No hot-reload.** After editing `services/`, `routes/`, `utils/`, or `server.js`, restart node. `public/*` changes need only a browser refresh.
- Requires `tools/uesave-src/target/release/uesave.exe` for inventory read/write. Override with `GVAS_UESAVE_BIN`.
- Requires `C:\tmp\fw-tools\sqlite3mc\bin\sqlite3mc_shell_x64.exe`. Override with `FW_SQLITE_BIN`.
- The game must be closed while the app edits the live save.
- `npm run vendor:chart` regenerates `public/vendor/chart.mjs` from the `chart.js` devDependency; only needed when bumping that dependency, not part of the normal edit/refresh loop.

---

## 7. Tests

- Node tests: `npm test` (`node --test test/*.test.js`)
- Browser tests: `npm run test:browser` (Playwright; uses intercepted static fixtures, never touches live save)

### Release notes

Every push to `main` releases. Record user-visible changes under `## [Unreleased]` in `CHANGELOG.md`; that section becomes the GitHub release body. Never add a version heading or bump a version by hand. `CONTRIBUTING.md` → Releases has the details.

---

## 8. Version-change Rule

After a major game update, treat encryption, table schema, internal tags, reference compatibility, and GVAS formulas as **unverified**. Reinspect raw bytes and prove the smallest possible staged test before larger edits. Re-run the uesave round-trip (`to-json` → `from-json` → compare SHA-256) on the new save blob before trusting structured edits.

---

## 9. Known Paths

```
Live save directory:    C:\Users\Admin\AppData\Local\ForeverWinter\Saved\SaveGames
Backup root:            C:\Users\Admin\AppData\Local\ForeverWinter\Saved\SaveBackups
SQLite3MC shell:        C:\tmp\fw-tools\sqlite3mc\bin\sqlite3mc_shell_x64.exe
Key source (dev):       C:\Users\Admin\Documents\Forever Winter\fwinter-db-key.txt (plaintext, private, never shipped)
Key resource (runtime): C:\Users\Admin\Documents\Forever Winter\webapp\resources\dbkey.resource.json (AES-256-GCM encrypted)
100% reference save:    C:\Users\Admin\Documents\Forever Winter\reference\YOUR_HASHCODE_HERE.dat
Webapp:                 C:\Users\Admin\Documents\Forever Winter\webapp\
uesave binary:          C:\Users\Admin\Documents\Forever Winter\tools\uesave-src\target\release\uesave.exe
App settings:           C:\Users\Admin\Documents\Forever Winter\webapp\config\settings.json (gitignored, mode 0o600)
Temp scripts/exports:   C:\Users\Admin\Documents\Forever Winter\.temp/  (clean before session end)
```
