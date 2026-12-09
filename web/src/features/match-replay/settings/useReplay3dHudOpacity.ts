// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dHudOpacity — the game's HUD Opacity setting for the 3D HUD (0 to 200, default 100,
 * the game's own; `hudOpacity`), persisted and shared by key like the Sharpening setting
 * (`useReplay3dSharpening`): the drawer's slider writes it, the HUD reads it and follows it.
 */
import { useCallback, useEffect, useState } from 'react'

import { HUD_OPACITY_DEFAULT, HUD_OPACITY_KEY, isHudOpacity, setHudOpacitySetting } from '../model/hudOpacity'
import { applyWeaponCornerInks } from '../ui/weaponCornerInk'
import { persistPreference, readStoredNumber, subscribePreference } from './replayPreferences'

export interface Replay3dHudOpacity {
  hudOpacity: number
  setHudOpacity: (value: number) => void
}

export function useReplay3dHudOpacity(): Replay3dHudOpacity {
  const [hudOpacity, setState] = useState(() => readStoredNumber(HUD_OPACITY_KEY, HUD_OPACITY_DEFAULT, isHudOpacity))
  // The CUI screen models' one read of the setting (`hudOpacityContext`).
  setHudOpacitySetting(hudOpacity)
  // The weapon corner's inks follow the setting (its alpha over 1 brightens them, `weaponCornerInk`).
  useEffect(() => applyWeaponCornerInks(hudOpacity), [hudOpacity])
  useEffect(() => subscribePreference(HUD_OPACITY_KEY, (raw) => {
    const value = Number(raw)
    if (isHudOpacity(value)) setState(value)
  }), [])
  const setHudOpacity = useCallback((next: number) => {
    const value = Math.round(next)
    if (!isHudOpacity(value)) return
    setState(value)
    persistPreference(HUD_OPACITY_KEY, String(value))
  }, [])
  return { hudOpacity, setHudOpacity }
}
