// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests of the ENGINE PLAN of the vehicles (vehicleEngineSound.ts): merging of the
 * occupation episodes, engine that follows the movement, refusal of the decor, table of the stems, and the
 * constant-power crossfade — the rules of the framing of 2026-09-04 and of the contract of the bank.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayVehicleTrackReady } from '../../../lib/replay/replayNormalize'
import {
  driverAt,
  ENGINE_RIDE_GAP_MERGE_MS,
  enginePhaseAt,
  shotTakes,
  engineStemsOf,
  equalPowerCurves,
  FAMILY_VEHI,
  mergeRideSpans,
  planVehicleEngines,
  seatEpisodes,
  VEHICLE_ENGINE_BUS_GAIN,
  wheelEpisodes,
  WHEEL_GATE,
  type EngineStems,
} from './vehicleEngineSound'

/** A stems table covering every `FAMILY_VEHI` family, as if every vehicle's manifest entry
 * extracted (the shape `planVehicleEngines`'s tests exercise; the real table comes from
 * `engineStemsOf` reading the install's own manifest). */
const ALL_STEMS: Readonly<Record<string, EngineStems>> = Object.fromEntries(
  Object.keys(FAMILY_VEHI).map((family) => [family, { loop: `vehengine_${family}` }]),
)

/** A trajectory of `nFrames` frames, moving 0.5 unit per frame on the frame ranges `roule`. */
function trajectory(nFrames: number, roule: [number, number][]): { t: number; x: number; y: number }[] {
  const out = [{ t: 0, x: 0, y: 0 }]
  for (let t = 1; t <= nFrames; t++) {
    const moves = roule.some(([a, b]) => t > a && t <= b)
    out.push({ t, x: out[t - 1].x + (moves ? 0.5 : 0), y: 0 })
  }
  return out
}

/** A frame = 100 ms, the rate of the real artifacts (frameIntervalMs of the schema). */
const FRAME_MS = 100

const ride = (t0: number, t1: number) => ({ t0, t1, slot: 1, src: 'x' })

function track(family: string, rides: { t0: number; t1: number }[], samples: { t: number; x: number; y: number }[] = []): ReplayVehicleTrackReady {
  return { family, rides: rides.map((r) => ({ ...ride(r.t0, r.t1), aim: [] })), samples } as unknown as ReplayVehicleTrackReady
}

describe('mergeRideSpans — the union of the occupation episodes', () => {
  it('merges a hole shorter than the tolerance (the engine does not cut)', () => {
    // 19 frames of hole = 1.9 s < 2 s: a single episode.
    expect(mergeRideSpans([ride(0, 50), ride(69, 100)], FRAME_MS)).toEqual([
      { t0Ms: 0, t1Ms: 10_000 },
    ])
  })

  it('cuts on a hole at the tolerance or beyond', () => {
    // 20 frames = 2.0 s: two episodes.
    expect(mergeRideSpans([ride(0, 50), ride(70, 100)], FRAME_MS)).toEqual([
      { t0Ms: 0, t1Ms: 5_000 },
      { t0Ms: 7_000, t1Ms: 10_000 },
    ])
  })

  it('unites overlapping rides (several passengers) and sorts the inputs', () => {
    expect(mergeRideSpans([ride(30, 80), ride(0, 50), ride(40, 60)], FRAME_MS)).toEqual([
      { t0Ms: 0, t1Ms: 8_000 },
    ])
  })

  it('ignores an empty or reversed ride', () => {
    expect(mergeRideSpans([ride(10, 10), ride(20, 5)], FRAME_MS)).toEqual([])
  })

  it('the tolerance is indeed the constant of the framing (2 s)', () => {
    expect(ENGINE_RIDE_GAP_MERGE_MS).toBe(2_000)
  })
})

