// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * screenEffectSettings3d.ts — the game's Full Screen Effects and Exposure settings (`screenEffects`)
 * as the 3D scene's multipliers, read at creation and followed while the scene lives.
 */
import {
  isScreenEffectsSetting,
  SCREEN_EFFECTS_DEFAULT,
  SCREEN_EFFECTS_EXPOSURE_KEY,
  SCREEN_EFFECTS_KEY,
  screenEffectsScale,
} from '../model/screenEffects'
import { readStoredNumber, subscribePreference } from '../settings/replayPreferences'

export class ScreenEffectSettings3d {
  /** "ScreenShaderMultiplier": a screen effect layer's material strength, 0..1. */
  shader = 1
  /** "ScreenEffectsExposureMultiplier": a screen effect's exposure boost minus deboost, 0..1. */
  exposure = 1
  private readonly stops: (() => void)[] = []

  constructor() {
    this.shader = screenEffectsScale(readStoredNumber(SCREEN_EFFECTS_KEY, SCREEN_EFFECTS_DEFAULT, isScreenEffectsSetting))
    this.exposure = screenEffectsScale(readStoredNumber(SCREEN_EFFECTS_EXPOSURE_KEY, SCREEN_EFFECTS_DEFAULT, isScreenEffectsSetting))
    this.stops.push(subscribePreference(SCREEN_EFFECTS_KEY, (raw) => {
      const v = Number(raw)
      if (isScreenEffectsSetting(v)) this.shader = screenEffectsScale(v)
    }))
    this.stops.push(subscribePreference(SCREEN_EFFECTS_EXPOSURE_KEY, (raw) => {
      const v = Number(raw)
      if (isScreenEffectsSetting(v)) this.exposure = screenEffectsScale(v)
    }))
  }

  dispose(): void {
    for (const stop of this.stops) stop()
    this.stops.length = 0
  }
}
