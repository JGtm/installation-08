// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * markStyles — one shape and color per timeline mark kind, in one table used by both the scrub
 * bar's marks, the lane's key column and the marks filter's rows, so the rows double as the
 * legend. The shapes are CSS: an inline element (the lane's `i`, sized from its row; the key
 * column's and the menu row's `i`) carries `bc-mark-glyph` plus one `bc-mark-glyph-<kind>` class
 * (broadcast.css, the rules grouped by shape). A kill is a green reticle (a ring with four
 * ticks; Jordan, 2026-12-09: no weapon pictures on the lane), a death a red X, a grenade throw a
 * grenade. Kinds the ledger
 * can carry beyond the table (and a match event with no ledger kind) draw the neutral bar.
 *
 * Pure: no React, no DOM.
 */

/** The ledger kinds with a mark of their own, in the menu's order. */
export const MARK_KINDS = [
  'kill', 'death', 'medal',
  'detonation', 'grenade', 'pickup', 'equipmentOn', 'equipmentOff',
  'abilityUse', 'grapple', 'knockback', 'translocation',
  'vehicleSpawn', 'vehicleEnter', 'vehicleExit', 'vehicleDestroyed',
  'objective', 'score', 'ballPickup', 'ballDrop', 'flagTaken', 'flagDropped', 'flagHome',
  'bombPickup', 'bombDrop', 'bombPlant',
  'zoneActivated', 'zoneCaptured', 'zoneLost',
  'ping',
] as const

/** markGlyphClass: the CSS class of a kind's glyph; the neutral bar for a kind outside the table. */
export function markGlyphClass(kind: string): string {
  return `bc-mark-glyph-${(MARK_KINDS as readonly string[]).includes(kind) ? kind : 'neutral'}`
}
