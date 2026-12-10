// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  DISPOSITION_DEFAULT,
  dispositionEntries,
  dispositionEntry,
  dispositionLabel,
  linearToSrgbHex,
  nearestDisposition,
  OBSERVER_TEAM_DEFAULT,
  observerTeamEntries,
  observerTeamEntry,
} from './dispositionPalette'

describe('the disposition lists (dcgd a8677112)', () => {
  it('holds the same 16 names in each list, in the game order', () => {
    const friendly = dispositionEntries('friendly').map((e) => e.name)
    const enemy = dispositionEntries('enemy').map((e) => e.name)
    expect(friendly).toHaveLength(16)
    expect(new Set(friendly)).toEqual(new Set(enemy))
    expect(friendly.slice(0, 2)).toEqual(['light_blue', 'blue'])
    expect(enemy.slice(0, 2)).toEqual(['light_red', 'red'])
    expect(DISPOSITION_DEFAULT).toEqual({ friendly: 'light_blue', enemy: 'light_red' })
  })

  it('has each in-world color equal its HUD color decoded to linear', () => {
    for (const d of ['friendly', 'enemy'] as const) {
      for (const e of dispositionEntries(d)) expect(linearToSrgbHex(e.inWorld)).toBe(e.bitmap)
    }
  })

  it('keeps the fx column apart from the in-world one where the game does', () => {
    const lightRed = dispositionEntry('enemy', 'light_red')
    expect(lightRed.fx[1]).toBeCloseTo(0.15, 3)
    expect(lightRed.inWorld[1]).toBeCloseTo(0.0409, 3)
  })

  it('holds the Observer Team list in its own order, defaults Aubergine and Pineapple', () => {
    const names = observerTeamEntries().map((e) => e.name)
    expect(names).toEqual([
      'light_orange', 'orange', 'light_red', 'red', 'light_pink', 'pink', 'light_purple', 'purple',
      'light_blue', 'blue', 'light_mint', 'mint', 'light_green', 'green', 'light_yellow', 'yellow',
    ])
    expect(OBSERVER_TEAM_DEFAULT).toEqual(['purple', 'yellow'])
    expect(OBSERVER_TEAM_DEFAULT.map(dispositionLabel)).toEqual(['Aubergine', 'Pineapple'])
    for (const e of observerTeamEntries()) expect(linearToSrgbHex(e.inWorld)).toBe(e.bitmap)
    expect(observerTeamEntry('nope')).toBeNull()
  })

  it('labels, falls back and finds the nearest entry', () => {
    expect(dispositionLabel('light_purple')).toBe('Lavender')
    expect(dispositionLabel('pink')).toBe('Cerise')
    expect(dispositionLabel('light_blue')).toBe('Sky')
    expect(dispositionLabel('mint')).toBe('Mint')
    expect(dispositionLabel('some_name')).toBe('Some name')
    expect(dispositionEntry('friendly', 'nope').name).toBe('light_blue')
    expect(nearestDisposition('enemy', '#fe3939').name).toBe('light_red')
    expect(nearestDisposition('friendly', '#ffe000').name).toBe('yellow')
  })
})
