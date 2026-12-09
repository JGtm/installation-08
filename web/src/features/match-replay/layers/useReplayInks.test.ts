// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplayInks.test.ts — the team inks of the canvas/3D follow the team color preference
 * live: the memo is keyed on the two chosen disposition entries, so a change made through the
 * preference (the drawer's swatches) is served without a reload, each consumer with its own
 * column: `teamColorOf` the HUD color (as the CSS variables on the root), `teamOf` the whole entry,
 * `teamWorldOf` the in-world color.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useReplayInks } from './useReplayInks'
import { linearToSrgbHex } from '../settings/dispositionPalette'
import { useTeamColors } from '../settings/useTeamColors'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  document.documentElement.style.removeProperty('--team-ally')
  document.documentElement.style.removeProperty('--team-enemy')
})

describe('team inks', () => {
  it("serves the game's defaults before any change", () => {
    const { result } = renderHook(() => useReplayInks(0))
    expect(result.current.teamColorOf(true)).toBe('#49b8fe')
    expect(result.current.teamColorOf(false)).toBe('#fe3939')
    expect(result.current.teamOf(true).name).toBe('light_blue')
    expect(result.current.teamOf(false).name).toBe('light_red')
  })

  it('serves the new colors after the preference changes, without a reload', () => {
    const inks = renderHook(() => useReplayInks(0))
    const colors = renderHook(() => useTeamColors())
    act(() => {
      colors.result.current.setAlly('blue')
      colors.result.current.setEnemy('orange')
    })
    expect(inks.result.current.teamColorOf(true)).toBe('#3b9dff')
    expect(inks.result.current.teamColorOf(false)).toBe('#da3a04')
    expect(inks.result.current.teamOf(false).name).toBe('orange')
    expect(inks.result.current.teamWorldOf(false)).toBe(linearToSrgbHex(inks.result.current.teamOf(false).inWorld))
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--team-ally')).toBe('#3b9dff')
    expect(root.getPropertyValue('--team-enemy')).toBe('#da3a04')
  })

  it('follows a reset back to the defaults', () => {
    const inks = renderHook(() => useReplayInks(0))
    const colors = renderHook(() => useTeamColors())
    act(() => {
      colors.result.current.setAlly('blue')
      colors.result.current.reset()
    })
    expect(inks.result.current.teamColorOf(true)).toBe('#49b8fe')
  })
})
