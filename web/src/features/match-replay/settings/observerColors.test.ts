// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'

import { dispositionEntry } from './dispositionPalette'
import { getObserverState, observerPair, resetObserverStateForTests, setObserverAllyTeam, setObserverTeams } from './observerColors'

const ALLY = dispositionEntry('friendly', 'light_blue')
const ENEMY = dispositionEntry('enemy', 'light_red')
const PURPLE = dispositionEntry('friendly', 'purple')
const YELLOW = dispositionEntry('friendly', 'yellow')

afterEach(() => resetObserverStateForTests())

describe('observerPair', () => {
  it('keeps the personal colors with no team colors', () => {
    expect(observerPair(ALLY, ENEMY, { byTeam: null, allyTeam: 0 })).toEqual({ ally: ALLY, enemy: ENEMY })
  })

  it('keeps the personal colors when the picture has no ally team', () => {
    expect(observerPair(ALLY, ENEMY, { byTeam: new Map([[0, PURPLE], [1, YELLOW]]), allyTeam: null })).toEqual({ ally: ALLY, enemy: ENEMY })
  })

  it('gives each team its own color whichever team is ally', () => {
    const byTeam = new Map([[0, PURPLE], [1, YELLOW]])
    expect(observerPair(ALLY, ENEMY, { byTeam, allyTeam: 0 })).toEqual({ ally: PURPLE, enemy: YELLOW })
    expect(observerPair(ALLY, ENEMY, { byTeam, allyTeam: 1 })).toEqual({ ally: YELLOW, enemy: PURPLE })
  })

  it('falls back per slot for a team with no color', () => {
    expect(observerPair(ALLY, ENEMY, { byTeam: new Map([[0, PURPLE]]), allyTeam: 0 })).toEqual({ ally: PURPLE, enemy: ENEMY })
    expect(observerPair(ALLY, ENEMY, { byTeam: new Map([[0, PURPLE]]), allyTeam: 3 })).toEqual({ ally: ALLY, enemy: PURPLE })
  })
})

describe('the store', () => {
  it('drops a campless ally team', () => {
    setObserverAllyTeam(-1)
    expect(getObserverState().allyTeam).toBeNull()
    setObserverAllyTeam(1)
    expect(getObserverState().allyTeam).toBe(1)
  })

  it('keeps the same snapshot when nothing changes, a new one when something does', () => {
    const teams = new Map([[0, PURPLE]])
    setObserverTeams(teams)
    const a = getObserverState()
    setObserverTeams(teams)
    expect(getObserverState()).toBe(a)
    setObserverTeams(new Map([[0, PURPLE]]))
    expect(getObserverState()).toBe(a)
    setObserverTeams(null)
    expect(getObserverState()).not.toBe(a)
    expect(getObserverState().byTeam).toBeNull()
  })
})
