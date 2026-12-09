// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dNavpointOpacity — the game's HUD Marker Opacity setting (`navpoint_opacity`, 0 to 100,
 * the viewer's default 70; `navpointOpacity`), persisted and shared by key like HUD Opacity
 * (`useReplay3dHudOpacity`): the drawer's slider writes it, and every reader applies it to the
 * document token the navpoint markers read, so a change shows at once.
 */
import { useCallback, useEffect, useState } from 'react'

import { applyNavpointOpacity, isNavpointOpacity, NAVPOINT_OPACITY_DEFAULT, NAVPOINT_OPACITY_KEY } from '../model/navpointOpacity'
import { persistPreference, readStoredNumber, subscribePreference } from './replayPreferences'

export interface Replay3dNavpointOpacity {
  navpointOpacity: number
  setNavpointOpacity: (value: number) => void
}

export function useReplay3dNavpointOpacity(): Replay3dNavpointOpacity {
  const [navpointOpacity, setState] = useState(() => readStoredNumber(NAVPOINT_OPACITY_KEY, NAVPOINT_OPACITY_DEFAULT, isNavpointOpacity))
  // The markers' token and the export's read (`navpointOpacityFactor`).
  useEffect(() => applyNavpointOpacity(navpointOpacity), [navpointOpacity])
  useEffect(() => subscribePreference(NAVPOINT_OPACITY_KEY, (raw) => {
    const value = Number(raw)
    if (isNavpointOpacity(value)) setState(value)
  }), [])
  const setNavpointOpacity = useCallback((next: number) => {
    const value = Math.round(next)
    if (!isNavpointOpacity(value)) return
    setState(value)
    persistPreference(NAVPOINT_OPACITY_KEY, String(value))
  }, [])
  return { navpointOpacity, setNavpointOpacity }
}
