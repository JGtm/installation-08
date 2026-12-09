// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { propertyAt, type ParticleFunction } from './weaponIdleEffects3dModel'

declare global {
  interface Window {
    /** The game cheap lights the shot effects have handed the light pool so far (debug). */
    __it3dShotLightAdds?: number
  }
}

export interface LightFunction { input: number; function: ParticleFunction; colors?: [number, number, number][] }
export interface ShotLight {
  light: string; event: number; start: number; delay: [number, number]; duration: [number, number]; location?: string
  camera: number; offset: [number, number, number]; flags: number; override: number
  color: LightFunction; intensity: LightFunction; radius: LightFunction
}
export const lightSeed = (...keys: number[]): number => keys.reduce((h, k) => Math.imul(h ^ (k | 0), 0x01000193), 0x811c9dc5)

// INFERRED: unavailable StringID range and modifier inputs use the first range and no modifier,
// as in the Library. Color stops are evenly spaced and interpolated in linear RGB; no stops use white.
export function lightFunctionAt(f: LightFunction, x: number, a: number, b: number, seed = 0): number {
  const v = f.input === 1 ? a : f.input === 2 ? b : x
  return propertyAt({ ...f.function, input: 0, rangeInput: 1, modifier: 0 }, (k) => k === 0 ? v : 0, seed)
}
export function lightAt(l: ShotLight, x: number, a: number, b: number, overrides: Record<number, [number, number, number]> = {}, seed = 0): { color: [number, number, number]; intensity: number; radius: number } {
  const stops = l.color.colors ?? []
  let color: [number, number, number] = [1, 1, 1]
  if (stops.length === 1) color = [...stops[0]]
  else if (stops.length > 1) {
    const t = Math.min(1, Math.max(0, lightFunctionAt(l.color, x, a, b, seed))) * (stops.length - 1)
    const i = Math.min(Math.floor(t), stops.length - 2), f = t - i
    color = [0, 1, 2].map((k) => stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f) as [number, number, number]
  }
  const override = l.override > 0 ? overrides[l.override] : undefined
  if (override) color = (l.flags & 1) ? color.map((v, i) => v * override[i]) as [number, number, number] : [...override]
  return { color, intensity: Math.max(0, lightFunctionAt(l.intensity, x, a, b, seed)), radius: Math.max(0, lightFunctionAt(l.radius, x, a, b, seed)) }
}
// INFERRED: a one-shot light lives through its event; a loop repeats that event.
export function lightAge(l: ShotLight, age: number, loop: boolean): number | null {
  const d = Math.max(1e-3, l.duration?.[0] || 1)
  if (loop) return (Math.max(0, age) / d) % 1
  return age < 0 || age >= d ? null : age / d
}
export function hasShownLights(lights: readonly ShotLight[] | undefined, firstPerson: boolean): boolean {
  return !!lights?.some((l) => l.camera !== (firstPerson ? 2 : 1))
}