describe('planVehicleEngines — what sounds, what stays silent', () => {
  const roule = trajectory(60, [[0, 60]])

  it('refuses the decor (pelican), the unknown family, and the vehicle never occupied', () => {
    const plans = planVehicleEngines(
      [
        track('pelican', [{ t0: 0, t1: 100 }], roule), // decor: never a sound (framing n° 1)
        track('shade_turret', [{ t0: 0, t1: 100 }], roule), // without bank: clean silence (n° 2)
        track('warthog', [], roule), // never occupied: no engine
        track('ghost', [{ t0: 10, t1: 50 }], roule),
      ],
      FRAME_MS,
      ALL_STEMS,
    )
    // toMatchObject: each plan also carries its vehicle's position (t) for the falloff.
    expect(plans).toMatchObject([
      { family: 'ghost', stems: ALL_STEMS.ghost, episodes: [{ t0Ms: 1_247.5, t1Ms: 5_247.5, arrets: [] }] },
    ])
  })

  it('a family FAMILY_VEHI names but this install extracted nothing for: clean silence', () => {
    const plans = planVehicleEngines([track('ghost', [{ t0: 10, t1: 50 }], roule)], FRAME_MS, {})
    expect(plans).toEqual([])
  })

  it('an OCCUPIED Falcon sounds: it is no longer a decor family (decision of 2026-09-24)', () => {
    const plans = planVehicleEngines([track('falcon', [{ t0: 10, t1: 50 }], roule)], FRAME_MS, ALL_STEMS)
    // toMatchObject: each plan also carries its vehicle's position (t) for the falloff.
    expect(plans).toMatchObject([
      { family: 'falcon', stems: ALL_STEMS.falcon, episodes: [{ t0Ms: 1_247.5, t1Ms: 5_247.5, arrets: [] }] },
    ])
  })

  it('an occupied vehicle sounds while its driver seat is held, moving or not (game graph, 2026-12-07)', () => {
    const immobile = trajectory(60, [])
    const plans = planVehicleEngines([track('warthog', [{ t0: 0, t1: 50 }], immobile)], FRAME_MS, ALL_STEMS)
    // toMatchObject: each plan also carries its vehicle's position (t) for the falloff.
    expect(plans).toMatchObject([
      { family: 'warthog', stems: ALL_STEMS.warthog, episodes: [{ t0Ms: 198, t1Ms: 5_198, arrets: [] }] },
    ])
  })

  it('seatEpisodes: only the driver seat counts, and a seat emptied shorter than the envelope never stops the loop', () => {
    const rides = [
      { t0: 0, t1: 50, seat: 0 },
      { t0: 51, t1: 80, seat: 0 }, // 0.1 s empty < 0.2475 s: one episode
      { t0: 0, t1: 200, seat: 1 }, // a passenger: no engine
      { t0: 100, t1: 120, seat: 0 }, // 2 s empty: a new episode
    ]
    expect(seatEpisodes(rides, FRAME_MS, 0.25)).toEqual([
      { t0Ms: 247.5, t1Ms: 8_247.5, arrets: [] },
      { t0Ms: 10_247.5, t1Ms: 12_247.5, arrets: [] },
    ])
  })
})

describe('enginePhaseAt — the nominal state of an episode', () => {
  const ep = { t0Ms: 1_000, t1Ms: 5_000, arrets: [{ t0Ms: 2_000, t1Ms: 3_000 }] }
  it('running in, stop on its periods, nothing out', () => {
    expect(enginePhaseAt(ep, 500)).toBeNull()
    expect(enginePhaseAt(ep, 1_000)).toBe('loop')
    expect(enginePhaseAt(ep, 2_500)).toBe('arret')
    expect(enginePhaseAt(ep, 3_000)).toBe('loop')
    expect(enginePhaseAt(ep, 5_000)).toBeNull()
  })
})

