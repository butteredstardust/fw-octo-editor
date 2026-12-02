# Changelog

All notable changes to the FW OCTO Editor webapp are documented in
this file. The project follows a simple `MAJOR.MINOR.PATCH` scheme; it has not
yet reached `1.0.0` (see release blockers in `TODO.md`).

## [Unreleased]

Supports the Nov 2026 game update (Steam build 27071276): the new per-Scav
SkillV2 skill trees and the post-update prestige rows. Also adds Chart.js
visualizations to the Stats page and an internal modularization pass.

### Added
- Innards and Repair Bench polish. Innards: Terminals / Welfare are flat section headings with `N / M built` counts (the section collapse button is the only disclosure, 44px target), groups are titled rows with `N / M built`, and each card has a water / credits / build-time meta row plus two explicit paths: "Grant (free)" (writes the upgrade row, nothing spent) and "Add materials to build in-game" (`add-upgrade-materials`), with helper text. Repair Bench: one bench state model (`Empty` / `Repairing` / `Finished`) shared by the summary, job panel and recipe banner; `GET /api/repair` now returns `state` and `repair.state`/`weapon`/`weaponKnown` (the save's `TimedEvents` row stores no weapon, so `weapon` is always null and the UI says "Not recorded in the save"); "Finish now (skip timer)" is shown only while repairing, and `POST /api/repair/collect` now answers 409 unless a repair is still running; recipe cards show material readiness independent of the bench (single bench banner, ready-first sort, All / Materials ready / Missing filter, muted zero-count IFF chips). Pure logic lives in `public/modules/features/repair-model.mjs`.
- SkillV2 skill tree support for the Nov 2026 game update (Steam build
  27071276). New `GET`/`POST /api/characters/:id/skill-tree` endpoints
  (`webapp/services/save/skills.js`) read and edit each Scav's new 4-tier +
  10-passive tree (and Gunhead heads) from the new
  `webapp/data/skills-v2.canonical.json`. Points are derived from the game's
  `SkillV2.*` UserSettings and Counter.XP; edits enforce tier gating, passive
  order, one enabled skill per tier, and the point budget, and refunds delete
  the row. The canonical file is validated at load and was extracted
  out-of-repo (CUE4Parse); `express` remains the only runtime dependency.
- `POST /api/characters/:id/skill-points` and a "Grant points" editor on the skill tree: adds N x 10,000 XP to the Scav's `DataWindow.Persistent` and `DataWindow.TugOfWar` XP (kept mirrored, one `BEGIN IMMEDIATE` transaction, exact-delta verification, a missing TugOfWar row is reported as a warning). Verified in-game (2026-12-02 probe: +100,000 Persistent XP raised points 43 -> 53). The existing Set XP control only sets prestige-cap progress (`DataWindow.Limit`) and is now labelled as such.
- Gunhead heads can now be equipped from the skill tree. Verified in-game (2026-12-02): the equipped head is the head row with State 1 (exactly one at a time, SMG05 by default); `Characters.ActiveSkill` is no longer used for heads.
- Stats page (`webapp/public/modules/features/stats.mjs`) now renders
  Chart.js visualizations — a faction combat-profile radar, a modded/unmodded
  weapons split, a territory-control stacked bar, and small-multiples panels
  for Combat by Character and Map activity — each paired with an accessible
  data table (`webapp/public/modules/charts.mjs`'s `chartFigure()`). Map
  activity restores per-map extraction rate / death rate as visible text and
  table columns. `chart.js` is added as a devDependency; its ESM build is
  vendored into `webapp/public/vendor/` via the new `npm run vendor:chart`
  script and the vendored output is committed, so the shipped app still has
  a single runtime dependency (`express`) and no bundler.

- Weapon levels 1-50 (Nov 2026 update). New `webapp/data/weapon-levels.canonical.json`
  (extracted from the game's `DT_<wpn>_WeaponPartUnlocks` tables, build 27071276),
  validated at boot by `webapp/services/weaponLevels.js` (`levelForXp()`), and a
  read-only `GET /api/weapon-levels`. The Weapon XP page now shows each weapon's
  "Lvl N / 50", XP to the next level and the handling multiplier (value
  extracted, meaning inferred; "No handling bonus" for GRL00/GRL01/GRL02/PST07),
  plus a per-weapon "Set level" control. The primary target is Level 50 (100,000
  XP) and the batch button raises weapons to Level 50 without lowering any above
  100,000. The per-weapon 100%-reference-save XP is no longer shown.
- `webapp/data/prestige-levels.canonical.json` (extracted `DT_PrestigeLevels`) and
  `webapp/test/gameDataTables.test.js` asserting `PRESTIGE_XP_CAP` against it.

### Changed (Crafting page)
- Crafting cards read plainly: a meta row shows units you own, output per
  craft, craft time and station; "Qty" is relabelled "Crafts" (or "Units
  wanted" with a "N wanted = K crafts" note when a craft makes several);
  component rows read "needs 2 · have 25 ✓" / "· missing 1". "Add Missing" and
  "Add all" are now "Add missing parts" (shortfall only) and "Add full set"
  (everything for the crafts), with titles and a confirmation that states exact
  item counts. The info button sits inline with the title, long component lists
  collapse behind "Show all N components" (shortfalls first), and a Sort
  control (Name A-Z / Ready first) joins the State filter.

### Fixed
- Weapon Builds compares scores within a weapon category and uses the save's
  AK-family XP for AK attachment requirements. The bulk add button stays
  disabled once all recommended parts are present.
- Weapon XP keeps the category filter after an edit and preserves XP above
  100,000 when using either Level 50 shortcut.
- Settings accepts a full save folder path copied from File Explorer. Both
  default settings apply when you select "Save settings".
- The phone-width header uses two rows and long save paths wrap in Settings.
- Vendors labels the saved sales and restock history and marks elapsed timers.
- Characters: the XP inputs were pre-filled with lifetime XP (`DataWindow.Persistent`) but Set wrote prestige progress (`DataWindow.Limit`), so clicking Set unchanged silently rewrote progress (and could exceed the level cap). `GET /api/characters` and `/details` now return `lifetimeXp`, `prestigeXp` and `prestigeCap` (`xp` stays as a deprecated alias of `lifetimeXp`); inputs pre-fill with prestige progress, and `PUT /characters/:id/xp` returns 422 above the current level's cap (client validates too).
- Base character stats were shuffled for three Scavs. Health is now the extracted
  game value (Gunhead 2250, Bag Man 1500, Old Man 1000, Mask Man 1150, Shaman 900,
  Scav Girl 800); walk speed is the wiki-measured value for the correct character;
  sprint shows the game's max sprint cap, labelled "Max sprint". Character blurbs
  were corrected and Gunhead's no-downed-state is noted.
- Prestige XP caps at levels 20, 22 and 24 were wrong (now 151,100 / 204,000 /
  275,300, matching the game's `DT_PrestigeLevels`).
- After updating the app, Chrome could keep running the old cached ES modules/CSS
  against the new API until a hard reload. Static files under `public/` are now
  served with `Cache-Control: no-cache` (ETag kept, so revalidation is a cheap
  304) via `webapp/utils/staticAssets.js`; the SPA fallback does the same.
  Covered by `webapp/test/staticAssets.test.js`.

### Changed
- Inventory and Add items are now one **Items** page (`#items`, nav entry "Items").
  `#inventory` and `#add-items` still work as aliases (direct load, Back/Forward)
  and open `#items` with Ownership preset to Owned / Not owned. One filter bar
  (search, Ownership, category, sub-type, source, quantity, Needs review),
  default view Owned, and a summary strip (owned types, owned units, catalog
  coverage, items needing review). Owned cards show the quantity with a
  "Quantity" editor and Set; stackable items (ammo, consumables, materials,
  loot, drones, codex) get +10 / +100; unique types (weapons, attachments,
  parts, equipment, large and quest items) do not. The 9999 "Max" shortcut is
  removed, and setting 0 is an explicit Remove with a confirmation (the row stays
  in the save with 0). Unowned items get Quantity + Add. Categories render cards
  lazily (collapsed sections render nothing, expanded ones show 60 at a time).
  Frontend only: `POST /api/inventory/update` and `/add` are unchanged. Removed
  `inventory/list.mjs`, `inventory/add-items.mjs` and their CSS; added
  `inventory/items.mjs` and `inventory/item-policy.mjs`.
- Characters page polish: cards and the detail page show "Prestige progress X / cap" and "Lifetime XP" as separate lines (the "over cap" warning is gone; "Prestige ready" / "Max prestige" badges instead), the same readout is used on the Overview active-loadout card, and each Scav shows "Skill points: N available · M earned" with a "Skill available" badge (`points` in `GET /api/characters`, one batched query pair). The detail points panel explains the earned total (legacy XP, new XP, migration minimum).
- One prestige control: "Set prestige" now calls `POST /api/characters/prestige` (level + prestige health rows, learned skills kept). The level-only `PUT /api/characters/:id/level` stays in the API but is legacy and unused by the UI. The prestige bonus grid is read-only (derived from the level) with a "Repair (re-apply prestige N)" button on a mismatch; `POST /characters/:id/skills` remains server-side only.
- Apply prestige follows the game's post-update row set. `setPrestige`
  (`webapp/services/save/characters.js`, rule in
  `webapp/services/save/prestige-rule.js`) now writes
  `PlayerSkill.Prestige.Health.02`..`Health.<Level>` (State 1), deletes Health
  rows above the level, and deletes any `SpeedBuff` rows (the game's own
  migration removed them) in one transaction, then verifies the exact row set.
  Replaces the obsolete 28-row `prestige-skills.canonical.json`; the
  `extract-prestige-reference.js` script and `prestige:extract-reference` npm
  script are removed. The UI drops the speed bonus and the "max at 24" badges,
  and shows prestige health as an approximation using values extracted from the
  game files (build 27071276): +40 max health per level 2..50, +80 at level 25;
  level 1 grants nothing and no level grants speed. The extra per-level
  `HealthModifier` is not modelled.
- Verified Steam build pin bumped to `27071276` (`compatibilityService.js`).
  The verified semantic version in `gameVersionService.js` is unchanged
  because the new build's version string has not been confirmed.
- Split `webapp/services/saveService.js` and `webapp/services/gvasService.js`
  into domain modules under `webapp/services/save/` and `webapp/services/gvas/`
  respectively, with the original files kept as thin re-exporting facades so
  existing `require()` call sites are unaffected. Factored the repeated
  before/after integrity+FK+hash snapshot in every write function into a
  shared `withWriteReceipt()` helper (`webapp/services/save/receipt.js`).
- Split `webapp/routes/api.js` into per-domain routers under
  `webapp/routes/api/` (settings, status, characters, hub, weapons,
  inventory, vendors, quests, backups), plus shared `webapp/routes/lib/`
  helpers (`handle`/`handleMutation`, `resolveKey`/`runMutation`) factoring
  out the repeated try/catch and mutation-response boilerplate.
- Split the frontend `webapp/public/modules/core.mjs`,
  `webapp/public/modules/system.mjs`, and
  `webapp/public/modules/features/inventory.mjs` into smaller sibling
  modules/directories, kept behind the same import surface.
- HTTP routes, method/path pairs, and all public export surfaces are
  unchanged; this is a file-layout refactor only.

- Applied build 27071276 Hub and Manufacturing DataTables. Innards uses the verified costs, materials, prerequisite chains, quest notes and Terminal/Welfare categories. Crafting adds Military Cables, resolves the IED output to IED Equipment, and corrects Item Extraction Beacon and Special Units DetPack. Crafting and Repair Bench show game base and Booster durations, and M16 repair needs one destroyed M16. The recipe audit records excluded placeholders, unreleased crew-weapon recipes and Smoke Grenade's missing catalog output.
- Fit Crafting search, state, sort and Clear filters on one toolbar row at 1440px.

## [0.10.0] — 2026-07-21

Nexus-readiness pass: closes the shared-key distribution blocker, sweeps UI
consistency/accessibility issues, and fixes several real correctness bugs
found along the way. **Still not yet ready for public (Nexus) distribution**
— the offline installer, license/EULA review, and closed-game acceptance
pass are unfinished (see `TODO.md`).

### Added
- Database key is no longer shipped as plaintext: the bundled key is stored
  as an AES-256-GCM encrypted resource (`webapp/resources/dbkey.resource.json`,
  built from the private `fwinter-db-key.txt` via `npm run key:build-resource`)
  with a salted/iterated PBKDF2-HMAC-SHA512 verifier. Users can also enter
  their own key via Settings (`POST /api/settings`), verified against the
  live save before being accepted and stored encrypted at rest with a
  per-install secret — never as plaintext.
- Codex resource cards on the Overview page (the 6 variants confirmed
  present in the 100% reference save).
- Card iconography on Vendors, Weapon XP, and Crafting (previously the only
  pages without it), reusing the existing dependency-free `APP_ICON_PATHS`
  icon set rather than introducing a new system.
- Recipe/upgrade component overrides double-checked against live wiki data;
  `IED` (a crafted product with no prior override) now resolves to its real
  wiki internal tag instead of a dead-end "unresolved" state.

### Changed
- Crafting page redesigned from a single dropdown-driven detail view to a
  searchable/filterable per-recipe card grid (all 60 Workshop/Munitions
  recipes visible at once, each with its own Ready/Missing badge, component
  breakdown, and craft-qty + Add controls).
- Repair Bench layout: Faction IFF Chips moved out of a cramped sidebar list
  into its own full-width card grid, eliminating a large wasted-space gap
  under the Active Repair Job panel.
- Search/filter bars on Weapon XP, Saved Presets, and Best-in-Slot Weapon
  Builds now match the shared `.filter-bar` style used elsewhere.
- Trimmed redundant page headings that only restated the sidebar nav label.
- App title font (Black Ops One) is now vendored locally instead of loaded
  from `fonts.googleapis.com`, which CSP silently blocked and which
  conflicted with the "no outbound requests" release requirement.

### Fixed
- Regenerated stale recipe/hub-upgrade data (`recipes.canonical.json` and
  friends were ~18 hours stale relative to `items.canonical.json`), fixing
  Construction Drone and 10 other components that showed as "holding
  unknown · not safely writable" despite being manageable elsewhere in the
  app.
- Overview Resource cards (Codex/Drones): the "Set" button was shown even
  for unowned items, but the underlying write always fails for anything not
  yet in inventory — Set is now hidden until an item is owned, leaving only
  the (correct) Add action.
- `vendors-repair.mjs` carried a dead duplicate of Inventory's quantity-update
  logic that silently shadowed the real implementation via module load
  order, leaving Manage Inventory's displayed totals stale after edits.
- WCAG AA contrast failure on primary amber CTAs (white-on-amber measured
  ~3.45:1); switched to a dark `--on-amber` token (~6.1:1 resting).
- Sticky filter bars were silently broken on Manage Inventory, Add Items,
  and Rigs by a `.card { overflow:hidden }` rule added for an unrelated
  decorative element.
- Various smaller UI/escaping/dead-CSS cleanups (see `TODO.md` for detail).

## [0.9.0] — 2026-07-19

Stabilization build. **Not yet ready for public (Nexus) distribution.**

### Added
- Centralized, serialized copy-on-write mutations through `mutationService`
  with automatic primary rollback and live-hash race detection.
- Strict write safety: integrity check, foreign-key check, and SHA-256
  before/after hashing on every write, with standardized operation receipts
  (`operationId`, `backupId`, before/after hashes, integrity/FK, target
  verification, warnings, `rollbackStatus`).
- Game-closed enforcement before mutation and immediately before install.
- Mandatory `uesave` round-trip verification (byte-identical SHA-256) before
  every inventory write, with heuristic `binaryParser` read-only fallback.
- Versioned JSON backup manifests with app version, session ID, label,
  timestamp, and SHA-256 hashes; validated create/restore/delete with
  confirmation and sort by manifest time.
- `/api/health` and expanded `/api/status` with compatibility and write-readiness.
- Compatibility checks: schema, required-row, save-variant, SQLite3MC, and
  uesave availability.
- Security hardening: loopback-only bind, strict Host validation, same-origin
  mutation checks, per-launch CSRF token, conservative response headers.
- Portable Node key loader (no PowerShell); removed persisted plaintext key
  overrides; legacy settings sanitized.
- Dedicated Rigs page with server-side 11-rig catalog, HQ container IDs
  verified against the 100% reference save.
- Read-only Diagnostics page surfacing save/tool/schema readiness and the
  inventory byte-round-trip result.
- Responsive SPA split into native browser ES modules; removed inline event
  handlers; shared inline feedback/error pattern with expandable receipts.
- Semantic navigation, focus management, keyboard support, and
  `prefers-reduced-motion` support.
- CC BY-SA dataset attribution, MIT application license, and third-party
  notices (`ACKNOWLEDGEMENTS.md`, `webapp/LICENSE`, `TROUBLESHOOTING.md`).

### Changed
- Weapon and character XP window/counter targeting corrected.
- Weapon XP batches made atomic.
- Unknown hub-upgrade rows preserved during writes.
- Prestige handling imports the 28 exact reference grant rows using binary
  skill states.
- Overview loadout semantics corrected (`ThrowWeapon_0/GRL00` no longer shown
  as equipped throwable).
- Wiki-sourced recipes (Workshop, Munitions, Innards) versioned via snapshots,
  canonical generation, reviewed overrides, and audit data.

### Fixed
- Launcher working directory.
- Developer-specific save/key defaults removed; paths derived from environment
  with `FW_DB_KEY_FILE` support.
- Various UI/UX audit issues: broken Overview resource requests, integer
  validation, visible mutation progress, connection handling, mobile drawer
  focus isolation, page/render state preservation, skeleton/empty states,
  action contrast, touch targets, last-verified-edit status.

### Known limitations (experimental)
- Rig ownership / high-quality container sets.
- Structured `TempInventory` edits (confirm parts in-game).
- `setQuestReady` (game may re-validate quest counters on load).

## [0.2.0] — prior
- Themed UI iteration ("foreverwinter" theme) and item-data canonicalization
  work captured in backups (`v0.2-theme-foreverwinter-*`).

## [Unreleased]
See `TODO.md` "Remaining release blockers" for what must land before `1.0.0`:
- GVAS golden fixtures and full API/browser test coverage.
- Offline portable installer (Inno Setup) with bundled Node and pinned native
  tools, health polling, duplicate-instance protection, backup-preserving
  uninstall.
- README, privacy statement, support template, Nexus description, release guide.
- EULA/Nexus policy review of shared-key and native-binary redistribution.
- Final closed-game live-save acceptance and end-to-end rollback demo.

[0.10.0]: #0100--2026-07-21
[0.9.0]: #090--2026-07-19
