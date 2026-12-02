# Developer Guide — FW OCTO Editor

For setup, prerequisites, environment variables, and running the app/tests, see `INSTALL_GUIDE.md`. This guide assumes a working local install and covers architecture, request lifecycle, and how to extend the app.

## System Architecture & Design Patterns

### Architectural Paradigm
The application follows a **layered service architecture** with no formal MVC framework:

```
public/                  Vanilla JS SPA (no bundler, no framework)
  index.html             Markup + inline CSS (~370 lines)
  app.mjs                Entry point — imports feature modules
  modules/
    core.mjs             Composition root re-exporting dom.mjs, icons.mjs, feedback.mjs, game-data.mjs (~104 lines)
    dom.mjs              DOM helpers, escaping, loading/busy state
    icons.mjs            Icon lookups
    feedback.mjs         Toasts, notices, receipts, confirm dialogs
    game-data.mjs        Character/hub/prestige constants
    runtime.mjs          App bootstrap, page routing, state
    api-client.mjs       Typed fetch wrappers
    ui-utils.mjs         Filtering, ranking, debounce, receipts
    features/
      dashboard.mjs      Overview page
      characters.mjs     Characters + character detail
      weapons.mjs        Weapon builds, presets, weapon XP
      inventory/         Items page + rigs (index.mjs, catalog.mjs, items.mjs, item-policy.mjs, item-view.mjs, facets.mjs, rigs.mjs)
      vendors-repair.mjs Vendors + repair bench
      settings-planners.mjs Settings + workshop + munitions
      hub.mjs            Hub upgrades
    system/              Backups + diagnostics (index.mjs, router.mjs, dispatcher.mjs, diagnostics.mjs, safety-status.mjs, backups.mjs, acknowledgements.mjs, status-utils.mjs)
    recipe-planner.mjs   Workshop/munitions planning logic
    recipe-data.mjs      Recipe definitions
  styles.css             Base styles
  css/
    foundation.css
    shared-pages.css
    inventory.css
    progression.css
    people-and-vendors.css
    planners.css
    repair.css
    refinements.css
  catalog.json           100%-save item catalog

routes/
  api/                   Express Router — all /api/* endpoints, split by domain
    index.js             Mounts settings, status, characters, hub, weapons,
                          inventory, vendors, quests, backups routers
    settings.js, status.js, characters.js, hub.js, weapons.js,
    inventory.js, vendors.js, quests.js, backups.js
  lib/
    context.js           resolveKey(req), runMutation(req, label, callback)
    handler.js           handle(fn, opts) / handleMutation(label, fn, opts) —
                          shared try/catch + receipt-response wrappers
  pages.js               SPA fallback (non-/api GETs -> index.html)

services/
  saveService.js         67-line facade re-exporting webapp/services/save/*.js
  save/
    paths.js, validators.js, receipt.js, constants.js, characters.js,
    hub.js, weapons.js, vendors.js, currencies.js, dashboard.js,
    repair.js, stats.js
                          Relational-table reads/writes (SQLite), split by domain.
                          receipt.js exports withWriteReceipt(dbPath, key, run,
                          { withFk }), factoring out the before/after
                          integrity+FK+hash snapshot every write repeated inline.
  gvasService.js         Facade re-exporting webapp/services/gvas/*.js
  gvas/
    paths.js, constants.js, codec.js, inventory-read.js,
    inventory-write.js, rigs.js, vault.js
                          TempInventory / GVAS blob engine, split by concern.
                          The documented saveService circular-dependency
                          workaround is preserved: inventory-write.js and
                          rigs.js lazily require('../saveService') inside
                          functions.
  binaryParser.js        Legacy heuristic inventory parser (~178 lines, fallback only)
  mutationService.js     Staged copy-on-write mutation orchestrator (~122 lines)
  backupService.js       App-level backup creation / restore / delete (~188 lines)
  configService.js       Save-directory override + AsyncLocalStorage context (~94 lines)
  compatibilityService.js Pre-write compatibility checks (~33 lines)
  weaponBuildService.js  BIS weapon build selection + part ownership logic (~73 lines)
  presetService.js       Weapon/rig preset parsing from PlayerCustomRigs (~24 lines)

utils/
  validation.js          SQLite3MC shell wrapper, integrity/FK checks, output sanitization (~85 lines)
  keyLoader.js           Loads the 32-char DB key from the encrypted bundled resource
  keyProtect.js          AES-256-GCM encrypt/decrypt + SCRAM-SHA-512-style verifier for the DB key
  processCheck.js        Detects if The Forever Winter game process is running (~18 lines)
```

### Key Design Decisions
- **No build step**: `server.js` + `public/app.mjs` are served directly. Feature code lives in vanilla ES modules under `public/modules/`. No transpilation, bundling, or framework runtime.
- **Single runtime dependency**: Only `express` is in `dependencies`.
- **Loopback-only binding**: Server listens on `127.0.0.1:3000`; it can overwrite the live save, so network exposure is prevented at the bind level.
- **Staged mutations**: `mutationService.mutate()` copies the live save to a temp directory, runs the action there, validates, then atomically installs. If installation validation fails, it **automatically rolls back** using a pre-install snapshot.
- **Write safety gates**: Every mutation checks (1) game is closed, (2) compatibility is confirmed, (3) no concurrent mutation is active, (4) live save hasn't changed during staging.
- **Frontend state management**: No framework state manager. The SPA uses module-scoped variables (`_inventory`, `_weaponXp`, `_rigData`, etc.) and re-fetches data after mutations. Session storage preserves filter/selection state across page navigations.

## Request Lifecycle & Data Flow

