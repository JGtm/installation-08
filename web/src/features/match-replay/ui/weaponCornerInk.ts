// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * weaponCornerInk.ts — the weapon corner's inks (bottom right: the in-hand icon's line art, the
 * magazine and reserve counts) from the game's CUI chain, for the DOM corner (`ReplayHud3d`) and the
 * export (`exportHud`), through the CSS tokens `--replay-hud-weapon`, `--replay-hud-weapon-mag` and
 * `--replay-hud-weapon-reserve`.
 *
 * The chain (CONFIRMED, `libtool cui 869eb7e0 -ink`, Library cui-colors-linear.md "The chain"):
 * - The cradle 869eb7e0 holds each weapon slot (f79ae875) under a node of opacity 1.1 (#271f8f52).
 * - Inside the slot, #5f3c7ef1 (#2d931301 in the first instance) is tint mode 1 at weight 1 to
 *   hud_wires, linear (0.553, 0.784, 1): the counts, the rules and the icon all take it.
 * - Magazine digits #edcb308a (mode 0) under #0c9e8931: mode 1, weight 0.45, no tint of its own
 *   (white), so hud_wires lerped 0.45 toward white. Its glow copy #63c2e648: hud_wires at 0.1.
 * - Reserve digits #66387530 (mode 0) under #9d0f9c37 (mode 1, weight 0): hud_wires. Glow copy
 *   #339c1a57: hud_wires at 0.1.
 * - Icon line art #5ecff193: mode 1, weight 0.1 toward white; the active slot's state @f8b2f0 sets
 *   its opacity to 1.2.
 * - The whole canvas's root binds `hudopacity` (`hudOpacity.ts`).
 *
 * Per element (CONFIRMED, as `reticleScreens.quadAlpha`): the running tint is packed to 8 bits and
 * sRGB-decoded by the vertex program (`cuiVertexRgb`); the pixel program multiplies it by the running
 * opacity (unclamped: 1.1 x 1.2 x HudOpacity) and saturates; an additive glow copy adds its own
 * saturated color; the screen shows the sum saturated and sRGB-encoded. So, with H the HUD Opacity
 * factor the CUI context carries (`hudOpacityAbove`; the HUD group's CSS opacity takes the part up
 * to 1), per channel j:
 *   icon    = enc(sat(dec(lerp(hw, 1, 0.1)) x 1.1 x 1.2 x H))
 *   mag     = enc(sat(sat(dec(lerp(hw, 1, 0.45)) x 1.1 x H) + sat(dec(hw) x 0.11 x H)))
 *   reserve = enc(sat(sat(dec(hw) x 1.1 x H) + sat(dec(hw) x 0.11 x H)))
 * The counts take their glow copy at its brightest (on the stroke) since the DOM draws one ink per
 * count. The DOM text is the game's bitmap digit quads (`fui_numeric_display`), not glyph text, so
 * the alpha over 1 brightens them.
 */
import { cuiVertexRgb } from '../model/reticleScreens'
import { hudOpacityAbove } from '../model/hudOpacity'

type Rgb = readonly [number, number, number]

/** hud_wires, linear, as #5f3c7ef1 sets it (mode 1, weight 1). */
const HUD_WIRES: Rgb = [0.553, 0.784, 1]
/** The weapon slot's opacity in the cradle (#271f8f52). */
const SLOT_OPACITY = 1.1
/** The active slot's icon line art opacity (#5ecff193, state @f8b2f0). */
const ICON_ACTIVE_OPACITY = 1.2
/** The icon line art's lerp toward white (#5ecff193, mode 1). */
const ICON_LERP = 0.1
/** The magazine digits' lerp toward white (#0c9e8931, mode 1). */
const MAG_LERP = 0.45
/** The digits' glow copies (#63c2e648, #339c1a57): hud_wires at 0.1 under the slot's 1.1. */
const GLOW_OPACITY = 0.1 * SLOT_OPACITY

const sat = (v: number) => (v > 1 ? 1 : v < 0 ? 0 : v)
const enc = (v: number) => {
  const c = sat(v)
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
}
const toward = (c: Rgb, w: number): Rgb => [c[0] + (1 - c[0]) * w, c[1] + (1 - c[1]) * w, c[2] + (1 - c[2]) * w]
const hex = (rgb: readonly number[]) => `#${rgb.map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')}`
/** One quad's saturated linear output: its tint as the vertex program hands it over, times its alpha. */
const quad = (tint: Rgb, alpha: number) => tint.map((c) => sat(cuiVertexRgb(c) * alpha))

export interface WeaponCornerInks { icon: string; mag: string; reserve: string }

/** weaponCornerInks: the corner's inks (#rrggbb, sRGB) at a HUD Opacity setting (0 to 200). */
export function weaponCornerInks(setting: number): WeaponCornerInks {
  const h = hudOpacityAbove(setting)
  const glow = quad(HUD_WIRES, GLOW_OPACITY * h)
  const plus = (a: number[], b: number[]) => a.map((v, j) => v + b[j])
  return {
    icon: hex(quad(toward(HUD_WIRES, ICON_LERP), SLOT_OPACITY * ICON_ACTIVE_OPACITY * h)),
    mag: hex(plus(quad(toward(HUD_WIRES, MAG_LERP), SLOT_OPACITY * h), glow)),
    reserve: hex(plus(quad(HUD_WIRES, SLOT_OPACITY * h), glow)),
  }
}

/** weaponCornerTokens: the CSS tokens the corner reads, at a HUD Opacity setting. */
export function weaponCornerTokens(setting: number): Record<string, string> {
  const k = weaponCornerInks(setting)
  return { '--replay-hud-weapon': k.icon, '--replay-hud-weapon-mag': k.mag, '--replay-hud-weapon-reserve': k.reserve }
}

/** applyWeaponCornerInks: sets the corner's tokens on the document for the setting (`useReplay3dHudOpacity`). */
export function applyWeaponCornerInks(setting: number): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement.style
  for (const [k, v] of Object.entries(weaponCornerTokens(setting))) root.setProperty(k, v)
}
