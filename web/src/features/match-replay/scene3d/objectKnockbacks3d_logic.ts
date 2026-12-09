// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * objectKnockbacks3d_logic.ts — which object pushes (`objectKnockbacks`, schema 146: a Repulsor push
 * on something that is not a player) land on an object the viewer draws.
 *
 * The viewer tracks vehicles (`doc.vehicles`, one life per `(slot, gen)`). A push names its object by
 * the film reference plus the 512 base, the base that makes a pushed player's reference his biped
 * slot; that it is also the vehicle life's slot is INFERRED (no film with a pushed vehicle has been
 * checked), as is comparing the generation on the vehicle's 2 bits. A grenade or projectile push has no
 * object the viewer can name, so it is not matched here; the ledger lists every push.
 */
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

type ObjectKnockback = ReplayDocumentReady['objectKnockbacks'][number]
type Vehicle = ReplayDocumentReady['vehicles'][number]

/** One object push on a drawn vehicle: the push and the vehicle's index in `doc.vehicles`. */
export interface VehiclePush {
  t: number
  vehicle: number
  /** A seed for the effect's random draws, stable per push. */
  seed: number
}

/** The vehicle generation is published on 2 bits (`VehicleTrack.Gen`). */
const VEHICLE_GEN_MASK = 3

/**
 * vehiclePushes: the object pushes whose object is a vehicle life the document publishes and
 * which has a sample or a spawn by the push, sorted by frame.
 */
export function vehiclePushes(pushes: readonly ObjectKnockback[], vehicles: readonly Vehicle[]): VehiclePush[] {
  const out: VehiclePush[] = []
  for (const k of pushes) {
    if (!k.object) continue
    const i = vehicles.findIndex((v) => v.slot === k.object && (v.gen & VEHICLE_GEN_MASK) === (k.gen & VEHICLE_GEN_MASK) && vehicleBornBy(v, k.t))
    if (i >= 0) out.push({ t: k.t, vehicle: i, seed: k.object * 151 + k.t })
  }
  return out.sort((a, b) => a.t - b.t)
}

function vehicleBornBy(v: Vehicle, frame: number): boolean {
  return v.spawn != null || (v.samples.length > 0 && v.samples[0].t <= frame)
}