### Read Request (e.g., `GET /api/characters`)
1. **Middleware pipeline** (`server.js`): Host validation (rejects non-loopback `Host` headers), security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, CSP), JSON body parsing (50MB limit), static file serving.
2. **Route handler** (`routes/api/*.js`): Calls `resolveKey(req)` (`routes/lib/context.js`), which returns `configService.getActiveKeyOverride()` (a user-supplied key, if set) or falls back to the boot-time bundled key from `app.locals.dbKey`. Checked per-request so a key change in Settings takes effect without a restart.
3. **Service layer** (`saveService.listCharacters(key)`): Builds parameterized SQL, calls `runShell(dbPath, key, [sql])`.
4. **Shell execution** (`utils/validation.js`): Spawns `sqlite3mc_shell_x64.exe`, pipes `PRAGMA key`, `PRAGMA cipher_compatibility = 3`, the SQL, and `.quit`. Filters `ok` lines and redacts the key from output via `sanitizeOutput()`.
5. **Response**: Service returns parsed JSON; route sends `res.json()`.

### Write Request (e.g., `PUT /api/characters/:id/level`)
1. **CSRF / mutation gate** (`server.js`): Rejects non-GET mutations without a valid `X-CSRF-Token`, blocks if another mutation is active, and rejects if the game process is running.
2. **Route handler**: Validates input, wraps the service call in `runMutation(req, label, callback)`.
3. **Mutation orchestrator** (`mutationService.mutate`):
   - Creates a session backup (`before-<label>-<timestamp>`).
   - Copies all three save variants to a temp directory.
   - Takes a pre-install hash of the live primary.
   - Runs the action callback against the temp directory (via `configService.withSaveDir`).
   - Validates the staged database (integrity + foreign keys).
   - Re-checks that the live primary hasn't changed.
   - Atomically copies staged primary over live primary.
   - Re-validates the installed live save.
   - Returns a unified receipt with `operationId`, `backupId`, `beforeHashes`, `afterHashes`, `beforeIntegrity`, `afterIntegrity`, `beforeFk`, `afterFk`, `targetVerification`, and `rollbackStatus`.
4. **Rollback on failure**: If any step after installation throws, the service restores the pre-install snapshot and reports `rollbackStatus`.

### GVAS / Inventory Write Path
1. `gvasService` reads the encrypted `TempInventory` blob from `BinaryData`.
2. Decrypts and pipes through `uesave to-json` in a temp directory.
3. **Mandatory byte-identical round-trip check**: `to-json -> from-json` must reproduce the original blob exactly. If not, inventory writes are disabled.
4. Edits are made in-place on the parsed JSON object.
5. `uesave from-json` re-serializes the blob.
6. Blob is written back to SQLite via `UPDATE BinaryData SET Value = X'<hex>'`.
7. Full verification: installed blob hash, JSON re-parse, entry count, and quantity checks.

## Core Modules & Services

### `saveService.js`
A 67-line facade re-exporting the domain modules under `services/save/*.js`, kept as a single entry point so existing `require('./services/saveService')` call sites across `routes/`, other `services/`, `scripts/`, and `test/` don't need to change. The primary relational-table service. Contains:
- **Input validators**: `toNumber`, `toInteger`, `sqlStr`, `requireChangedRows`. All server-side; no client coercion is trusted.
- **Character operations**: `listCharacters`, `updateCharacterLevel`, `setPrestige` (applies the rule in `services/save/prestige-rule.js`: `Health.02..Health.<Level>` State 1, rows above the level and all `SpeedBuff` rows deleted, exact row-set verified), `listCharacterDetails`, `setCharacterXp` (prestige-cap progress, `DataWindow.Limit`), `setCharacterSkills`, plus the SkillV2 tree (`getSkillTree`, `setSkillTree`, `grantSkillPoints` in `services/save/skills.js`; pure helpers `computePoints`, `buildSkillTree`, `planSkillTreeChange` are unit-tested without a save).
- **Hub upgrades**: `listHubUpgrades`, `setHubUpgrades` (preserves unknown tags, replaces managed set).
- **Weapon XP**: `listWeaponXp`, `setWeaponXp`, `batchSetWeaponXp`, `getReferenceWeaponXp` (reads the 100% reference save on demand).
- **Vendors**: `listFactionScores`, `setFactionScore`, `listTraderUnlocks`, `setTraderUnlock`.
- **Currencies**: `getCurrencies` (`WaterBarrels`, `TestCurrency`), `setCurrency`.
- **Dashboard**: `getDashboardData` aggregates character, loadout, quests, inventory, and currencies.
- **Repair**: `getRepairStatus` (repair timer, bench unlock, IFF chips, destroyed weapons), `collectRepair` (sets `NextOccurrence` to now), `setQuestReady` (experimental — the game may re-validate quest counters on load and revert the status).
- **Hashing**: `getFileHashes()` computes SHA-256 for all three save variants.
- **Shared write-receipt helper**: `services/save/receipt.js` exports `withWriteReceipt(dbPath, key, run, { withFk })`, factoring out the before/after integrity+FK+hash snapshot that nearly every write function used to repeat inline. It captures the "before" snapshot, awaits `run()` (which performs the mutation and its own SQL-level verification), captures the "after" snapshot, and merges whatever `run()` returned over the shared envelope — `run()`'s fields win on overlap. `setCurrency()` is the one write that never checked foreign keys, so FK capture is optional via `withFk: false`.

