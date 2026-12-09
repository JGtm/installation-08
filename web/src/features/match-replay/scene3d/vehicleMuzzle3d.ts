// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleMuzzle3d.ts — WHERE A VEHICLE'S SHOT LEAVES IN 3D: the chassis' own weapon markers, read
 * from the game's model (`vehicleMuzzles` in the library's vehicle GLB), not the sprite fractions
 * the 2D anchors on (`vehicleWeaponMounts`).
 *
 * Measured on the installed game (2026-11-21, Breaker): the guns rigid with the chassis carry
 * `primary_trigger` (and `secondary_trigger`) on the chassis model itself, one instance per
 * barrel (Ghost, Banshee, Chopper, Wasp, Mongoose); Warthog, Scorpion and Wraith carry only
 * `turret`, where their separate turret object mounts. The turret object's own muzzle is not read
 * yet: a turret shot leaves from that pivot plus the registry's barrel reach (`mount.reach`, a
 * fraction of the chassis length) along its shooter's aim.
 *
 * The direction follows the 2D's rule (`vehicleWeaponMounts.vehicleMountAngle`): a `fixed` mount
 * fires where the chassis points, a `turret` where its shooter aims (no aim read: no direction),
 * a vehicle weapon without a mount where the chassis points. A player's own weapon fired from a
 * seat has no chassis marker: it is not placed here.
 *
 * GAPS: which weapon fires from `secondary_trigger` (the Banshee's bomb, the Wasp's missiles) is
 * not read, so every chassis shot takes `primary_trigger`; a twin barrel's instance is chosen by
 * the shot's rank (the game alternating barrels is inferred, not read).
 */
import type * as THREE from 'three'

import type { VehicleShotSource } from '../model/shotFx'

/**
 * The chassis' answer: where marker `names[i]` (the first it has), instance `instance`, is at
 * `frame`: 'placed' (written in `out`), 'loading' (the model is not loaded yet), 'none' (no such
 * vehicle, or its model carries none of the markers).
 */
export interface VehicleMuzzles {
  muzzleAt(slot: number, frame: number, names: readonly string[], instance: number, out: THREE.Vector3): 'placed' | 'loading' | 'none'
}

const FIXED_MARKERS = ['primary_trigger', 'turret'] as const
const TURRET_MARKERS = ['turret', 'primary_trigger'] as const

/** How a vehicle shot is placed on its chassis: the markers to look for, its heading, its barrel reach. */
export interface VehicleShotMount {
  /** The chassis markers, in preference order. */
  markers: readonly string[]
  /** World heading of the shot (degrees, `Point.h` convention), null without a direction. */
  headingDeg: number | null
  /** The turret's barrel, as a fraction of the chassis length (0 for a fixed gun). */
  reach: number
}

/** vehicleShotMount: where shot source `v` leaves its chassis; null for a player weapon fired from a seat. */
export function vehicleShotMount(v: VehicleShotSource): VehicleShotMount | null {
  if (v.mount?.mountClass === 'turret') {
    return { markers: TURRET_MARKERS, headingDeg: v.shooterHeadingDeg, reach: v.mount.reach ?? 0 }
  }
  if (v.mount || v.weaponSource === 'vehicle') return { markers: FIXED_MARKERS, headingDeg: v.headingDeg, reach: 0 }
  return null
}
