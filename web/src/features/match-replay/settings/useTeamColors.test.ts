// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useTeamColors.test.ts — the persisted team color preference, picked from the game's disposition
 * lists: the game's defaults, persistence of an entry name, an old picker's hex read as the nearest
 * entry and saved back as its name, invalid values falling back, the CSS variables (the entries' HUD
 * color) on the document root, and the shared-key subscription letting a second reader follow.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { setHostTeamColors } from './hostTeamColors'
import { applyHaloDefaults, clearHaloDefaults } from './replayPreferences'
import { teamChoiceOf, useTeamColors } from './useTeamColors'

const ALLY_KEY = 'replay-team-color-ally'
const ENEMY_KEY = 'replay-team-color-enemy'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  setHostTeamColors(null)
  document.documentElement.style.removeProperty('--team-ally')
  document.documentElement.style.removeProperty('--team-enemy')
})

describe('defaults', () => {
  it("serves the game's index 0 entries when nothing is stored: light blue and light red", () => {
    const { result } = renderHook(() => useTeamColors())
    expect(result.current.ally.name).toBe('light_blue')
    expect(result.current.enemy.name).toBe('light_red')
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--team-ally')).toBe('#49b8fe')
    expect(root.getPropertyValue('--team-enemy')).toBe('#fe3939')
  })

  it('falls back to the defaults when a stored value is neither an entry nor a hex', () => {
    localStorage.setItem(ALLY_KEY, 'not a color')
    localStorage.setItem(ENEMY_KEY, '#12345')
    const { result } = renderHook(() => useTeamColors())
    expect(result.current.ally.name).toBe('light_blue')
    expect(result.current.enemy.name).toBe('light_red')
  })
})

describe('an old free-picker color', () => {
  it('reads as the nearest entry and is saved back as its name', () => {
    localStorage.setItem(ALLY_KEY, '#22c55e') // the old default green
    localStorage.setItem(ENEMY_KEY, '#ef4444') // the old default red
    const { result } = renderHook(() => useTeamColors())
    expect(result.current.ally.name).toBe(teamChoiceOf('friendly', '#22c55e'))
    expect(['green', 'mint']).toContain(result.current.ally.name)
    expect(['light_red', 'red']).toContain(result.current.enemy.name)
    expect(localStorage.getItem(ALLY_KEY)).toBe(result.current.ally.name)
    expect(localStorage.getItem(ENEMY_KEY)).toBe(result.current.enemy.name)
  })

  it('maps a game color to its own entry', () => {
    expect(teamChoiceOf('enemy', '#c43aac')).toBe('pink')
    expect(teamChoiceOf('friendly', '#3b9dff')).toBe('blue')
    expect(teamChoiceOf('friendly', 'light_mint')).toBe('light_mint')
    expect(teamChoiceOf('friendly', 'chartreuse')).toBeNull()
  })
})

describe('setting a color', () => {
  it('updates state, persists the name, and sets the CSS variables to the HUD color', () => {
    const { result } = renderHook(() => useTeamColors())
    act(() => {
      result.current.setAlly('blue')
    })
    expect(result.current.ally.name).toBe('blue')
    expect(localStorage.getItem(ALLY_KEY)).toBe('blue')
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--team-ally')).toBe('#3b9dff')
    expect(root.getPropertyValue('--team-enemy')).toBe('#fe3939')
  })

  it('ignores a value that is not an entry', () => {
    const { result } = renderHook(() => useTeamColors())
    act(() => {
      result.current.setEnemy('#f59e0b')
    })
    expect(result.current.enemy.name).toBe('light_red')
    expect(localStorage.getItem(ENEMY_KEY)).toBeNull()
  })
})

describe('reset', () => {
  it("forgets the choice: the game's defaults, nothing stored", () => {
    const { result } = renderHook(() => useTeamColors())
    act(() => {
      result.current.setAlly('blue')
      result.current.setEnemy('orange')
    })
    act(() => {
      result.current.reset()
    })
    expect(result.current.ally.name).toBe('light_blue')
    expect(result.current.enemy.name).toBe('light_red')
    expect(localStorage.getItem(ALLY_KEY)).toBeNull()
    expect(localStorage.getItem(ENEMY_KEY)).toBeNull()
  })

  it("returns to the player's Halo setting when there is one", () => {
    applyHaloDefaults(new Map([[ENEMY_KEY, 'pink']]))
    const { result } = renderHook(() => useTeamColors())
    expect(result.current.enemy.name).toBe('pink')
    act(() => {
      result.current.setEnemy('orange')
    })
    act(() => {
      result.current.reset()
    })
    expect(result.current.enemy.name).toBe('pink')
    clearHaloDefaults()
  })
})

describe('shared key', () => {
  it('lets a second reader follow a change made through the first', () => {
    const first = renderHook(() => useTeamColors())
    const second = renderHook(() => useTeamColors())
    act(() => {
      first.result.current.setEnemy('yellow')
    })
    expect(second.result.current.enemy.name).toBe('yellow')
  })

  it('reads a persisted name on mount', () => {
    localStorage.setItem(ALLY_KEY, 'purple')
    const { result } = renderHook(() => useTeamColors())
    expect(result.current.ally.name).toBe('purple')
  })
})

describe('host colors', () => {
  it('leaves the CSS variables to a host that has set its colors, and writes the stored pick again once it clears them', () => {
    const root = document.documentElement.style
    act(() => setHostTeamColors({ ally: '#0072b2', enemy: '#d55e00' }))
    const { result } = renderHook(() => useTeamColors())
    act(() => result.current.setAlly('purple'))
    expect(root.getPropertyValue('--team-ally')).toBe('#0072b2')
    expect(root.getPropertyValue('--team-enemy')).toBe('#d55e00')
    act(() => setHostTeamColors(null))
    expect(root.getPropertyValue('--team-ally')).toBe(result.current.shown.ally.killFeed)
    expect(root.getPropertyValue('--team-enemy')).toBe('#fe3939')
  })
})