### `gvasService.js`
A facade re-exporting the domain modules under `services/gvas/*.js`, kept as a single entry point for the same reason as `saveService.js`. The GVAS blob engine. Contains:
- `readTempInventoryBlob` / `writeTempInventoryBlob` — decrypt/encrypt via SQL shell.
- `blobToJson` / `jsonToBlob` — shell out to `uesave to-json` / `uesave from-json` in temp dirs.
- `listInventoryItems` — structured read across `Items_0`, `Weapons_0`, `Danglies_0`; falls back to `binaryParser` if uesave is unavailable.
- `updateInventoryItem` / `addInventoryItem` / `ensureInventoryItems` — structured writes (verified in-game).
- `readAllMaps` / `readNamedBlobJson` — generic GVAS readers for other blobs (`PlayerLoadout`, `PlayerCustomRigs`).
- `listRigs` / `addRigOwnership` / `addHighQualityContainerSet` — rig and container structured edits (verified in-game).
- **Circular dependency note**: `saveService` requires `gvasService` and vice versa. `gvasService` uses lazy `require('./saveService')` inside functions to avoid empty exports at load time.

### `mutationService.js`
The single entry point for all database mutations. Enforces:
- Game-closed checks before and during mutation.
- Compatibility validation.
- Session backup creation.
- Staged copy-on-write with temp directory isolation.
- Pre/post integrity, foreign-key, and hash verification.
- Automatic rollback on post-install validation failure.

### `configService.js`
Manages the save-directory override and `AsyncLocalStorage` context. Key behaviors:
- `getSaveDir()` returns the override, the `AsyncLocalStorage` context (for staged mutations), or the default.
- `withSaveDir(dir, callback)` runs a callback in an `AsyncLocalStorage` context so nested service calls resolve the temp directory correctly.
- **Database keys are never persisted in plaintext.** `POST /api/settings` accepts an optional `dbKey`: a 32-character string is verified against the live save (if one exists) via `runIntegrityCheck`, then AES-256-GCM encrypted (`utils/keyProtect.js`) with a per-install secret (`config/.instance-secret`, gitignored) before being written to `config/settings.json`; `null`/`''` clears it back to the bundled default. `getActiveKeyOverride()` decrypts and returns the plaintext override in memory only, never persisting or logging it.

### `backupService.js`
Creates timestamped backup directories with `MANIFEST.json` containing SHA-256 hashes for all three save variants. Restore requires the exact confirmation phrase `RESTORE <id>` and creates a safety backup before replacing the live primary.

### `compatibilityService.js`
Pre-write gate that checks:
- All three save variant files exist.
- `sqlite3mc_shell_x64.exe` is available.
- Required tables (`BinaryData`, `Characters`, `CharacterSkills`, `Currencies`, `Names`, `PlayerUpgrades`, `ScopedCounterValues`) exist.
- Required rows exist (21 total from a fixed formula).

### `weaponBuildService.js`
Deterministic best-in-slot (BIS) weapon build selector. Uses canonical weapon/part data from `data/weapon-builds.canonical.json` and a scoring formula that weights accuracy, stability, damage, rate of fire, magazine size, and optic FOV suitability by weapon category (precision vs close-quarters). Handles part dependencies and suppression preferences. Exposes:
- `listBuilds(key)` — enriches builds with inventory ownership and XP gating.
- `addMissing(key, weaponId)` — adds all missing BIS parts for a weapon.
- `addBuildPart(key, weaponId, partId)` — adds a single BIS part.
- `addMissingForOwnedWeapons(key)` — adds missing BIS parts for every owned weapon.

### `presetService.js`
Parses saved weapon and rig presets from the `PlayerCustomRigs` GVAS blob. Correlates with local `.exr` preview files found in the game's Saved directory. Exposes attachment overrides, container/frame changes, active preset detection, and BIS comparison.

## Frontend Architecture & UI Deep Dive

### SPA Structure
The frontend is a **hand-rolled vanilla JS SPA** with no framework, no bundler, and no build step. The entry point is `public/app.mjs`, which imports feature modules from `public/modules/`. CSS is split across `public/styles.css` and `public/css/*.css`. Pages are `<div class="page">` sections toggled via `hidden` and CSS classes.

### Navigation & Routing
- **Top safety bar**: Five indicators (Game status, Compatibility, Writes, Session backup, Active save) polled every 10 seconds via `/api/status`.
- **Primary nav**: Grouped buttons (Overview, Progression, Innards, Inventory, System) with mobile-responsive hamburger menu.
- **Aliases**: `#inventory` and `#add-items` are not nav buttons. `ROUTE_ALIASES` in `system/router.mjs` resolves them to `{ page: 'items', ownership }` (Owned / Not owned), so direct loads and Back/Forward land on `#items` with that Ownership preset; the URL is left as typed. In-app links use `data-page-target="items"` with an optional `data-ownership`.
- **Page routing**: `showPage(pageName)` hides all `.page` elements, shows the target, updates nav active state, focuses the heading for accessibility, and triggers page-specific loaders.

### State Management
- **Module-scoped variables**: Each page's data is held in a top-level variable (e.g., `_rows` in `items.mjs`, `_weaponXp`, `_rigData`, `presetData`, `weaponBuildData`).
- **Session storage**: Persists filter selections and dropdown choices (preset type, weapon build category/ID, rig filters).
- **No centralized store**: Pages re-fetch from the API after mutations. The `api()` helper wraps `fetch` with CSRF token injection, mutation locking (`mutationRequestActive`), and aria-busy management.

### Page-by-Page Functionality

#### Overview (`page-dashboard`)
Aggregated dashboard loading four endpoints in parallel:
- `/api/dashboard` → character, loadout, quests, inventory summary, currencies.
- `/api/vendors` → faction trust cards.
- **Resources card**: Water, Credits, and three utility drones (Fast Travel, Construction, Recovery). Each has a quantity input and Set/Add buttons. Currencies use `PUT /api/currencies/:rowName`; drones use `POST /api/inventory/update` or `POST /api/inventory/add`.
- **Faction Trust card**: Visual progress bars for each faction's `FactionScore`.
- **Active Character & Loadout**: Shows selected character's HP (base + prestige), prestige level, XP bar, walk/sprint speeds, and equipped weapons with attachment counts and rig nickname.
- **Tracked Quests**: Summary badges (Complete, Ready, In Progress, Not Started). Active quests listed with state, progress, and "Mark Ready to Turn In" button for in-progress quests.
- **Inventory Summary**: Item type count, total units, and navigation shortcuts.

