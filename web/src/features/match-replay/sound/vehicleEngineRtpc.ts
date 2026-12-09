// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleEngineRtpc.ts -- the RTPC curves of a vehicle's own engine layers (manifest version 7,
 * `vehicleEngines[].layers[].rtpcs`), evaluated: a curve at an RTPC value, a layer's pitch and
 * volume from every curve on it, and the film-derived inputs (a vehicle's velocity split in its own
 * frame, and its turn rate). PURE LOGIC: the engine player applies the result.
 *
 * Only the RTPCs a film supplies are given values (`vehicleEngineGraph.ts`); every other curve is
 * skipped, so its layer keeps its authored level there. Each RTPC's authored default (a Game
 * Parameter in the init bank) is not in the manifest, and holding `veh_rpm` at 0 instead would
 * MUTE the Warthog (its layers' volume curves read -1 at rpm 0), so no input is guessed.
 */
import type { VehicleEngineRTPC } from './vehicleGunManifest'
import { AK_CURVE, curveShape, dbCurveGain, evalWwiseCurve } from './wwiseMath'

/** Wwise's AkCurveInterpolation ids for Linear and Constant (`wwiseMath.AK_CURVE` has them all). */
export const AK_LINEAR = AK_CURVE.Linear
export const AK_CONSTANT = AK_CURVE.Constant

/** interpShape -- a segment's shape: the exe's own (`wwiseMath.curveShape`, CONFIRMED). */
export const interpShape = curveShape

/**
 * evalCurve -- an RTPC curve's y at x in the stored domain, by the one evaluator RTPC and
 * attenuation curves share (`wwiseMath.evalWwiseCurve`): the end values hold outside the points,
 * the segment's shape is the one stored on its LEFT point.
 */
export const evalCurve = evalWwiseCurve

/** A layer's modulation: a playback-rate factor and a linear gain factor. */
export interface LayerModulation {
  rate: number
  gain: number
}

/**
 * layerModulation -- every pitch and volume curve on a layer (and its ancestors), at the RTPC values
 * given by name or id. A curve whose RTPC has no value given is skipped (no guess). Pitch curves are
 * cents and add up (rate = 2^(cents/1200)); volume curves with scaling 2 are the exe's law
 * (`dbCurveGain`: 1 + y below 0, 1 / (1 - y) from 0 up), and multiply.
 */
export function layerModulation(
  rtpcs: readonly VehicleEngineRTPC[] | undefined,
  values: Readonly<Record<string, number>>,
): LayerModulation {
  let cents = 0
  let gain = 1
  for (const r of rtpcs ?? []) {
    const x = (r.rtpc !== undefined ? values[r.rtpc] : undefined) ?? values[r.rtpcId]
    if (x === undefined) continue
    const y = evalCurve(r.points, x)
    if (r.param === 'pitch_cents') cents += y
    else if (r.param === 'volume' && r.scaling === 2) gain *= dbCurveGain(y)
  }
  return { rate: 2 ** (cents / 1200), gain }
}

/** A vehicle sample: position (film units), heading in radians (INFERRED: yaw from +x toward +y). */
export interface MotionSample {
  t: number
  x: number
  y: number
  z?: number
  h?: number
}

/** The velocity in the vehicle's own frame, and its turn rate. */
export interface VelocitySplit {
  /** Speed along the facing (negative when reversing), units per second. */
  forward: number
  /** Speed to the vehicle's left (positive) or right (negative), units per second. */
  lateral: number
  /** Vertical speed, units per second. */
  vertical: number
  /** Total speed, units per second. */
  magnitude: number
  /** Heading change, radians per second (positive turning left). */
  yawRate: number
}

/**
 * velocitySplit -- the velocity between two samples split along the vehicle's facing (the later
 * sample's heading; without one, the direction of travel), its left and up, plus the turn rate.
 * `frameMs` converts the samples' frame axis to seconds.
 */
export function velocitySplit(a: MotionSample, b: MotionSample, frameMs: number): VelocitySplit {
  const dt = ((b.t - a.t) * frameMs) / 1000
  if (dt <= 0) return { forward: 0, lateral: 0, vertical: 0, magnitude: 0, yawRate: 0 }
  const vx = (b.x - a.x) / dt
  const vy = (b.y - a.y) / dt
  const vz = ((b.z ?? 0) - (a.z ?? 0)) / dt
  const h = b.h ?? a.h ?? Math.atan2(vy, vx)
  const fx = Math.cos(h)
  const fy = Math.sin(h)
  let dh = (b.h ?? h) - (a.h ?? h)
  while (dh > Math.PI) dh -= 2 * Math.PI
  while (dh < -Math.PI) dh += 2 * Math.PI
  return {
    forward: vx * fx + vy * fy,
    lateral: -vx * fy + vy * fx,
    vertical: vz,
    magnitude: Math.hypot(vx, vy, vz),
    yawRate: dh / dt,
  }
}
