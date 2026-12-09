// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * equipmentFx3d.ts — THE ONE GATE OF THE EQUIPMENT USE EFFECTS: the carried equipment's activate
 * effect played on its holder at each use (`Equipment3dLayer.paintEquipmentActivate`, Active Camo's
 * blue light in the left hand) and the held gadget's own effects (`WeaponIdleEffects3dLayer
 * .drawGadgets`, the camo and overshield module glows, the repulsor's and translocator's lights).
 *
 * On by default (Jordan, 2026-12-04: "i want the equipment effects on. period."). Off, neither path
 * reads its table, makes a pool or draws: a drawer switch, if the frame cost ever asks for one,
 * replaces this constant with the switch's value read before the load's `prepareEffects`.
 * docs/equipment-effects.md lists what each equipment plays and its cost.
 */

/** Are the equipment use effects drawn? */
export const EQUIPMENT_USE_EFFECTS = true

export function equipmentUseEffectsOn(): boolean {
  return EQUIPMENT_USE_EFFECTS
}