#### Characters (`page-characters`)
- Loads `/api/characters` and `/api/dashboard` in parallel.
- Renders a card grid with character metadata (icon, name, role, blurb, health, walk/sprint, and the four SkillV2 tier names).
- Each card shows prestige level, two XP lines ("Prestige progress X / cap" with a bar, and "Lifetime XP"; `xp-ui.mjs` `xpReadoutHtml`, shared with the detail page and Overview), a "Prestige ready" / "Max prestige" badge, per-Scav "Skill points: N available · M earned" with a "Skill available" badge (from `points` in `GET /api/characters`, batched in `skills.js` `loadPointsSummaries`), and controls: one Set prestige (`set-prestige` → `POST /characters/prestige`: level + prestige health rows; learned skills are kept), Progress (prestige progress, validated 0..cap, `DataWindow.Limit`), Open Skill Editor. The level-only `PUT /characters/:id/level` is legacy and unused by the UI.
- Active character is highlighted with an amber border and badge.

#### Character Detail / Skill Editor (`page-character`)
- Loads `/api/characters`, `/api/characters/:id/details` and `/api/characters/:id/skill-tree`.
- Shows prestige level, approximate total health (`prestigeHealthBonus`), the same two-line XP readout, and a points breakdown (`Earned 49 = 49 from legacy XP (570,402 ÷ 11,550) + 0 from new XP (0 ÷ 10,000) · Spent 6`, with the migration minimum shown when it applied).
- **SkillV2 tree** (`/skill-tree`): points summary (available / full-tree cost, earned & spent), Tiers I–IV with drawback text, mode badge (ALWAYS ON / TRIGGERED), cost and owned/active state; Gunhead's tier I shows the four heads with Buy / Equip / Refund (the equipped head is the one with State 1; Equip stages the swap, and the equipped head cannot be refunded); a "Grant points" editor (`grant-skill-points`, `POST /api/characters/:id/skill-points`) adds N x 10,000 Persistent XP, verified in-game to convert to points; the 10 ordered passives. Buy / Refund / Activate / Deactivate are **staged client-side** (`skill-stage`, `discard-skill-changes`) with the same rules the server enforces — tier N needs a tier N−1 skill owned, passives in order, one active skill per tier, points budget, no cascading refunds — and `apply-skill-tree` POSTs only the changed entries. Unknown leftover rows appear read-only under "Other skill rows".
- **Prestige bonuses**: read-only chips for the `PlayerSkill.Prestige.*` rows (derived from the level). If the rows differ from `Health.02..Health.<Level>` State 1, a warning and a `repair-prestige` button re-apply the current level through `POST /characters/prestige`. `POST /characters/:id/skills` remains server-side only.

#### Hub Upgrades (`page-hub-upgrades`)
- Loads `/api/hub-upgrades` and `/api/inventory` in parallel.
- Renders flat section headings (Terminals, Welfare, Special) with `N / M built` counts and titled group rows (Crafting Stations, Water Tank, Defense Turrets, etc.) with their own `N / M built`. Only the section heading collapses.
- Each card shows: icon, name, status badge, description, a meta row (water, credits, build time), prerequisite with met/unmet state, and a "Required materials (N)" disclosure with on-hand counts.
- **Two explicit paths** per not-yet-built card: "Grant (free)" writes the `PlayerUpgrades` row directly (nothing spent); "Add materials to build in-game" (`add-upgrade-materials`) adds the missing writable materials so the player pays water/credits and builds in the game. Built cards offer Remove only.
- Sticky filter bars (`.filter-bar--sticky`, shared by Items, Weapon XP, Presets, Crafting, Rigs, Weapon Builds, Innards) dock at `top: var(--shell-header-bottom)` under the app header with an opaque fill and z-index 30 (header is 40).
- **Bulk actions**: "Unlock All Known" and "Clear All".
- Unlock/Lock/Permanent buttons per card. Prerequisites gate the Unlock button's disabled state.

#### Weapon Builds (`page-weapon-builds`)
- Loads `/api/weapon-builds`.
- Top section: "Owned weapon loadout kit" button adds missing BIS parts for every supported weapon currently in inventory.
- Toolbar: search, category filter, weapon selector dropdown.
- Detail view: selected weapon's base stats, balanced score, suppression status, owned/missing part count.
- Part cards show slot, name, stat contribution, dependencies, required XP, ownership status, and Add button for missing parts.
- Source disclosure explains that saved presets only store changed overrides.

#### Presets (`page-presets`)
- Loads `/api/presets`.
- Read-only view of saved weapon and rig presets from `PlayerCustomRigs` + `PlayerLoadout`.
- Search, type filter (weapons, rigs, all).
- Weapon preset cards: active badge, EXR preview badge, attachment overrides, BIS match/missing counts.
- Rig preset cards: container and frame overrides, EXR preview badge.

#### Weapon XP (`page-weapon-xp`)
- Loads `/api/weapon-xp` and `/api/weapon-xp/reference` in parallel.
- Category filter dropdown populated from weapon metadata.
- Weapon cards grouped by category: current XP, reference XP target, progress bar, delta to target, "At or above reference" badge.
- Actions: Set XP (manual input), Set to reference value, "Set visible to their reference XP" (batch).
- Batch endpoint (`POST /api/weapon-xp/batch`) updates up to 250 weapons atomically.

