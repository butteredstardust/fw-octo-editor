import { esc } from './dom.mjs';
import { PRESTIGE_XP_CAP } from './game-data.mjs';

// Character XP readouts shared by the Characters cards, the character detail
// page and the Overview active-loadout card.
//   lifetimeXp = DataWindow.Persistent (drives skill points)
//   prestigeXp = DataWindow.Limit (prestige progress, capped per level)
// Older/fixture payloads that only carry `xp` (a lifetime alias) fall back to it.

const MAX_LEVEL = 50;
const fmt = n => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('en-US');

// Cap for a level: level 0 uses level 1's cap, levels above 50 use level 50's
// (mirrors services/save/prestige-caps.js).
export function prestigeXpCap(level) {
  const lvl = Math.min(MAX_LEVEL, Math.max(1, Number.parseInt(level, 10) || 0));
  return PRESTIGE_XP_CAP[lvl];
}

export function characterXp(c) {
  const lifetimeXp = Number.isFinite(Number(c.lifetimeXp)) && c.lifetimeXp != null ? Number(c.lifetimeXp) : (Number(c.xp) || 0);
  const prestigeXp = c.prestigeXp != null && Number.isFinite(Number(c.prestigeXp)) ? Number(c.prestigeXp) : (Number(c.xp) || 0);
  return { lifetimeXp, prestigeXp };
}

export function prestigeBadgeHtml(level, prestigeXp) {
  const lvl = Number.parseInt(level, 10) || 0;
  if (lvl >= MAX_LEVEL) return '<span class="xp-badge max" title="Highest prestige level reached">Max prestige</span>';
  if (prestigeXp >= prestigeXpCap(lvl)) return '<span class="xp-badge ready" title="To Next Prestige is full; set the next prestige level to advance">Prestige ready</span>';
  return '';
}

export function xpReadoutHtml(c, level) {
  const { lifetimeXp, prestigeXp } = characterXp(c);
  const cap = prestigeXpCap(level);
  const shown = Math.min(prestigeXp, cap);
  const pct = cap ? Math.min(100, Math.round((shown / cap) * 100)) : 0;
  return `<div class="xp-readout" style="grid-column: 1 / -1">
    <div class="xp-line"><span class="k">Prestige progress</span> <span class="v">${fmt(prestigeXp)} <small>/ ${fmt(cap)}</small></span> ${prestigeBadgeHtml(level, prestigeXp)}</div>
    <div class="char-xp-bar" role="progressbar" aria-label="Prestige progress" aria-valuemin="0" aria-valuemax="${cap}" aria-valuenow="${shown}"><span class="char-xp-fill" style="width:${pct}%"></span></div>
    <div class="xp-line"><span class="k">Lifetime XP</span> <span class="v" title="Lifetime XP drives skill points; it is not capped by the prestige level">${fmt(lifetimeXp)}</span></div>
  </div>`;
}

// "Skill points: N available · M earned" plus the in-game style badge.
export function pointsLineHtml(points) {
  if (!points) return '';
  const badge = points.skillAvailable ? ' <span class="xp-badge skill" title="You can afford at least one unlocked skill or passive">Skill available</span>' : '';
  return `<div class="char-points-row" style="grid-column: 1 / -1"><span class="k">Skill points</span> <span class="v"><b>${esc(points.available)}</b> available &middot; ${esc(points.earned)} earned</span>${badge}</div>`;
}
