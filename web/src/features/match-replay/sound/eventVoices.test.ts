// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * eventVoices.test.ts — the film export (`planAudioMix`) mixes an event as the SAME voices the live
 * player plays (`eventVoices`): same take, layer gains, falloff, filter cutoffs, bus gain under a
 * live state, and the listener's Sound Tails pick.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { eventTailPlays, eventVoices } from './eventVoices'
import { mixSeed, planAudioMix, seededRandom } from './replayAudioMix'
import { pickVariantStem, type ReplaySoundEvent } from './replaySoundVariants'
import { drawVariation, withEventGain } from './weaponSoundLogic'
import { WEAPON_SOUND_VARIATIONS } from './weaponSoundVariations'
import { voiceCutoffsAt } from './layerFilters'
import { chainGainBelowMaster, defaultSettings, type MixBus } from './gameAudioSettings'
import { GAMEMODE_STATES, GLOBAL_GAMEMODE, liveStatesOf, setLiveStates } from './liveStates'
import type { SoundLayer } from './layeredSound'
import type { SoundFalloff, SoundListener } from './soundSpatial'

const curve = (pts: [number, number, number][]): SoundFalloff => pts as unknown as SoundFalloff
const INTERIOR_MED = '4a695f35' // stai index 3 (`STAI_INDEX_OF_SPACE`)

const listener: SoundListener = { x: 0, y: 0, z: 0, heading: 0 }
const blast: ReplaySoundEvent = { ms: 1000, stem: 'blast', at: { x: 10, y: 0, z: 0 }, bus: 'b1' } as ReplaySoundEvent
const layers = new Map<string, SoundLayer[]>([
  ['blast', [
    {
      urls: ['/static/sounds/halo_infinite/a1.ogg', '/static/sounds/halo_infinite/a2.ogg'],
      offsetMs: 0,
      gainDb: -3,
      takeNormalizeDb: [-1, -4],
      falloff: curve([[0, 0, 4], [100, -1, 4]]),
      lowPass: curve([[0, 0, 4], [100, 60, 4]]),
    },
    { urls: ['/static/sounds/halo_infinite/tail3.ogg'], offsetMs: 40, gainDb: -6, tail: { indexes: [3] } },
    { urls: ['/static/sounds/halo_infinite/tail0.ogg'], offsetMs: 40, gainDb: -6, tail: { indexes: [0] } },
  ]],
])
const spaceOf = (pos: { x: number; y: number } | null | undefined) => (pos === listener ? INTERIOR_MED : null)
const buses = new Map<string, MixBus>([
  ['b1', { id: 'b1', parent: '44148a3c', volumeDb: 0, states: [{ group: GLOBAL_GAMEMODE, state: GAMEMODE_STATES.arena, property: 'Volume', propertyId: 0, value: -6 }] }],
  ['44148a3c', { id: '44148a3c', volumeDb: 0, isMaster: true }],
])

afterEach(() => setLiveStates(new Map()))

describe('the export mixes an event as the live voices', () => {
  it('same takes, gains, places, offsets, filters and bus gain under a live state', () => {
    setLiveStates(liveStatesOf({ gamemode: 'arena' }))
    const settings = defaultSettings()
    const mixed = planAudioMix([blast], { startMs: 0, endMs: 5000 }, {
      variationPercent: 100,
      listenerAt: () => listener,
      layers,
      spaceOf,
      gameAudio: { buses, settings },
    })
    // The live expansion with the export's own seeded generator, in the same draw order.
    const rnd = seededRandom(mixSeed(0, blast.stem))
    const stem = pickVariantStem(blast, rnd)
    const draw = withEventGain(drawVariation(WEAPON_SOUND_VARIATIONS[blast.weapon ?? stem], 100, rnd), blast)
    const live = eventVoices(blast, stem, draw, { listener, spaceOf, layers, random: rnd })
    // The listener's space is index 3: the index-3 tail plays, the index-0 one does not.
    expect(live.map((v) => v.url)).toHaveLength(2)
    expect(live[1].url).toContain('tail3')
    expect(mixed.map((s) => s.stem)).toEqual(live.map((v) => v.url))
    expect(mixed.map((s) => s.atMs)).toEqual(live.map((v) => 1000 + v.offsetMs))
    expect(mixed.map((s) => s.draw.gainDb)).toEqual(live.map((v) => v.draw.gainDb))
    expect(mixed.map((s) => s.place)).toEqual(live.map((v) => v.place))
    // The bus gain carries the live state (arena: -6 dB on b1), the same as the live chain node's.
    const chain = chainGainBelowMaster(buses, 'b1', settings)
    expect(mixed[0].chainGain).toBeCloseTo(chain, 12)
    setLiveStates(new Map())
    expect(chain / chainGainBelowMaster(buses, 'b1', settings)).toBeCloseTo(10 ** (-6 / 20), 9)
    // The filtered layer's cutoffs at its start are the live voice's.
    const f = mixed[0].filters
    expect(f).toBeDefined()
    expect(voiceCutoffsAt(f!.curves, f!.distanceAt(1)!)).toEqual(voiceCutoffsAt(live[0].filters!.curves, live[0].filters!.distance))
  })

  it('a shot Sound Tails take follows the listener space, in the export as in live', () => {
    const tail = { ms: 0, stem: 'shot_tail', stai: [3] } as ReplaySoundEvent
    const base = { variationPercent: 0, listenerAt: () => listener }
    expect(planAudioMix([tail], { startMs: 0, endMs: 10 }, { ...base, spaceOf })).toHaveLength(1)
    expect(planAudioMix([tail], { startMs: 0, endMs: 10 }, base)).toHaveLength(0)
    expect(eventTailPlays(tail, { listener, spaceOf })).toBe(true)
    expect(eventTailPlays(tail, { listener, spaceOf: null })).toBe(false)
  })

  it('a plain stem keeps its chain positioning in the export', () => {
    const e = { ms: 0, stem: 'step', pos: { spatial: 'none', panner: 'balance_fade', panLR: 20 } } as ReplaySoundEvent
    const [s] = planAudioMix([e], { startMs: 0, endMs: 10 }, { variationPercent: 0 })
    expect(s.pos).toEqual(e.pos)
  })
})