describe('engineStemsOf — each vehicle plays its own engine, or nothing', () => {
  it('no manifest: every family resolves to no stems (clean silence)', () => {
    expect(engineStemsOf(undefined)).toEqual({})
  })

  it('a vehicle with its own engine plays every layer; one without is silent (no shared fallback)', () => {
    const stems = engineStemsOf({
      '00002705': {
        lsnd: '7354477c',
        nonPlayer: {
          event: 'b9d258c8',
          bank: 'a516d809',
          layers: [
            { node: 'a', kind: 'random', loop: false, takes: [{ file: 'veh_a.ogg', media: 1, durationMs: 2131, gainDb: -6, busDb: 0 }] },
            { node: 'b', kind: 'sound', loop: false, takes: [{ file: 'veh_b.ogg', media: 2, durationMs: 1866 }] },
            { node: 'c', kind: 'sound', loop: false },
          ],
        },
      },
    })
    expect(stems.warthog.loop).toBe('veh_a')
    expect(stems.warthog.layers?.map((l) => l.stem)).toEqual(['veh_a', 'veh_b'])
    expect(stems.warthog.layers?.[0].gain).toBeCloseTo(10 ** (-6 / 20), 9)
    expect(stems.warthog.layers?.[1].gain).toBe(1)
    expect(stems.mongoose).toBeUndefined()
  })

  it('reads the eng_start / eng_stop one-shots and the first-person event (manifest version 10)', () => {
    const ev = (file: string, n = 1) => ({
      event: 'e',
      bank: 'b',
      layers: [{ node: 'n', kind: 'random', loop: false, takes: Array.from({ length: n }, (_, i) => ({ file: `${file}${i}.ogg`, media: i, durationMs: 1000 })) }],
    })
    const stems = engineStemsOf({
      '00002705': {
        lsnd: '7354477c',
        nonPlayer: ev('np_loop'),
        player: ev('p_loop'),
        start: { snd: '57c2b7df', nonPlayer: ev('np_start', 3), player: ev('p_start', 3) },
        stop: { snd: 'b89491fc', nonPlayer: ev('np_stop') },
      },
    })
    expect(stems.warthog.start?.layers[0].map((t) => t.stem)).toEqual(['np_start0', 'np_start1', 'np_start2'])
    expect(stems.warthog.stop?.layers[0].map((t) => t.stem)).toEqual(['np_stop0'])
    expect(stems.warthog.own?.layers.map((l) => l.stem)).toEqual(['p_loop0'])
    expect(stems.warthog.own?.start?.layers[0]).toHaveLength(3)
    expect(stems.warthog.own?.stop).toBeUndefined()
    expect(shotTakes(stems.warthog.start, 4).map((t) => t.stem)).toEqual(['np_start1'])
  })

  it('driverAt: the latest driver-seat ride begun by then, kept through the release tail', () => {
    const plans = planVehicleEngines(
      [{ family: 'warthog', samples: [], rides: [{ t0: 0, t1: 10, seat: 0, xuid: 'a', slot: 1, src: 'x', aim: [] }, { t0: 20, t1: 30, seat: 0, xuid: 'b', slot: 2, src: 'x', aim: [] }] } as unknown as ReplayVehicleTrackReady],
      FRAME_MS,
      { warthog: { loop: 'l', layers: [{ stem: 'l', gain: 1 }], own: { layers: [{ stem: 'p', gain: 1 }] } } },
    )
    expect(driverAt(plans[0], -1)).toBeUndefined()
    expect(driverAt(plans[0], 500)).toBe('a')
    expect(driverAt(plans[0], 1_100)).toBe('a')
    expect(driverAt(plans[0], 2_000)).toBe('b')
  })

  it('wheelEpisodes: the speed gate opens past 0.99 and closes under 0.01, inside the engine episodes', () => {
    // 0.5 unit per 100 ms frame = 5 units/s while rolling, 0 elsewhere.
    const samples = trajectory(100, [[20, 40], [60, 100]])
    const eps = wheelEpisodes(samples, FRAME_MS, [{ t0Ms: 0, t1Ms: 8_000, arrets: [] }])
    expect(eps).toEqual([
      { t0Ms: 2_100, t1Ms: 4_100, arrets: [] },
      { t0Ms: 6_100, t1Ms: 8_000, arrets: [] },
    ])
    expect(WHEEL_GATE).toEqual({ rising: 0.99, falling: 0.01 })
  })

  it('the engine bus is at 0.85 x the master (user decision of 2026-09-04)', () => {
    expect(VEHICLE_ENGINE_BUS_GAIN).toBe(0.85)
  })
})

describe('equalPowerCurves — the constant-power fade (trap n° 5 of the bank)', () => {
  it('sin² + cos² = 1 over the whole junction, bounds included', () => {
    const { fadeIn, fadeOut } = equalPowerCurves(64)
    expect(fadeIn[0]).toBe(0)
    expect(fadeOut[0]).toBe(1)
    expect(fadeIn[63]).toBeCloseTo(1, 10)
    expect(fadeOut[63]).toBeCloseTo(0, 10)
    for (let i = 0; i < 64; i++) {
      // Float32 precision of the curves (setValueCurveAtTime demands it): ~1e-7, not 1e-10.
      expect(fadeIn[i] ** 2 + fadeOut[i] ** 2).toBeCloseTo(1, 6)
    }
  })
})
