// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dReticleOutline — the game's Reticle Outline Thickness (0 to 200, default 100) and
 * Reticle Outline Opacity (0 to 100, default 60) for the 3D HUD's reticle (`reticleOutline`),
 * persisted and shared by key like HUD Opacity (`useReplay3dHudOpacity`): the drawer's sliders write
 * them, the reticle reads them. An import of the player's own Halo settings file can seed them by
 * writing the same keys (`RETICLE_OUTLINE_THICKNESS_KEY`, `RETICLE_OUTLINE_OPACITY_KEY`) through
 * `persistPreference`.
 */
import { useCallback, useEffect, useState } from 'react'

import {
  isReticleOutlineOpacity,
  isReticleOutlineThickness,
  RETICLE_OUTLINE_OPACITY_DEFAULT,
  RETICLE_OUTLINE_OPACITY_KEY,
  RETICLE_OUTLINE_THICKNESS_DEFAULT,
  RETICLE_OUTLINE_THICKNESS_KEY,
} from '../model/reticleOutline'
import { persistPreference, readStoredNumber, subscribePreference } from './replayPreferences'

export interface Replay3dReticleOutline {
  thickness: number
  opacity: number
  setThickness: (value: number) => void
  setOpacity: (value: number) => void
}

/** useStoredSetting: one persisted number setting, valid by `valid`, followed across the app. */
function useStoredSetting(key: string, fallback: number, valid: (v: number) => boolean): [number, (v: number) => void] {
  const [value, setState] = useState(() => readStoredNumber(key, fallback, valid))
  useEffect(() => subscribePreference(key, (raw) => {
    const v = Number(raw)
    if (valid(v)) setState(v)
  }), [key, valid])
  const set = useCallback((next: number) => {
    const v = Math.round(next)
    if (!valid(v)) return
    setState(v)
    persistPreference(key, String(v))
  }, [key, valid])
  return [value, set]
}

export function useReplay3dReticleOutline(): Replay3dReticleOutline {
  const [thickness, setThickness] = useStoredSetting(RETICLE_OUTLINE_THICKNESS_KEY, RETICLE_OUTLINE_THICKNESS_DEFAULT, isReticleOutlineThickness)
  const [opacity, setOpacity] = useStoredSetting(RETICLE_OUTLINE_OPACITY_KEY, RETICLE_OUTLINE_OPACITY_DEFAULT, isReticleOutlineOpacity)
  return { thickness, opacity, setThickness, setOpacity }
}
