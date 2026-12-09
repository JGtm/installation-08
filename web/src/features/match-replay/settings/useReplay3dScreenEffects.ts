// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dScreenEffects — the game's Full Screen Effects and Exposure settings (`screenEffects`,
 * 0 to 100, default 100), persisted and shared by key like Sharpening (`useReplay3dSharpening`): the
 * drawer's sliders write them, the 3D scene reads them each frame and follows them. The Halo
 * settings import seeds them (`haloSettings`, `spec_control_screen_effects`, `spec_control_exposure`).
 */
import { useCallback, useEffect, useState } from 'react'

import { isScreenEffectsSetting, SCREEN_EFFECTS_DEFAULT, SCREEN_EFFECTS_EXPOSURE_KEY, SCREEN_EFFECTS_KEY } from '../model/screenEffects'
import { persistPreference, readStoredNumber, subscribePreference } from './replayPreferences'

export interface Replay3dScreenEffects {
  screenEffects: number
  exposure: number
  setScreenEffects: (value: number) => void
  setExposure: (value: number) => void
}

function useStoredSetting(key: string): [number, (v: number) => void] {
  const [value, setState] = useState(() => readStoredNumber(key, SCREEN_EFFECTS_DEFAULT, isScreenEffectsSetting))
  useEffect(() => subscribePreference(key, (raw) => {
    const v = Number(raw)
    if (isScreenEffectsSetting(v)) setState(v)
  }), [key])
  const set = useCallback((next: number) => {
    const v = Math.round(next)
    if (!isScreenEffectsSetting(v)) return
    setState(v)
    persistPreference(key, String(v))
  }, [key])
  return [value, set]
}

export function useReplay3dScreenEffects(): Replay3dScreenEffects {
  const [screenEffects, setScreenEffects] = useStoredSetting(SCREEN_EFFECTS_KEY)
  const [exposure, setExposure] = useStoredSetting(SCREEN_EFFECTS_EXPOSURE_KEY)
  return { screenEffects, exposure, setScreenEffects, setExposure }
}
