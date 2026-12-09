// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'
import { busGain, type MixBus } from './gameAudioSettings'
import { gamemodeOfCategory, GLOBAL_GAMEMODE, liveStateDb, liveStatesOf, setLiveStates, type MixState } from './liveStates'

// The state offsets the installed game's buses carry (Go gamefiles test TestChainStateCensus, 2026-12-07).
const gm = (state: string, value: number): MixState => ({ group: GLOBAL_GAMEMODE, state, property: 'bus_volume', propertyId: 5, value })
const BANDIT_BUS: MixBus = { id: '41c67740', volumeDb: 0, states: [gm('01d4e67b', 2.5), gm('1d23d2fd', 4.5), gm('288be48a', 4.5), gm('00bcdbf2', 4.5), gm('2b99caab', 4.5)] }
const S7_BUS: MixBus = { id: '0dd329b0', volumeDb: 0, states: [gm('01d4e67b', -1.5), gm('1d23d2fd', -0.5), gm('288be48a', -0.5), gm('00bcdbf2', -0.5), gm('2b99caab', 0.5)] }
const BED_BUS: MixBus = { id: 'ea242354', volumeDb: 0, states: [gm('1d23d2fd', 4), { group: '33359fd3', state: '0377207b', property: 'bus_volume', propertyId: 5, value: -12 }] }
const db = (g: number) => 20 * Math.log10(g)

describe('live states', () => {
  afterEach(() => setLiveStates(new Map()))
  it('every group is NONE until set: no bus moves', () => {
    for (const b of [BANDIT_BUS, S7_BUS, BED_BUS]) expect(busGain(b, {})).toBe(1)
  })
  it('arena: the Bandit bus +4.5 dB, the S7 bus -0.5, the bed bus unchanged (academy only)', () => {
    setLiveStates(liveStatesOf({ gamemode: 'arena' }))
    expect(db(busGain(BANDIT_BUS, {}))).toBeCloseTo(4.5, 6)
    expect(db(busGain(S7_BUS, {}))).toBeCloseTo(-0.5, 6)
    expect(busGain(BED_BUS, {})).toBe(1)
  })
  it('btb: the S7 bus +0.5', () => {
    expect(liveStateDb(S7_BUS.states, liveStatesOf({ gamemode: 'btb' }))).toBeCloseTo(0.5, 6)
  })
})
describe('gamemodeOfCategory (NONE until the variant audio mix type is read)', () => {
  it('sets no global_gamemode from a mode category, whatever it is', () => {
    for (const c of ['BTB', 'Ranked', 'Assassin', 'Fiesta', 'Other']) expect(gamemodeOfCategory(c)).toBeUndefined()
    expect(gamemodeOfCategory(null)).toBeUndefined()
    expect(gamemodeOfCategory('')).toBeUndefined()
  })
})