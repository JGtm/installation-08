// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * lightConesModel3d.ts — Pure math and GLB extras reader for Halo Infinite light cones
 * (`scenes[0].extras.levelupLightCones`, written by himap cones.go / cones_forge.go / glb_cones.go).
 *
 * Mirrors the game's light cone shaders (`80482331` and `c019fd05`, DXC listings): camera
 * distance fades (near and far), view-angle fade, detail map black/white levels, and time-driven
 * periodic material animations (scrolling dust/streaks).
 */
import { periodicWave, type GameFunction } from './glowAnimation3d'

export interface LightConeAnimSpec {
  target: string
  period: number
  function: GameFunction
}

export interface LightConeKindData {
  licn: string
  base: number
  baseSRGB: boolean
  detail?: number
  detailSRGB?: boolean
  baseTransform: [number, number, number, number]
  detailTransform: [number, number, number, number]
  black: number
  white: number
  depthFade: number
  depthFadeInvert: boolean
  angleFade: [number, number]
  animations?: LightConeAnimSpec[]
  /**
   * The material's writeLightingIntensity: the game's cone writes the exposure meter's target
   * (lumH x alpha) only when it is set, 0 otherwise (himap cones.go EcritIntensite).
   */
  writeLightingIntensity: boolean
  /** The material's manualExposure and exposureAmount (himap cones.go ExpositionManuelle, Exposition). */
  manualExposure: boolean
  exposureAmount: number
}

export interface LightConePlacementData {
  kind: number
  /** Halo world axes [x, y, z]. */
  position: [number, number, number]
  /** Halo world axes unit beam direction [x, y, z]. */
  direction: [number, number, number]
  /** Linear RGB [r, g, b]. */
  color: [number, number, number]
  intensity: number
  /** [width, length] in Halo world units. */
  size: [number, number]
  /** [nearStart, nearEnd] in Halo world units. */
  near: [number, number]
  /** [farStart, farEnd] in Halo world units. */
  far: [number, number]
}

export interface LightConesData {
  kinds: LightConeKindData[]
  cones: LightConePlacementData[]
}

export interface LightConeKindState {
  base: [number, number, number, number]
  detail: [number, number, number, number]
  black: number
  white: number
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

function vec2(v: unknown, fallback: [number, number]): [number, number] {
  if (Array.isArray(v) && v.length >= 2) {
    const a = Number(v[0])
    const b = Number(v[1])
    if (Number.isFinite(a) && Number.isFinite(b)) return [a, b]
  }
  return fallback
}

function vec3(v: unknown, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(v) && v.length >= 3) {
    const a = Number(v[0])
    const b = Number(v[1])
    const c = Number(v[2])
    if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) return [a, b, c]
  }
  return fallback
}

function vec4(v: unknown, fallback: [number, number, number, number]): [number, number, number, number] {
  if (Array.isArray(v) && v.length >= 4) {
    const out = [Number(v[0]), Number(v[1]), Number(v[2]), Number(v[3])]
    if (out.every(Number.isFinite)) return out as [number, number, number, number]
  }
  return fallback
}

/**
 * readLightCones reads `levelupLightCones` from a GLB scene's `userData` (`scenes[0].extras`);
 * null when absent or empty.
 */
export function readLightCones(extras: unknown): LightConesData | null {
  const raw = (extras as { levelupLightCones?: unknown } | null)?.levelupLightCones
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as { kinds?: unknown; cones?: unknown }
  if (!Array.isArray(doc.kinds) || !Array.isArray(doc.cones) || doc.kinds.length === 0 || doc.cones.length === 0) return null
  const kinds: LightConeKindData[] = []
  for (const kv of doc.kinds) {
    if (!kv || typeof kv !== 'object') return null
    const k = kv as Record<string, unknown>
    const base = Number(k.base)
    if (!Number.isInteger(base) || base < 0) return null
    const detailNum = k.detail === undefined ? undefined : Number(k.detail)
    const detail = detailNum !== undefined && Number.isInteger(detailNum) && detailNum >= 0 ? detailNum : undefined
    kinds.push({
      licn: typeof k.licn === 'string' ? k.licn : '',
      base,
      baseSRGB: Boolean(k.baseSRGB),
      detail,
      detailSRGB: detail !== undefined ? Boolean(k.detailSRGB) : undefined,
      baseTransform: vec4(k.baseTransform, [1, 1, 0, 0]),
      detailTransform: vec4(k.detailTransform, [1, 1, 0, 0]),
      black: Number.isFinite(Number(k.black)) ? Number(k.black) : 0,
      white: Number.isFinite(Number(k.white)) ? Number(k.white) : 1,
      depthFade: Number.isFinite(Number(k.depthFade)) ? Number(k.depthFade) : 0,
      depthFadeInvert: Boolean(k.depthFadeInvert),
      angleFade: vec2(k.angleFade, [0, 0]),
      animations: Array.isArray(k.animations) ? (k.animations as LightConeAnimSpec[]) : undefined,
      writeLightingIntensity: k.writeLightingIntensity === true,
      manualExposure: k.manualExposure === true,
      exposureAmount: Number.isFinite(Number(k.exposureAmount)) ? Number(k.exposureAmount) : 1,
    })
  }
  const cones: LightConePlacementData[] = []
  for (const cv of doc.cones) {
    if (!cv || typeof cv !== 'object') continue
    const c = cv as Record<string, unknown>
    const kind = Number(c.kind)
    const intensity = Number(c.intensity)
    const size = vec2(c.size, [0, 0])
    if (!Number.isInteger(kind) || kind < 0 || kind >= kinds.length) continue
    if (!(intensity > 0) || !(size[0] > 0) || !(size[1] > 0)) continue
    if (!Array.isArray(c.position) || !Array.isArray(c.direction)) continue
    cones.push({
      kind,
      position: vec3(c.position, [0, 0, 0]),
      direction: vec3(c.direction, [0, 0, -1]),
      color: vec3(c.color, [1, 1, 1]),
      intensity,
      size,
      near: vec2(c.near, [0, 0]),
      far: vec2(c.far, [0, 0]),
    })
  }
  return cones.length > 0 ? { kinds, cones } : null
}

