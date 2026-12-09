// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dSharpening — the game's SHARPENING setting for the 3D view (0 to 100, default 60, the
 * game's own; `cas3d`), persisted and shared by key like the field of view (`useReplay3dFov`): the
 * drawer's slider writes it, the compositor reads it at its creation and follows it.
 */
import { useCallback, useEffect, useState } from 'react'

import { isSharpening, SHARPENING_DEFAULT, SHARPENING_KEY } from '../scene3d/cas3d'
import { persistPreference, readStoredNumber, subscribePreference } from './replayPreferences'

export interface Replay3dSharpening {
  sharpening: number
  setSharpening: (value: number) => void
}

export function useReplay3dSharpening(): Replay3dSharpening {
  const [sharpening, setState] = useState(() => readStoredNumber(SHARPENING_KEY, SHARPENING_DEFAULT, isSharpening))
  useEffect(() => subscribePreference(SHARPENING_KEY, (raw) => {
    const value = Number(raw)
    if (isSharpening(value)) setState(value)
  }), [])
  const setSharpening = useCallback((next: number) => {
    const value = Math.round(next)
    if (!isSharpening(value)) return
    setState(value)
    persistPreference(SHARPENING_KEY, String(value))
  }, [])
  return { sharpening, setSharpening }
}
