// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The zone waypoint's 2D docking: where the game puts the waypoint of the zone the viewed player
 * stands in, and which `has_text` state its label shows (`objectiveNavpoints3d` places it).
 *
 * Game data (infinite-library `docs/research/pad-navpoint.md` R2.6, CONFIRMED there from the exe):
 * a navpoint with a passing docking filter leaves the world and joins its docking group's row. The
 * control area navpoint script (`parcel_control_area_navpoint.lua`, hsc* d62b01d9) makes
 * `navpointProximityDockingFilter` (`Navpoint_DockingFilter_CreatePlayerMaskFilter`) and sets the
 * player on it in its enter/exit handlers (`Navpoint_DockingFilter_SetPlayer`), so the zone's
 * waypoint docks for the players inside it (INFERRED from the call sites, branches not read).
 * The row (uihg 0000397e, manager 0x141b2a120): centered on `Docking Position (Default)`
 * (1920, 760) of the 3840x2160 HUD, 128 units apart, each marker easing 0.2 of the way to its slot
 * per update (a marker that just entered snaps), shown 0.25 s after it docks. Only elements whose
 * Draw Flags carry `docked` draw there: the icon group and the label group (offset (0, -75)), not
 * the distance (nvpt d8bbeda5 group aa8dde96 is onscreen|center|aimedat).
 * Which docking group the script names is not read: the default group's anchor is assumed (INFERRED).
 */

/** A zone's volume as the map's objective element gives it (Halo axes, world units). */
export interface ZoneVolume {
  family?: string
  x: number
  y: number
  z: number
  radius: number
  halfX: number
  halfY: number
  upZ: number
  downZ: number
  fwd: { x: number; y: number }
}

/**
 * insideZone: whether a Halo-axes point stands in the zone's volume (the same cylinder or turned
 * box its wall draws, `zoneWall3d.wallDimsOf`/`wallPose`), heights from z - downZ to z + upZ.
 */
export function insideZone(v: ZoneVolume, px: number, py: number, pz: number): boolean {
  if (pz < v.z - v.downZ || pz > v.z + v.upZ) return false
  const dx = px - v.x
  const dy = py - v.y
  if (v.family === 'cylinder') return dx * dx + dy * dy <= v.radius * v.radius
  const len = Math.hypot(v.fwd.x, v.fwd.y) || 1
  const fx = v.fwd.x / len
  const fy = v.fwd.y / len
  return Math.abs(dx * fx + dy * fy) <= v.halfX && Math.abs(-dx * fy + dy * fx) <= v.halfY
}

/** The HUD's authored size (UI units). */
export const HUD_W = 3840
export const HUD_H = 2160
/** uihg 0000397e `Docking Position (Default)` (+0x78). */
export const DOCK_ANCHOR_X = 1920
export const DOCK_ANCHOR_Y = 760
/** uihg 0000397e `Docked 2D Spacing` (+0x94). */
export const DOCK_SPACING = 128
/** uihg 0000397e `Docking Move Fraction` (+0x98), clamped 0.02..1 by the manager. */
export const DOCK_MOVE_FRACTION = 0.2
/** uihg 0000397e `defaultNavPoint2dDelayTime` (+0x9c), seconds. */
export const DOCK_DELAY_S = 0.25

/**
 * dockSlot: slot `i` of `n` docked markers in the default group, as fractions of the screen
 * (x right, y down): a row centered on the anchor, x = anchor - (n - 1) * spacing / 2 + i * spacing.
 */
export function dockSlot(i: number, n: number): [number, number] {
  const x = DOCK_ANCHOR_X - ((n - 1) * DOCK_SPACING) / 2 + i * DOCK_SPACING
  return [x / HUD_W, DOCK_ANCHOR_Y / HUD_H]
}

/** dockEase: one update's step toward the slot (the manager's 0x141472c40), snapping when close. */
export function dockEase(cur: number, target: number): number {
  const next = cur * (1 - DOCK_MOVE_FRACTION) + target * DOCK_MOVE_FRACTION
  return Math.abs(next - target) < 0.0001 ? target : next
}

/**
 * The `has_text` states the control area script sets (hsc* d62b01d9 constants: textStateNone,
 * textStateSecure, textStateContested, textStateCapturing, textStateDefend). Their English text is
 * NOT known: the label 1632ccac's text source is the template's placeholder `test` (ba6bd213), and
 * none of these StringIDs (defend 31c12167, contested 63e8e53f, capturing 084c2ee2, secure
 * 77b02e79) has text in any string table (`libtool text`).
 */
export type ZoneTextState = 'none' | 'secure' | 'contested' | 'capturing' | 'defend'

/**
 * The words each state shows, from Jordan's game footage (CONFIRMED words, refs-sh 99, 100, 103,
 * 104); the string table entry they come from is not found. `secure` showing CAPTURE is INFERRED:
 * the script's unfiltered text state is `textStateSecure` and the footage's CAPTURE label stands
 * where no other state fits (a zone the viewer's team does not own, the viewer outside it).
 */
export const ZONE_LABEL_TEXT: Record<Exclude<ZoneTextState, 'none'>, string> = {
  secure: 'CAPTURE',
  capturing: 'CAPTURING',
  defend: 'DEFEND',
  contested: 'CONTESTED',
}

/**
 * zoneTextStateFor: the label the viewed player sees on a zone, INFERRED from the script's text
 * states and handler names (ToggleContestedStringForPlayer, ToggleCapturingStringForPlayer) and
 * CONFIRMED against Jordan's footage: inside with an enemy also inside -> contested; inside his
 * team's zone -> defend; inside another -> capturing; outside a zone his team does not own ->
 * secure (CAPTURE); outside his team's zone -> none.
 */
export function zoneTextStateFor(inside: boolean, ownedByUs: boolean, enemyInside: boolean): ZoneTextState {
  if (!inside) return ownedByUs ? 'none' : 'secure'
  if (enemyInside) return 'contested'
  return ownedByUs ? 'defend' : 'capturing'
}