/**
 * coneLcColor: the instance's lcColor as the game fills it (0x142906280; Library forge-light-bag.md
 * aaf54e36): (color x intensity, alpha 1). The intensity scales the color, so one above 1 (a Forge
 * cone's default 10) is not lost to the fragment's alpha clamp; blended as src x alpha, the same
 * product below 1.
 */
export function coneLcColor(c: Pick<LightConePlacementData, 'color' | 'intensity'>): [number, number, number, number] {
  return [c.color[0] * c.intensity, c.color[1] * c.intensity, c.color[2] * c.intensity, 1]
}

/**
 * coneFade is a beam's camera-distance fade at `d` game units from its center (lcPosition, half a length down the beam): rises from 0 at
 * min(near) to 1 at max(near) (handling Forge's descending [5, 1] / [0.5, 0.1] order), and past
 * farStart falls from 1 at farStart to 0 at farEnd. Equal endpoints fade nothing.
 */
export function coneFade(d: number, near: readonly [number, number], far: readonly [number, number]): number {
  const lo = Math.min(near[0], near[1])
  const hi = Math.max(near[0], near[1])
  let a = hi > lo ? clamp01((d - lo) / (hi - lo)) : 1
  if (far[1] > far[0] && d > far[0]) a = clamp01((far[1] - d) / (far[1] - far[0]))
  return a
}

/**
 * coneAngleFade is the fade by the angle between the beam axis and the view ray (radians in
 * [0, pi/2], 0 when looking along the beam). `fade` is `[range, cutoff]` from `licn` +0x78/+0x7C:
 * 0 at or below `cutoff`, ramping to 1 at `range` (when `range > cutoff`, e.g. 60 deg / 35 deg on
 * Light Rays [Static], or 40 deg / 20 deg on spotlights), or over width `range` when `range <= cutoff`.
 */
export function coneAngleFade(angle: number, fade: readonly [number, number]): number {
  const [range, cutoff] = fade
  if (!(range > 0)) return 1
  const span = range > cutoff ? range - cutoff : range
  return clamp01((angle - cutoff) / span)
}

/**
 * detailLevel matches shader 80482331's pixel program (DXC 18e19448): above midpoint,
 * `1 - sat(white - d)`; below, `sat((d - black) / (mid - black)) * (1 - white + mid)`.
 */
export function detailLevel(d: number, black: number, white: number): number {
  const mid = (black + white) * 0.5
  if (d > mid) return 1 - clamp01(white - d)
  const below = mid - black
  return (below > 0 ? clamp01((d - black) / below) : 0) * (1 - white + mid)
}

/** Evaluates one time-driven periodic cone animation at match `seconds`; NaN if unreadable. */
export function coneAnimatedValue(a: LightConeAnimSpec, seconds: number): number {
  const f = a.function
  const p = f?.periodiques?.[0]
  if (!p || !(a.period > 0)) return Number.NaN
  const x = seconds / a.period
  const w = periodicWave(p.onde | 0, p.frequence * x + p.phase, 0)
  const v = p.min + (p.max - p.min) * w
  return f.min + (f.max - f.min) * v
}

/** Evaluates a cone kind's base/detail transforms and black/white points at match `seconds`. */
export function coneKindAt(kind: LightConeKindData, seconds: number): LightConeKindState {
  const base: [number, number, number, number] = [...kind.baseTransform]
  const detail: [number, number, number, number] = [...kind.detailTransform]
  let black = kind.black
  let white = kind.white
  for (const a of kind.animations ?? []) {
    const v = coneAnimatedValue(a, seconds)
    if (!Number.isFinite(v)) continue
    switch (a.target) {
      case 'baseScale': base[0] = base[1] = v; break
      case 'baseOffsetU': base[2] = v; break
      case 'baseOffsetV': base[3] = v; break
      case 'detailScale': detail[0] = detail[1] = v; break
      case 'detailOffsetU': detail[2] = v; break
      case 'detailOffsetV': detail[3] = v; break
      case 'black': black = v; break
      case 'white': white = v; break
      default: break
    }
  }
  return { base, detail, black, white }
}
