// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * soundSpatial.ts — THE PLACE OF A SOUND IN SPACE: its level and its side for the one listening.
 *
 * Map coordinates, z upward: the side is read in the horizontal plane, the distance of a sound
 * that carries the game's falloff in 3D (when both ends have a height). The heading follows the
 * convention of the document (`h` in degrees, 0 toward +X, 90 toward +Y), the one that
 * `aimDirThree` turns into a camera direction: the right of the listener is therefore (sin h,
 * -cos h).
 *
 * No Web Audio here: pure geometry, testable (soundSpatial.test.ts).
 */
import type { ReplaySoundEvent } from './replaySoundVariants'
import { attenuationVolumeGain, curveShape, evalWwiseCurve } from './wwiseMath'

/** Distance, in map units, up to which a sound keeps its full level. */
export const SPATIAL_FULL_RADIUS = 3
/** Distance below which a sound has no side. */
export const SPATIAL_CENTER_RADIUS = 0.5

/** Who listens: its position in the map and its heading in degrees. `z` (map height) is set by
 * the 3D camera; a listener without it is on the ground plane only (XY). */
export interface SoundListener {
  x: number
  y: number
  heading: number
  z?: number
}

/** Where the sound comes from, in the map; `z` when the source has a height. */
export interface SoundSource {
  x: number
  y: number
  z?: number
}

/**
 * THE GAME'S DISTANCE FALLOFF of a sound: the dry volume curve of the Wwise attenuation its node
 * chain names, as the extraction writes it (`soundtags.Falloff`). Each point is (distance, value,
 * shape of the segment to the next point); the value is linear amplitude minus one (0 is 0 dB,
 * -1 silence: CONFIRMED, the stored values land on round dB figures that way). Beyond the last
 * point the curve holds its last value, silence on every curve the game ships for these sounds.
 */
export type SoundFalloff = ReadonlyArray<readonly [number, number, number]> & {
  /** The curve's Wwise scaling when not 2 (0: dB, interpolated in dB; `attenuationVolumeGain`). */
  readonly scaling?: number
  /** The attenuation's game-defined aux send curve (the zone reverb send by distance), when it has one. */
  readonly gameAux?: SoundFalloff
}

/** The exported form of a falloff (`soundtags.Falloff`): the dry curve, its game aux curve, their scalings. */
export interface RawFalloff {
  volume?: ReadonlyArray<readonly [number, number, number]>
  volumeScaling?: number
  gameAux?: ReadonlyArray<readonly [number, number, number]>
  gameAuxScaling?: number
}

/**
 * falloffFrom — the dry curve of an exported falloff as the viewer carries it: its scaling and its
 * game aux send curve ride on the points (`SoundFalloff`). `undefined` without a dry curve.
 */
export function falloffFrom(raw: RawFalloff | undefined): SoundFalloff | undefined {
  if (!raw?.volume?.length) return undefined
  const out: SoundFalloff = Object.assign([...raw.volume], {
    ...(typeof raw.volumeScaling === 'number' ? { scaling: raw.volumeScaling } : {}),
    ...(raw.gameAux?.length ? { gameAux: Object.assign([...raw.gameAux], typeof raw.gameAuxScaling === 'number' ? { scaling: raw.gameAuxScaling } : {}) } : {}),
  })
  return out
}

/**
 * Game distance units per world unit: 1. CONFIRMED (wwise-runtime-math.md section 6, exe
 * `0x1419ae450`): Wwise's distance is the 3D Euclidean distance between emitter and listener
 * divided by both scaling factors, 1.0 in Halo, and the engine hands Wwise world units
 * (sound-play-path.md). Changing this one constant rescales every falloff.
 */
export const FALLOFF_UNITS_PER_WORLD_UNIT = 1

/**
 * The level under which a voice is not played: -80 dB, Wwise's default volume threshold (below
 * it a voice goes virtual). INFERRED as the game's: its project setting is not read.
 */
export const INAUDIBLE_LEVEL = 1e-4

/** shapeOf — Wwise's curve segment shape: `wwiseMath.curveShape` (the exe's, CONFIRMED). */
export const shapeOf = curveShape

/**
 * falloffGain — the linear gain of a falloff (an attenuation's dry volume curve, scaling 2: the
 * only one the build exports) at a distance in world units: the curve read in the stored domain,
 * then the attenuation volume law (`attenuationVolumeGain`: gain 1 + y, CONFIRMED exe loader). The
 * RTPC law (`dbCurveGain`) is not this one. Under the voice threshold the gain is 0.
 */
export function falloffGain(curve: SoundFalloff, distance: number): number {
  if (curve.length === 0) return 1
  const gain = attenuationVolumeGain(curveValueAt(curve, distance), curve.scaling ?? 2)
  return gain < INAUDIBLE_LEVEL ? 0 : gain
}

/**
 * gameAuxGain — the linear gain of a falloff's game-defined aux send curve at a distance: the same
 * evaluator and laws as the dry curve (Library wwise-runtime-math.md section 6, exe `0x1419ad940`
 * evaluates dry, game aux and user aux at the same distance). 1 when the attenuation drives no game
 * aux curve, or the sound has no falloff (not attenuated).
 */
