// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * reticleOutline.ts — the game's two reticle outline settings.
 *
 * The reticle template's outline shader (explicit_shader `4efa13cc:412922f2a9101f9b`, the dark
 * stroke under the reticle and its hit marks) binds its `prop_stroke_width` to
 * `reticleoutlinethickness` and its `prop_stroke_alpha` to `reticleoutlineopacity` (CONFIRMED in the
 * CUI, Library hud-reticle.md). Its own values are 1 and 1.
 *
 * - `reticle_outline_thickness`: id 0x35, registrar `0x1410ca480`, max 200, default 100 (CONFIRMED,
 *   Library shield-break.md "Registrations"); min 0, step 5 (INFERRED from the registration's r8/r9).
 * - `reticle_outline_opacity` "Reticle Outline Opacity": id 0x34, registrar `0x1410ca584`, max 100
 *   (record +0x1c, `0x144c4b05c`), default 60 (+0x20, `0x144c4b060`) (CONFIRMED, `libtool exe func
 *   0x1410ca584`; Library player-settings.md), so the game's own default outline is at 0.6 alpha.
 *
 * Both are in hundredths (INFERRED): the data-context value is the setting / 100. The game's settings
 * file names them `reticle_outline_thickness` and `reticle_outline_opacity` (SpecControlSettings.json).
 */

export const RETICLE_OUTLINE_THICKNESS_MIN = 0
export const RETICLE_OUTLINE_THICKNESS_MAX = 200
export const RETICLE_OUTLINE_THICKNESS_DEFAULT = 100
export const RETICLE_OUTLINE_OPACITY_MIN = 0
export const RETICLE_OUTLINE_OPACITY_MAX = 100
export const RETICLE_OUTLINE_OPACITY_DEFAULT = 60
export const RETICLE_OUTLINE_STEP = 5
/** The viewer's persisted settings (`useReplay3dReticleOutline`), the game's values (0 to 200, 0 to 100). */
export const RETICLE_OUTLINE_THICKNESS_KEY = 'replay-3d-reticle-outline-thickness'
export const RETICLE_OUTLINE_OPACITY_KEY = 'replay-3d-reticle-outline-opacity'

export function isReticleOutlineThickness(value: number): boolean {
  return Number.isFinite(value) && value >= RETICLE_OUTLINE_THICKNESS_MIN && value <= RETICLE_OUTLINE_THICKNESS_MAX
}

export function isReticleOutlineOpacity(value: number): boolean {
  return Number.isFinite(value) && value >= RETICLE_OUTLINE_OPACITY_MIN && value <= RETICLE_OUTLINE_OPACITY_MAX
}

/** The two settings as the reticle screen reads them (`ReticleMoment.outline`): the setting / 100. */
export function reticleOutlineValues(thickness: number, opacity: number): { thickness: number; opacity: number } {
  return {
    thickness: isReticleOutlineThickness(thickness) ? thickness / 100 : RETICLE_OUTLINE_THICKNESS_DEFAULT / 100,
    opacity: isReticleOutlineOpacity(opacity) ? opacity / 100 : RETICLE_OUTLINE_OPACITY_DEFAULT / 100,
  }
}
