// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Each slider of the game's Audio settings moves the gain of a named sound of its family and leaves
 * a plain sound effect alone (except Sound effects and Master themselves): the live player's chain
 * nodes, over a slice of the game's bus graph (mix.json, the installed init bank).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushAudio, installFakeAudio, type FakeContext } from '../test/fakeAudio'
import { busIndex, defaultSettings, MUSIC_STAND_IN, VO_STAND_IN, type GameAudioSettings, type MixManifest } from './gameAudioSettings'
import { ReplayAudioPlayer } from './replayAudio'

const lin: [number, number, number][] = [
  [0, -1, 4],
  [1, 0, 4],
]
const vol = (param: string) => ({ param, paramId: '', property: 'volume', propertyId: 0, scaling: 2, accum: 2, points: lin })

// Bus ids of the installed game's graph: a plain sfx bus, an ambience bus (on the sfx list too),
// a vo bus, a music bus and a hit detection bus (both also sfx-bound in the game only where the
// Library lists them; here each carries its own slider).
const PLAIN = 'a47c42cf'
const AMBIENCE = 'aaaa0001'
const VO = 'bbbb0001'
const MUSIC = '452327dc'
const HIT = '2773c064'
const manifest: MixManifest = {
  version: 2,
  params: [],
  buses: [
    { id: '44148a3c', volumeDb: -2, isMaster: true },
    { id: '624ab2d3', volumeDb: -2, isMaster: true },
    { id: '14ba04a5', parent: '44148a3c', volumeDb: 2, rtpcs: [vol('audiooptions_sfx_volume')] },
    { id: PLAIN, parent: '44148a3c', volumeDb: 0, rtpcs: [vol('audiooptions_sfx_volume')] },
    { id: AMBIENCE, parent: '44148a3c', volumeDb: 0, rtpcs: [vol('audiooptions_sfx_volume'), vol('audiooptions_ambience_volume')] },
    { id: VO, parent: '44148a3c', volumeDb: 0, rtpcs: [vol('audiooptions_vo_volume')] },
    { id: MUSIC, parent: '44148a3c', volumeDb: 0, rtpcs: [vol('audiooptions_music_volume')] },
    { id: HIT, parent: '624ab2d3', volumeDb: 0, rtpcs: [vol('audiooptions_hitdetection_volume')] },
  ],
}
const buses = busIndex(manifest)
const base = defaultSettings()

describe('the game Audio sliders on the live player', () => {
  let ctx: FakeContext
  beforeEach(() => {
    ctx = installFakeAudio(3).ctx
  })
  afterEach(() => vi.unstubAllGlobals())

  /** The chain node a sound on `bus` feeds (its voice gain's first connection). */
  const chainOf = async (p: ReplayAudioPlayer, bus: string | undefined) => {
    p.preload(['/a.ogg'])
    await flushAudio()
    p.play('/a.ogg', undefined, undefined, { gain: 1, pan: 0 }, { bus })
    const voice = ctx.gains[ctx.gains.length - 1]
    // A mono take leaves through its fold's panner (`panLaw.ts`) before its chain node.
    const first = voice.connections[0] as { connections?: unknown[] }
    const out = ctx.panners.includes(first as never) ? first.connections?.[0] : first
    return out as unknown as { gain: { value: number } }
  }
  const moved = async (bus: string, s: GameAudioSettings) => {
    const p = new ReplayAudioPlayer(1)
    const node = await chainOf(p, bus)
    const plain = await chainOf(p, PLAIN)
    p.setGameAudio(buses, s)
    return { node: node.gain.value, plain: plain.gain.value }
  }

  it('Ambience scales an ambience bed bus (with sfx), not a plain sound effect', async () => {
    const g = await moved(AMBIENCE, { ...base, ambience: 3 })
    expect(g.node).toBeCloseTo(0.3, 9)
    expect(g.plain).toBeCloseTo(1, 9)
  })

  it('Dialog scales an announcer line on its line bus, not a plain sound effect', async () => {
    const g = await moved(VO, { ...base, dialog: 5 })
    expect(g.node).toBeCloseTo(0.5, 9)
    expect(g.plain).toBeCloseTo(1, 9)
  })

  it('Dialog scales the end-of-match voice (VO_STAND_IN), Music the intro and end music (MUSIC_STAND_IN)', async () => {
    const vo = await moved(VO_STAND_IN, { ...base, dialog: 5 })
    expect(vo.node).toBeCloseTo(0.5, 9)
    expect(vo.plain).toBeCloseTo(1, 9)
    const music = await moved(MUSIC_STAND_IN, { ...base, music: 1 })
    expect(music.node).toBeCloseTo(0.1, 9)
    expect(music.plain).toBeCloseTo(1, 9)
    // Neither stand-in moves with the other sliders.
    expect((await moved(MUSIC_STAND_IN, { ...base, sfx: 2, dialog: 2 })).node).toBeCloseTo(1, 9)
  })

  it('Music scales a music bus, not a plain sound effect', async () => {
    const g = await moved(MUSIC, { ...base, music: 1 })
    expect(g.node).toBeCloseTo(0.1, 9)
    expect(g.plain).toBeCloseTo(1, 9)
  })

  it('Hit detection scales a hit tick on its bus, not a plain sound effect', async () => {
    const g = await moved(HIT, { ...base, hitDetection: 4 })
    expect(g.node).toBeCloseTo(0.4, 9)
    expect(g.plain).toBeCloseTo(1, 9)
  })

  it('Sound effects scales the plain sound effect and the stand-in', async () => {
    const g = await moved(PLAIN, { ...base, sfx: 5 })
    expect(g.node).toBeCloseTo(0.5, 9)
  })

  it('Ambience reaches a bed through its layout bus id (engineBus.busOut)', () => {
    const p = new ReplayAudioPlayer(1)
    const bed = p.engineBus(1)
    const twin = bed.busOut(AMBIENCE) as unknown as { connections: { gain: { value: number } }[] }
    p.setGameAudio(buses, { ...base, ambience: 3 })
    expect(twin.connections[0].gain.value).toBeCloseTo(0.3, 9)
    expect(bed.busOut(undefined)).toBe(bed.out)
  })
})
