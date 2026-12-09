// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleShotSound.ts — THE VARIANTS OF THE SOUND OF A SHOT IN VEHICLE.
 *
 * EMPTIED (2026-12-07): `doc.vehicleWeapons` (the title registry this file's variants served) has
 * no writer anywhere in this repo's Go code (grep: only the field declaration,
 * `third_party/film-decoder/replay/document.go:276`) -- it is confirmed never populated for any
 * real film, so `vehicleShotSoundStem` always returned `undefined` and none of this file's 17
 * shipped stems (Ghost, Banshee M1/M2, Chopper, Falcon LMG, Wasp, Wasp LMG + its held loop) was
 * ever played by this app. They were `git rm`'d in the same commit as this file's emptying.
 *
 * Every vehicle gun this app CAN play today comes instead from `internal/vehiclesounds`'
 * manifest, keyed by the shot's own `weap` tag id (`vehicleGunManifest.ts`, `withGameShots`),
 * which needs no registry and no per-weapon stem table: see `vehicleWeaponRegistry.ts`.
 *
 * Kept as empty tables (not deleted) because `replaySoundVariants.ts` and `fireBurstSound.ts`
 * still import them: removing the imports too is a larger, mechanical follow-up this pass's time
 * box did not reach.
 */

/** Empty: see the file header. Was the two takes of each shipped vehicle weapon shot. */
export const VEHICLE_SHOT_SOUND_VARIANTS: Readonly<Record<string, readonly string[]>> = {}

/** Empty: see the file header. Was the held-shot loops of a weapon's continuous fire. */
export const VEHICLE_SHOT_LOOPS: Readonly<Record<string, string>> = {}