#### Items (`page-items`, route `#items`)
Replaces the former Inventory and Add Items pages. Code: `features/inventory/items.mjs`, pure rules in `item-policy.mjs`.
- Loads `/api/inventory` and `/api/inventory/catalog` in parallel (plus `catalog.json` for names/descriptions) and merges them into one row per item id: `hasRow` (an entry exists in TempInventory, quantity may be 0) or catalog-only. If the catalog endpoint fails the page still lists owned items and shows an alert banner plus a toast; if `catalog.json` fails the existing "Item catalog failed to load" banner shows.
- Summary strip (`metricGrid`): owned types, owned units, catalog coverage (owned known items / known items), rows needing review.
- One filter bar: search, Ownership (All, Owned, Not owned, Empty (0)), category, sub-type, source, Quantity (any, >=10, >=100), "Needs review", Clear filters (which also sets Ownership to All). The first visit defaults to Owned; the filter persists across visits until an alias or `data-ownership` link presets it. Owned = quantity > 0, Not owned = no row in the save, Empty = a row holding 0.
- Categories are disclosure sections. Only expanded sections render cards, 60 at a time ("Show more"); search expands every matching section. Filtering is a plain array pass over ~925 rows.
- Owned card: current quantity, "Quantity" editor + Set (`update-item`), "+10" / "+100" (`bump-item`, client-side current + N via `/inventory/update`) on stackable items only, and Remove (`remove-item`, `confirmAction`, writes quantity 0; the row stays in the save with 0). Setting 0 through Set uses the same Remove confirmation. There is no "Max" button anywhere.
- Stackable = category Ammo, Consumables, Materials or Loot, plus Drone_FastTravel/Construction/Recovery and Codex ids (`isStackable` in `item-policy.mjs`). Base/damaged weapons, attachments, weapon parts, equipment/rig equipment, large items, quest items and uncategorised items get no quick-add buttons.
- Unowned card: Quantity + Add (`add-item`, `POST /inventory/add`; an add is never followed by an update). A successful write swaps just that card in place and updates the summary strip.

#### Rigs (`page-rigs`)
- Loads `/api/rigs`.
- Summary metrics: owned/total rigs, missing count, unique HQ module types.
- Search, ownership filter (all, missing, owned), weight class filter.
- Rig cards: name, weight class, ownership badge, base/HQ capacity, weight, slot breakdown (large, medium, small, open, weapon bins), compatible characters, HQ container set details.
- Actions: Add rig (ownership), Add HQ set (increments all high-quality containers by 1).
- Filter state persisted in session storage.

#### Vendors (`page-vendors`)
- Loads `/api/vendors`.
- **Vendor roster**: wiki-canonical list of vendors (Heisenburg, Slade, Bunco, Bundleton, Auto-Vendor, Luca, Kane, Vladelets) with faction, availability type (default, water, flag, auto), and status.
- **Faction Trust**: Per-faction score input with tier presets (Untrusted: -1000, Neutral: 50000, Trusted: 239000). Visual trust track with draggable indicator.
- **Trader Unlock**: Toggle buttons for `Trader.Kane.Unlocked` and `Trader.Luca.Unlocked`.

#### Repair Bench (`page-repair`)
- Loads `/api/repair`.
- **Bench state** (`state` from `/api/repair`, `repair-model.mjs`): Empty (no job) / Repairing (time left, finishes at) / Finished (the game keeps the bench occupied until the weapon is collected in-game). Shown identically in the summary tile, the job panel and the recipe banner. The save does not record which weapon is being repaired (`TimedEvents` is only Name/NextOccurrence/Period/RepeatCount), so the panel shows "Not recorded in the save".
- **Finish now (skip timer)**: only while Repairing; sets `NextOccurrence` to now. It does not collect the weapon and does not free the bench. Hidden when Empty; replaced by guidance when Finished. The server returns 409 when no repair is running.
- **Workbench status**: Whether the Repair Bench upgrade is built.
- **Faction IFF Chips**: On-hand counts of all 9 IFF chips (3 factions × 3 levels) with "used by N weapon(s)" annotations.
- **Repairable Weapons**: recipe cards show material readiness independent of the bench (Ready / "Ready when bench is free" / Missing destroyed weapon / Need N more IFF), ready first, with an All / Materials ready / Missing filter. The bench constraint is a single banner.

#### Workshop (`page-workshop`) & Munitions (`page-munitions`)
- Shared recipe planner architecture (`recipe-planner.mjs`).
- Loads `/api/inventory` to build local inventory map.
- Product search, product selector, quantity input.
- Component preview: lists each requirement with needed/have/missing/unsupported status.
- Each recipe card shows a meta row (units you own, output per craft, craft time, station). "Qty" is the number of product units wanted ("Crafts" when a craft yields one unit); crafts = ceil(units / output per craft), and component totals are for that many crafts, with owned intermediate products subtracted.
- Actions: "Add missing parts" (`craft-add-missing`, adds only the shortfall; disabled when nothing is missing) and "Add full set" (`craft-add-all`, adds every component for the crafts regardless of holdings). Both confirm with exact item counts and POST `/api/inventory/add` per component. Components beyond four collapse behind "Show all N components" (shortfalls listed first). A Sort control offers Name A-Z / Ready first.
- Uses `POST /api/inventory/add` with fallback to `POST /api/inventory/update` if item already exists.
- Workshop covers 37 products; Munitions covers 23 products.

