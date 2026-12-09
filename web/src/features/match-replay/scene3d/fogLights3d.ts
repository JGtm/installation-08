// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The level haze's scattered lamps, as data: the placed lamps whose "Fog Intensity" is above 0
 * (levelupLights, himap lumieres.go) the way the Library's stageFog picks its stage's lights.
 * The drawing is a separate volumetric-light pass; this only selects and reports them.
 */
import * as THREE from 'three'
import type { PlacedLight } from './placedLights'

/** One lamp the level haze scatters, in the scene's frame. */
export interface FogLight {
  position: THREE.Vector3
  /** Linear. */
  color: THREE.Color
  /** The lamp's intensity (its PlacedLight energy). */
  intensity: number
  fogIntensity: number
  range: number
}

/**
 * fogLights: the lamps the level haze scatters, strongest `max` by fog intensity x intensity
 * (ties keep their input order); lamps without a fog intensity are left out.
 */
export function fogLights(lights: readonly PlacedLight[], max = 8): FogLight[] {
  return lights
    .filter((l) => l.fogIntensity > 0)
    .sort((a, b) => b.fogIntensity * b.energy - a.fogIntensity * a.energy)
    .slice(0, max)
    .map((l) => ({
      position: l.position.clone(),
      color: l.color.clone(),
      intensity: l.energy,
      fogIntensity: l.fogIntensity,
      range: l.range,
    }))
}