export function gameAuxGain(curve: SoundFalloff | undefined, distance: number): number {
  return curve?.gameAux ? falloffGain(curve.gameAux, distance) : 1
}

/**
 * curveValueAt — an attenuation curve's STORED value at a distance in world units (`evalWwiseCurve`:
 * each segment's own shape, the end values hold outside the points). A curve with no point reads 0.
 */
export function curveValueAt(curve: SoundFalloff, distance: number): number {
  return evalWwiseCurve(curve, distance * FALLOFF_UNITS_PER_WORLD_UNIT)
}

/**
 * falloffReach — the distance, in world units, up to which a falloff still sounds: the first
 * point at which `falloffGain` goes to 0 (the first with a linear amplitude under the inaudible
 * threshold). Infinity when the curve never reaches silence: the sound has no reach, and nothing
 * may be judged by a distance from it.
 */
export function falloffReach(curve: SoundFalloff): number {
  if (curve.length === 0) return Infinity
  for (const [d] of curve) {
    if (falloffGain(curve, d / FALLOFF_UNITS_PER_WORLD_UNIT) <= 0) return d / FALLOFF_UNITS_PER_WORLD_UNIT
  }
  return Infinity
}

/** The placement of a voice: `gain` a linear gain (1 is full), `pan` the bearing's LATERAL component
 * in [-1, 1] (sine of the azimuth, positive to the RIGHT), `ahead` its forward component (cosine,
 * negative behind; absent: in front). The pan law that turns these into per-side gains is the
 * game's (`panLaw.ts`), not this module's.
 * `aux`: the game aux send curve's gain at the same distance (`gameAuxGain`), when it differs from 1. */
export interface SoundPlacement {
  gain: number
  pan: number
  ahead?: number
  aux?: number
}

const CENTERED: SoundPlacement = { gain: 1, pan: 0 }

/**
 * spatialOf places a sound for a listener. `own`: the sound is that of the listener itself, it
 * sounds full and centered. Otherwise the level follows the sound's own falloff when it has one
 * (`falloffGain`, over the 3D distance when both ends have a height), and else decays inversely
 * with the horizontal distance beyond SPATIAL_FULL_RADIUS, without a floor. The side is the sine
 * of the horizontal bearing. `maxRadius`: the game's own per-sound cut (`FootstepManifest.maxRadius`,
 * `snd!` +0x1c) — past it the sound is silent whatever the falloff says. It is the ENGINE's gate,
 * apart from Wwise's curves (which hold their last value, no cutoff): the voice stores Max Radius
 * with its category's "Cull By Max Radius" bit (CONFIRMED, Library `sound-play-path.md`, exe
 * `0x140878f3c`); the distance compare itself is INFERRED there. The distance is full 3D Euclidean
 * when both ends have a height (exe `0x1419ae450`, scale 1.0).
 */
export function spatialOf(
  listener: SoundListener,
  source: SoundSource,
  own: boolean,
  falloff?: SoundFalloff,
  maxRadius?: number,
): SoundPlacement {
  if (own) return CENTERED
  const dx = source.x - listener.x
  const dy = source.y - listener.y
  const d = Math.hypot(dx, dy)
  const dz = source.z !== undefined && listener.z !== undefined ? source.z - listener.z : 0
  let gain: number
  let aux = 1
  if (maxRadius !== undefined && maxRadius > 0 && Math.hypot(d, dz) > maxRadius) {
    gain = 0
    aux = 0
  } else if (falloff) {
    gain = falloffGain(falloff, Math.hypot(d, dz))
    aux = gameAuxGain(falloff, Math.hypot(d, dz))
  } else {
    gain = d <= SPATIAL_FULL_RADIUS ? 1 : SPATIAL_FULL_RADIUS / d
  }
  const withAux = aux === 1 ? {} : { aux }
  if (d <= SPATIAL_CENTER_RADIUS) return { gain, pan: 0, ...withAux }
  const h = (listener.heading * Math.PI) / 180
  const side = (dx * Math.sin(h) - dy * Math.cos(h)) / d
  const ahead = (dx * Math.cos(h) + dy * Math.sin(h)) / d
  return { gain, pan: side, ahead, ...withAux }
}

/**
 * placeOf — the placement of a sound event for a listener. `undefined` without a place, or
 * without a listener for a sound with no falloff: the sound then plays as is, like before.
 * A sound that carries the game's falloff is a positional cue only: without a listener (the 2D
 * view) it is silent, never full and centered. Otherwise the sound is OTHERS: never the sound of
 * the listener itself, which would stay full and centered.
 */
export function placeOf(
  listener: SoundListener | null,
  event: Pick<ReplaySoundEvent, 'at' | 'falloff' | 'maxRadius'>,
): SoundPlacement | undefined {
  if (!event.at) return undefined
  if (!listener) return event.falloff ? SILENT : undefined
  return spatialOf(listener, event.at, false, event.falloff, event.maxRadius)
}

const SILENT: SoundPlacement = { gain: 0, pan: 0, aux: 0 }
