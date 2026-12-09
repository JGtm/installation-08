// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleEngineGraph.ts -- the game graph's math for the engine RTPCs a FILM can supply, per vehicle,
 * as the Library's `libtool nodegraph <vehi> -to <rtpc>` prints it (2026-12-07): each Set RTPC is
 * fed by Envelope(attack, release) over a linear Piecewise over one Object Function. Literal values
 * below are copied from those trees (node ids in comments). Every other RTPC is not driven: its
 * curves are skipped (`layerModulation`), so the layer keeps its authored level there.
 *
 * INFERRED, named: (1) the film's units are the game's world units per second; (2) the Envelope is
 * a slew limiter, "time in seconds to rise / fall by 1.0" (the Warthog graph's own #630 comment);
 * (3) `turning_desired_yaw` is the DRIVER'S desired yaw, which a film does not record: it is stood
 * in for by the vehicle's actual yaw rate in degrees per second.
 */
import type { MotionSample } from './vehicleEngineRtpc'
import { evalCurve, velocitySplit } from './vehicleEngineRtpc'

/** The game-side object functions a film can supply (from the track's position and heading). */
export type FilmFunction = 'velocity_magnitude' | 'velocity_forward' | 'velocity_lateral' | 'velocity_vertical' | 'turning_desired_yaw'

/** One Set RTPC's feed: Envelope(attack, release) over Piecewise(points) over a function. */
export interface RtpcFeed {
  rtpc: string
  fn: FilmFunction
  /** Piecewise points [x, y], linear, sorted by x. */
  points: readonly (readonly [number, number])[]
  attackS: number
  releaseS: number
}

const sorted = (pts: [number, number][]) => [...pts].sort((a, b) => a[0] - b[0])

/** Ghost 0000d3dc and Wraith 00002706 share the node ids; their literals differ where noted. */
const HOVER = (magRelease: number, yaw: [number, number][]): RtpcFeed[] => [
  // #761 <- #769 Envelope(5, magRelease) <- #768 Piecewise <- #760 velocity_magnitude
  { rtpc: 'veh_velocity_directional_magnitude', fn: 'velocity_magnitude', points: [[-4.6, 1], [0, 0], [4.5, 1]], attackS: 5, releaseS: magRelease },
  // #35 <- #765 Envelope(5, 2) <- #764 Piecewise <- #34 velocity_forward
  { rtpc: 'veh_velocity_directional_forward', fn: 'velocity_forward', points: [[-4.5, 0.5], [0, 0], [9, 1]], attackS: 5, releaseS: 2 },
  // #350 <- #810 Envelope(0, 1) <- #821 Piecewise <- #348 turning_desired_yaw
  { rtpc: 'veh_turn_desired_yaw', fn: 'turning_desired_yaw', points: yaw, attackS: 0, releaseS: 1 },
]

/** Wasp b65b3b4a and Falcon 0000254b: identical trees. */
const FLYER: RtpcFeed[] = [
  // #8 <- #38 Envelope(1, 0.5) <- #67 Piecewise <- #52 velocity_forward
  { rtpc: 'veh_velocity_directional_longitudinal_normal', fn: 'velocity_forward', points: sorted([[0.5, 0], [6, 1], [-6, 1], [-0.5, 0]]), attackS: 1, releaseS: 0.5 },
  // #11 <- #29 Envelope(1, 1) <- #19 Piecewise <- #26 velocity_lateral
  { rtpc: 'veh_velocity_directional_lateral', fn: 'velocity_lateral', points: sorted([[0.5, 0], [6, 1], [-6, 1], [-0.5, 0]]), attackS: 1, releaseS: 1 },
  // #48 <- #13 Envelope(0.5, 0.5) <- #37 Piecewise <- #51 velocity_vertical
  { rtpc: 'veh_velocity_directional_vertical_normal', fn: 'velocity_vertical', points: [[-5, -1], [0, 0], [5, 1]], attackS: 0.5, releaseS: 0.5 },
  // #56 <- #57 Envelope(1.5, 1.5) <- #34 Piecewise <- #27 turning_desired_yaw
  { rtpc: 'veh_turn_desired_yaw', fn: 'turning_desired_yaw', points: sorted([[2, 0], [-2, 0], [-30, 1], [30, 1]]), attackS: 1.5, releaseS: 1.5 },
]

/**
 * FILM_RTPC_FEEDS -- per family, the RTPCs the film drives. Families absent (Warthog, Mongoose,
 * Scorpion, Chopper: veh_rpm from engine_rpm / engine_gear / abs_throttle; Banshee: throttle and
 * attitude) drive none: their layers play at their authored level, every RTPC curve skipped.
 */
export const FILM_RTPC_FEEDS: Readonly<Record<string, readonly RtpcFeed[]>> = {
  ghost: HOVER(1, [[-30, 1], [-1, 0], [1, 0], [30, 1]]),
  wraith: HOVER(2.5, [[-9.5, 1], [-1, 0], [1, 0], [9.5, 1]]),
  wasp: FLYER,
  falcon: FLYER,
}

/** filmFunction reads one object function off a velocity split. */
function filmFunction(fn: FilmFunction, v: ReturnType<typeof velocitySplit>): number {
  switch (fn) {
    case 'velocity_magnitude':
      return v.magnitude
    case 'velocity_forward':
      return v.forward
    case 'velocity_lateral':
      return v.lateral
    case 'velocity_vertical':
      return v.vertical
    case 'turning_desired_yaw':
      return (v.yawRate * 180) / Math.PI
  }
}

/** A sampled RTPC series: the sample times (ms) and, per RTPC, its value at each. */
export interface RtpcSeries {
  tMs: number[]
  values: Record<string, number[]>
}

/**
 * rtpcSeries -- runs each feed over a vehicle's track: per sample interval the function, its
 * piecewise, then the envelope slewing toward it (rise 1/attack per second, fall 1/release; 0 is
 * instant). Made once per plan at load, so a seek reads it directly.
 */
export function rtpcSeries(samples: readonly MotionSample[], frameMs: number, feeds: readonly RtpcFeed[]): RtpcSeries {
  const out: RtpcSeries = { tMs: [], values: {} }
  const env: Record<string, number> = {}
  for (const f of feeds) {
    out.values[f.rtpc] = []
    env[f.rtpc] = 0
  }
  for (let i = 0; i < samples.length; i++) {
    const tMs = samples[i].t * frameMs
    const dtS = i > 0 ? ((samples[i].t - samples[i - 1].t) * frameMs) / 1000 : 0
    const v = i > 0 ? velocitySplit(samples[i - 1], samples[i], frameMs) : null
    out.tMs.push(tMs)
    for (const f of feeds) {
      const target = v ? evalCurve(f.points.map(([x, y]) => [x, y, 4] as const), filmFunction(f.fn, v)) : 0
      const cur = env[f.rtpc]
      const rateS = target > cur ? f.attackS : f.releaseS
      const step = rateS > 0 ? dtS / rateS : Infinity
      env[f.rtpc] = target > cur ? Math.min(target, cur + step) : Math.max(target, cur - step)
      out.values[f.rtpc].push(env[f.rtpc])
    }
  }
  return out
}

/** rtpcAt -- the series' values at `ms` (the last sample at or before it; nothing before the first). */
export function rtpcAt(series: RtpcSeries, ms: number): Record<string, number> {
  const res: Record<string, number> = {}
  let lo = 0
  let hi = series.tMs.length - 1
  if (hi < 0 || ms < series.tMs[0]) return res
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (series.tMs[mid] <= ms) lo = mid
    else hi = mid - 1
  }
  for (const [k, arr] of Object.entries(series.values)) res[k] = arr[lo]
  return res
}
