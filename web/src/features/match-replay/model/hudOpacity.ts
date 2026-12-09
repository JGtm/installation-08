// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hudOpacity.ts — the game's HUD Opacity setting.
 *
 * The setting: `hud_opacity` "HUD Opacity", id 0x59, registrar `0x1410cb7bc`, max 200 and default
 * 100 (CONFIRMED, Library shield-break.md "HUD settings"); read as hundredths, min 0, step 5
 * (INFERRED, the registration's r9 = 5), so the default is 1.0.
 *
 * Where it applies (CONFIRMED in the CUI): every in-game HUD screen binds the data context property
 * `hudopacity` to its root container's `prop_opacity`, the canvas template e84a6b22
 * (`hudvisibilitydc.hudopacity -> #deec81e9.prop_opacity`) and the screens with their own binding:
 * the medal feed c3e4d873, the kill feed 49050c80, the reticle template b12b25bd, the shield bar
 * 9299c419, the damage indicator 0583f411, the pickup prompt 29ba554a, the location name b1c58b9e,
 * the scoreboard fb8c6614 and the weapon corner 869eb7e0 (both through e84a6b22). The weapon sight
 * screens (`weaponsightdc`: c87397ae and the nine scope screens) bind no `hudopacity`, so the scope
 * overlays keep full opacity. `HudOpacity` is a float data-context property (exe string
 * `0x143c76430`, setter `0x142d52194` storing at +0xf4 through `0x141197060`). INFERRED: that it
 * carries the setting / 100 (the names match; the read of setting 0x59 is not traced).
 *
 * CORRECTION (2026-12-05, `exe func 0x140364140`): the reticle data context registers IsVisible,
 * ZoomLevel and HudOpacity in that order, each record name / getter (+0x30) / setter (+0x38);
 * HudOpacity's getter is 0x140b50f1c (reads +0xf8 via 0x141195be0) and its setter 0x142d5217c
 * (stores +0xf8 via 0x141195c50). The +0xf4 pair (0x142d52194) is ZoomLevel's.
 *
 * How it reaches a CUI element (CONFIRMED, exe): the bound value is the root's prop_opacity, the
 * widget tree multiplies the running opacity down unclamped (0x14152430a), and the two-tone fetch
 * 0x1415765d0 multiplies the color's alpha by the running opacity (ctx+0x420, 0x141576607) with no
 * clamp, while it clamps r, g, b to 0..1. Nothing clamps alpha before the pixel program, which
 * computes color x alpha and only then saturates (`quadAlpha`, CONFIRMED, Library hud-reticle.md:124);
 * glyph text alone clamps its alpha (0x141491cfc). So at the menu's maximum (stored 200, shown "1",
 * Jordan's: his SpecControlSettings.json reads `hud_opacity` 200) the shield bar's track (opacity
 * 0.75, bitmap alpha 0.761) covers saturate(0.761 x 0.75 x 2) = 1, and a layer of own opacity 2 (the
 * shield glow and recharge) draws at col.a 4, its color saturated per channel.
 *
 * The viewer splits that factor in two: the HUD group's CSS opacity takes the part up to 1
 * (`hudOpacityAlpha`), and the CUI screens drawn from data (shield bar, health strip, reticle) take
 * the part above 1 as their `hudopacity` context value (`hudOpacityContext`), unclamped. The product
 * is setting / 100 exactly as in the game at 100 and above; below 100 an element over 1 differs
 * (the game saturates color x own x factor, the viewer factor x saturate(color x own)).
 */

export const HUD_OPACITY_MIN = 0
export const HUD_OPACITY_MAX = 200
/** The game's registered default (stored 100, the menu's "0.5"). */
export const HUD_OPACITY_GAME_DEFAULT = 100
/** The viewer's default: the maximum, Jordan's own setting (the menu's "1"). */
export const HUD_OPACITY_DEFAULT = HUD_OPACITY_MAX
export const HUD_OPACITY_STEP = 5
/** The viewer's persisted HUD Opacity setting (`useReplay3dHudOpacity`). */
export const HUD_OPACITY_KEY = 'replay-3d-hud-opacity'

/** isHudOpacity: a valid HUD Opacity setting (0 to 200). */
export function isHudOpacity(value: number): boolean {
  return Number.isFinite(value) && value >= HUD_OPACITY_MIN && value <= HUD_OPACITY_MAX
}

/** hudOpacityAlpha: the part of the setting's factor the HUD group takes as CSS opacity, 0 to 1. */
export function hudOpacityAlpha(setting: number): number {
  if (!Number.isFinite(setting)) return 1
  return Math.min(1, Math.max(0, setting / 100))
}

/** hudOpacityAbove: the part of the setting's factor (setting / 100) above the group's, 1 to 2. */
export function hudOpacityAbove(setting: number): number {
  if (!Number.isFinite(setting)) return 1
  return Math.max(1, setting / 100)
}

// The one read of the setting the CUI screen models share (`useReplay3dHudOpacity` writes it).
let currentSetting = HUD_OPACITY_DEFAULT

/** setHudOpacitySetting: the setting the CUI screens now draw at (`useReplay3dHudOpacity`). */
export function setHudOpacitySetting(setting: number): void {
  if (isHudOpacity(setting)) currentSetting = setting
}

/** hudOpacityContext: the `hudopacity` data-context value the CUI screens read now (`hudOpacityAbove`). */
export function hudOpacityContext(): number {
  return hudOpacityAbove(currentSetting)
}

/**
 * vectorOpacityAbove: a vector primitive's (polygon, line) opacity `a` under the part of the factor
 * above 1 (`h`, `hudOpacityContext`), clamped to 1. INFERRED: the vector programs are not decoded,
 * so their alpha is taken as clamped (the header's last paragraph).
 */
export function vectorOpacityAbove(a: number, h: number): number {
  return Math.min(1, Math.max(0, a * h))
}

/**
 * quadBoostFilter: the CSS (or canvas) filter that brightens an opaque textured quad drawn by a DOM
 * or 2D widget the way the game's pixel program does at running opacity x `h` (`h` the part of the
 * factor above 1): linear color x h, then saturated per channel. CSS `brightness()` scales the
 * sRGB-encoded value, so the scale is h^(1/2.4), the sRGB curve's power: exact on its power segment
 * up to the curve's 0.055 offset (under 0.02 of a channel), and the saturate is the same clamp in
 * either space. A texel's own alpha above 1 / h (its soft edges) is not raised. Undefined at h 1.
 */
export function quadBoostFilter(h: number): string | undefined {
  if (!(h > 1)) return undefined
  return `brightness(${(h ** (1 / 2.4)).toFixed(4)})`
}