#### Backups (`page-backups`)
- Loads `/api/backups` and `/api/status`.
- Create backup with label (1–48 chars, alphanumeric + spaces/underscores/hyphens).
- Backup list shows name, creation time, app version, manifest validity, active session backup indicator.
- Restore requires typing exact confirmation phrase `RESTORE <id>`. Creates safety backup first, validates staged primary, then installs.
- Delete requires typing `DELETE <id>`.
- Receipt display shows backup ID, safety backup ID, restored files, and installed SHA-256.

#### Diagnostics (`page-diagnostics`)
- Loads `/api/diagnostics`.
- Read-only checks rendered as diagnostic cards:
  - Three save variants present
  - SQLite3MC available
  - uesave available
  - Key and schema compatible
  - Inventory byte-identical round-trip
  - Game process closed
  - Write readiness
  - Session backup status
  - Steam Cloud warning
- Detailed section shows checked timestamp, active save directory, schema fingerprint, inventory maps, and blocking reasons.

#### Settings (`page-settings`)
- Loads `/api/settings`.
- Save directory input with native directory picker (`webkitdirectory`) and "Use default" clear button.
- Database Key section: status line (bundled vs. custom key), a write-only password field to enter a custom key (with a show/hide toggle), and a "Use default key" button to clear the override. A candidate key is verified against the live save before being accepted.
- Save Settings persists `saveDir` and (if provided) the AES-256-GCM-encrypted `dbKeyOverride` to `config/settings.json` (mode `0o600`); the plaintext key itself is never written to disk.

### Centralized Event Handling
All click actions are dispatched through a single `document.addEventListener('click', ...)` handler that reads `data-action` attributes. Supported actions include:
- `set-resource`, `add-resource` — dashboard currencies/drones
- `set-prestige`, `set-character-xp`, `show-character` — characters
- `set-detail-prestige`, `repair-prestige`, `set-detail-xp`, `skill-stage`, `discard-skill-changes`, `apply-skill-tree`, `grant-skill-points` — character detail
- `bulk-hub`, `toggle-section`, `toggle-upgrade`, `add-upgrade-materials` — hub upgrades
- `weapon-build-add-part`, `weapon-build-add`, `set-weapon-xp` — weapon builds
- `update-item`, `bump-item`, `remove-item`, `add-item` — Items page writes (all in `MUTATION_ACTIONS`); `toggle-items-section`, `toggle-all-items`, `show-more-items` — Items disclosure/paging
- `add-rig`, `add-rig-kit` — rigs
- `set-faction`, `toggle-trader` — vendors
- `collect-repair` — repair bench
- `quest-ready` — quests
- `show-page` — navigation

## Error Handling & Logging

- **No global error handler middleware**: Each route uses its own `try/catch`, returning `{ error, operationId, backupId, rollbackStatus }` for 500s.
- **Key redaction**: `sanitizeOutput()` in `validation.js` replaces the DB key in all shell stdout/stderr with `***REDACTED***` before it reaches logs or error messages.
- **Structured error objects**: Service errors are plain `Error` instances augmented with `.status` (e.g., `Object.assign(new Error('...'), { status: 422 })`). Routes use `err.status || 500`.
- **Verification-first**: Every mutation verifies affected rows and target values before declaring success. Verification failures throw with status 422.
- **No secrets in responses**: The API never returns the DB key. Settings responses include only `keySource: 'bundled-resource' | 'user-override'` and `hasCustomKey`.
- **Frontend error presentation**: `showNotice()` renders a dialog; `showToast()` renders a transient banner. Inline operation regions show pending/success/error states with verification receipts.

## Adding New Features (Cookbook)

Routes live under `routes/api/` — one file per domain (`settings.js`, `status.js`, `characters.js`, `hub.js`, `weapons.js`, `inventory.js`, `vendors.js`, `quests.js`, `backups.js`), mounted by `routes/api/index.js`. Add your route to the file matching its domain, or create a new domain file and mount it from `index.js`. `routes/lib/handler.js` (`handle`, `handleMutation`) and `routes/lib/context.js` (`resolveKey`, `runMutation`) factor out the boilerplate below.

### 1. Adding a New Read Route
```js
// routes/api/my-domain.js
const { resolveKey } = require('../lib/context');
const { handle } = require('../lib/handler');

router.get('/my-feature', handle(async (req, res) => {
  const data = await myService.readSomething(resolveKey(req));
  res.json(data);
}));
```
`handle(fn)` wraps `fn` in the standard `try { ... } catch (err) { res.status(err.status || 500).json({ error, operationId, backupId, rollbackStatus }) }` pattern (`{ onlyError: true }` for the few routes whose error envelope is just `{ error: err.message }`).

### 2. Adding a New Write Route
```js
// routes/api/my-domain.js
const { handleMutation } = require('../lib/handler');

router.post('/my-feature', handleMutation('my-feature-label', req =>
  myService.writeSomething(resolveKey(req), req.body.param)
));
```
`handleMutation(label, fn)` runs `runMutation(req, label, () => fn(req))` and sends the receipt as JSON, wrapped in the same error handling as `handle()`.

### 3. Adding a Service Function
Follow the existing mutation pattern in `services/save/*.js`:
1. Validate inputs with `toInteger`, `sqlStr`, etc.
2. Wrap the mutation in `withWriteReceipt(dbPath, key, run, { withFk })` (`services/save/receipt.js`) — it captures `beforeIntegrity`, `beforeFk`, `beforeHashes` before calling `run()`.
3. Inside `run()`: run `BEGIN IMMEDIATE` + SQL + `SELECT changes()` + `COMMIT` via `runShell`.
4. Inside `run()`: verify with `requireChangedRows` and a follow-up `SELECT`, returning any extra receipt fields to merge over the envelope.
5. `withWriteReceipt()` captures `afterIntegrity`, `afterFk`, `afterHashes` after `run()` resolves.
6. Return the standardized receipt object.

