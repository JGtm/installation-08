// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * screenEffects.ts — the game's two screen effect settings, as the viewer's.
 *
 * CONFIRMED in the exe (infinite-library shield-break.md "Screen effect settings"):
 * - Full Screen Effects (`spec_control_screen_effects`, id 0x7c): its on-change callback sets the
 *   tweak variable "ScreenShaderMultiplier" (0..1, default 1) to the setting / 100. Its one reader
 *   scales the strength of a screen effect layer's material as it queues it. In this viewer that is
 *   the Quantum Translocator's screen (`translocatorScreen3d`, sefc 0d2f4837's material); the
 *   shield flood's grid material is not drawn.
 * - Exposure (`spec_control_exposure`, id 0x7b): sets "ScreenEffectsExposureMultiplier", which
 *   multiplies a screen effect's exposure boost minus deboost (the shield flood's flash, `shieldFlood`).
 * - Neither scales a screen effect's color filter.
 *
 * INFERRED: both run 0..100 with default 100 (the multiplier's own range 0..1 and default 1, times
 * 100; the registrations' bounds are not read).
 */

export const SCREEN_EFFECTS_MIN = 0
export const SCREEN_EFFECTS_MAX = 100
export const SCREEN_EFFECTS_DEFAULT = 100
export const SCREEN_EFFECTS_STEP = 5
/** The viewer's persisted settings, in the game's units (0 to 100). */
export const SCREEN_EFFECTS_KEY = 'replay-3d-screen-effects'
export const SCREEN_EFFECTS_EXPOSURE_KEY = 'replay-3d-screen-effects-exposure'

export function isScreenEffectsSetting(value: number): boolean {
  return Number.isFinite(value) && value >= SCREEN_EFFECTS_MIN && value <= SCREEN_EFFECTS_MAX
}

/** screenEffectsScale: the game's multiplier for a setting, the setting / 100, clamped to 0..1. */
export function screenEffectsScale(setting: number): number {
  return Math.min(SCREEN_EFFECTS_MAX, Math.max(SCREEN_EFFECTS_MIN, setting)) / 100
}