For GVAS/inventory writes, follow `gvasService.js`:
1. Read blob, run `requireByteIdenticalRoundTrip`.
2. Mutate the parsed JSON in-place.
3. Re-serialize with `jsonToBlob`.
4. Write back, then verify installed blob hash, JSON structure, entry counts, and quantities.

### 4. Adding Frontend UI
- Add a `<div class="page" id="page-my-feature">` section in `public/index.html` using the existing card/grid classes.
- Add a render function in the appropriate `public/modules/features/*.mjs` or `public/modules/system/*.mjs` using `esc()` for all dynamic interpolation.
- Use the existing `FWAPI.*` helpers (adds CSRF token for mutations, manages `mutationRequestActive`).
- Bind events via the centralized `document.addEventListener('click', ...)` dispatcher or `bind()` helper in `runtime.mjs`.
- Add a `data-page="my-feature"` nav button in the appropriate nav group.

### 5. Adding Data Files
- Canonical item data lives in `data/items.canonical.json` and `public/catalog.json`.
- Recipe data lives in `data/recipes.canonical.json` and `public/modules/recipe-data.mjs`.
- Weapon build data lives in `data/weapon-builds.canonical.json`.
- Rig data lives in `data/rigs.json`.
- SkillV2 tree data lives in `data/skills-v2.canonical.json` (see the data-files table below).
- Generation scripts in `scripts/` fetch wiki snapshots and produce the canonical files.

### 6. Item Data Sources

`npm run items:generate` merges three input snapshots in `data/`; the wiki is no longer the
authority for item identity:

| Snapshot | Produced by | Authority for |
|---|---|---|
| `game-items.snapshot.json` | **No npm script — extracted out-of-repo, see below** | Item IDs, `dataTablePath`, `inventoryMap`, in-game names/descriptions |
| `wiki-items.snapshot.json` | `npm run items:fetch-wiki` | Portrait filenames, prose the game omits |
| `reference-items.snapshot.json` | `npm run items:extract-reference` | Cross-check against a real 100% save |

`game-items.snapshot.json` is extracted from the game's own shipped DataTables
(`ItemDetailsData`, `WeaponsDetailsData`, `DanglyDetailsData`,
`DanglyDetailsData_DroppedWeapons`, `QuestItemDetailsData`) with **CUE4Parse plus a
build-matched `Mappings.usmap`** from the modding kit — a .NET toolchain that is
deliberately *not* a repo dependency, since `express`-only is a project constraint and this
is an offline generation step, not a runtime one. The committed snapshot records its
`gameBuild`; refresh it only when a game patch changes the tables, then re-run
`items:generate` and `recipes:generate`. Rows carrying a non-empty `problems` array are
internal/unfinished and are not admitted to the catalog.

Two Dangly tables share the single `Danglies_0` GVAS map (broken weapons vs. rig equipment
and turret parts), so `inventoryMap` alone cannot build a resolvable RowHandle — only
`dataTablePath` can. That is why it is carried per item all the way through to
`public/catalog.json` and read back by `dataTableFor()` in
`services/gvas/inventory-write.js`; `test/inventoryEntry.test.js` guards the handle that
actually gets written.

### Hub and Manufacturing Data Files

| File | Produced by | Authority for |
|---|---|---|
| `data/game-hub-upgrades.snapshot.json` | `python -I .temp/iostore/scripts/snapshot_hubcraft.py --game-build 27071276` from the repository root | Hub costs, build times, required upgrades, quest tags and Terminal/Welfare categories |
| `data/game-recipes.snapshot.json` | Same extraction from the raw CUE4Parse dumps in `.temp/iostore/out-hubcraft/` | All 107 manufacturing rows, including 41 repairs, with item quantities, station memberships and base/Booster times |
| `data/wiki-recipes.snapshot.json` | `npm run recipes:fetch-wiki` from `webapp/` | Planner names, stable recipe IDs, attribution and hub tag mappings |
| `data/recipes.canonical.json`, `data/hub-upgrades.json`, `data/repair-recipes.canonical.json`, `public/modules/recipe-data.mjs`, `data/recipe-audit.json` | `npm run recipes:generate` from `webapp/` | Browser and server data, transitive prerequisite chains, time changes and excluded rows |

Refresh the game snapshots with the build-matched raw dumps and pass the new Steam build ID.
The extraction and comparison scripts are local tooling under `.temp/iostore/scripts/*.py`.
The generator keeps established wiki recipe IDs and labels while applying the game quantities
and converting catalog identities to the exact save spelling. IED Equipment resolves to
`RIG_EQUIPMENT_IED` on `DamagedWeapons` via `DanglyDetailsData`. The catalog has a separate
`IEDxplosive` row on `Items`. Military Cables is admitted with writable catalog entries for
both inputs and the output. Smoke Grenade is audited because its output has no catalog row.
Innards grants validate the full required-upgrade chain. Quest tags are shown on cards for
reference and apply to in-game progression.

### 6b. Weapon Level and Prestige Data Files

| File | Produced by | Authority for |
|---|---|---|
| `data/weapon-levels.canonical.json` | **No npm script - extracted out-of-repo** with retoc/CUE4Parse from `DT_<wpn>_WeaponPartUnlocks` (51 tables, identical curve); regenerate via `.temp/iostore/scripts/parse_weapon_levels.py` | The 50-level weapon curve (`cumulativeXp`, `handlingMultiplier` - meaning inferred), the 4 flat-handling weapons, game build |
| `data/prestige-levels.canonical.json` | Extracted out-of-repo from `DT_PrestigeLevels` (build 27071276) | Prestige XP caps; `test/gameDataTables.test.js` asserts `PRESTIGE_XP_CAP` equals it |

`services/weaponLevels.js` validates the weapon file at boot (50 strictly increasing levels, L1 = 0, L50 = 100,000) and exposes it via `GET /api/weapon-levels`; `public/modules/weapon-levels.mjs` mirrors `levelForXp()` for the browser. Part unlock thresholds in `weapon-builds.canonical.json` were compared with the game tables for build 27071276: 269/269 identical.

### 7. SkillV2 Data File

| File | Produced by | Authority for |
|---|---|---|
| `data/skills-v2.canonical.json` | **No npm script — extracted out-of-repo** with the CUE4Parse toolchain from `Content/FW/Player/Skills/_V2/` (`DT_SkillV2Tags`, `DT_SkillV2Costs`, `SD_SkillV2_*` assets, `ST_FW_UI_V2Skills`); regeneration scripts are kept out-of-repo under `.temp/iostore/skills-v2/` | Per-Scav tiers, skills, passives, costs, names/descriptions, Gunhead heads, and the game build it was read from |

`services/save/skills.js` validates the file at load time (6 characters, 4 tiers, 10 passives, non-negative integer costs, unique well-formed tags) so a bad copy fails at boot. `activeTag`/`ownedTag` fields are runtime grant tags and are never written to the save. Refresh it only after a game update that changes the skill tables.

## Technical Debt & Architectural Observations

### Security
- **No authentication**: The app relies entirely on loopback binding and CSRF tokens. If exposed beyond `127.0.0.1`, there is no user authentication layer. This is acceptable for the stated threat model but should be documented as a constraint.
- **Shell injection defense**: SQL is built via string interpolation, but all user values pass through `sqlStr()` (escapes `'`, rejects NUL/newline) or `toInteger()`/`toNumber()`. The pattern is consistent but fragile—any new SQL construction that bypasses these helpers would be a vulnerability.
- **Key material at rest**: The bundled key ships as an AES-256-GCM-encrypted resource (`resources/dbkey.resource.json`) rather than plaintext, and a user-supplied override is encrypted with a per-install secret (`config/.instance-secret`, mode `0o600`) before being written into `config/settings.json` (also `0o600`). This is obfuscation against a naive extract-and-grep of the shipped package, not a boundary against someone reading the app's own source — the dev-only plaintext source `fwinter-db-key.txt` still has no enforced permissions beyond being gitignored.
- **CSRF token is static per process**: The token is generated once at boot (`crypto.randomBytes(32)`) and never rotated. For the loopback-only threat model this is acceptable, but a long-running process would benefit from rotation.

### Code Quality
- **Circular dependency**: `gvasService.js` and `saveService.js` require each other. This is managed with lazy `require()` inside functions, but it is a maintenance hazard. The split into `services/gvas/*.js` and `services/save/*.js` preserves the same pattern — `services/gvas/inventory-write.js` and `services/gvas/rigs.js` still lazily `require('../saveService')`.
- **Inline SQL**: All database access is raw SQL via the SQLite3MC shell. There is no query builder or ORM, which keeps the surface small but increases the risk of injection if validators are bypassed.
- **Hardcoded paths**: Several paths are hardcoded to Windows-style locations (e.g., `C:\tmp\fw-tools\sqlite3mc\bin\sqlite3mc_shell_x64.exe`). The app derives defaults from `LOCALAPPDATA`, but Linux/macOS would require manual overrides.
- **No input length limits on strings**: `sqlStr()` rejects NUL and newlines but does not enforce a maximum length. Extremely long strings could cause shell buffer issues.
- **Missing `.env` support**: Environment variables are read directly from `process.env`. There is no `.env` loading library (e.g., `dotenv`).

### Testing
- **Good coverage of pure logic**: `backupService`, `configService`, `mutationService`, `weaponBuildService`, `presetService`, and many more domain modules have unit tests using `node:test` and `node:assert/strict` (`webapp/test/*.test.js`).
- **HTTP-boundary and E2E coverage exist**: `test/api.boundary.test.js` boots the real Express server and asserts CSRF/origin/host/404/game-running gates; `test/e2e/services.e2e.test.js` drives the real `sqlite3mc`/`uesave` binaries against an isolated copy of a save.
- **Frontend has Playwright coverage**: `test/browser/*.spec.js` (accessibility, contrast, feedback UX, shell UX, per-page smoke) exercises the SPA against intercepted static fixtures — never the live save. `test/ui-utils.test.js` additionally covers pure frontend utility functions at the unit level.
- **Coverage gate**: `npm run test:coverage` (`scripts/coverage-gate.js`) enforces a regression floor (default 20% lines on `services/`, `utils/`, `routes/`, overridable via `COVERAGE_MIN`) rather than a fixed target — see `webapp/test/TESTING-AUDIT.md` for the hardening history and current known gaps.

### Performance
- **Shell spawning per query**: `runShell` spawns a new `sqlite3mc_shell_x64.exe` process for every batch of SQL. For high-frequency reads, this is acceptable, but batch operations (e.g., `batchSetWeaponXp`) pack many commands into a single shell session to amortize the cost.
- **Temp directory cleanup**: `gvasService` creates temp dirs under `os.tmpdir()` for every `to-json`/`from-json` round-trip. Cleanup is in `finally` blocks, but failures during cleanup are silently swallowed (`catch {}`), which could leak temp files.
- **No caching**: The compatibility check, schema lookup, and reference save reads are not cached. This is intentional for correctness but adds latency.
- **Items page after mutation**: the Items page updates the affected row and card in place from the verified write (no list re-fetch); the data is re-read when the page is next opened.

### Known Experimental Features
- `setQuestReady` — the game may re-validate quest counters on load and revert the status. Verify in-game before relying on it.
