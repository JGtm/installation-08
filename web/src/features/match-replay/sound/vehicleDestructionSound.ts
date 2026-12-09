// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleDestructionSound.ts — THE SOUND OF THE DESTRUCTION OF A VEHICLE, FROM THE GAME ITSELF
 * (2026-12-07, replacing the pack mix of 2026-09-05).
 *
 * THE SIGNAL IS EXACTLY THAT OF THE VISUAL EFFECT (schema 39, `vehiclesLayer.ts`): a vehicle
 * whose `end === VEHICLE_END_DESTROYED` AND whose `tEnd` is published — the two conditions,
 * carried by `vehicleDestructionFrame`, the SAME function as the explosion of the layer
 * (`vehiclesPaint.ts`). `buildSoundTimeline` places a PLACEHOLDER event where the vehicle is at
 * that frame (`vehicleDestructionSound`, `replaySound.ts`); this module's own
 * `withGameVehicleDestruction` (`useSoundTimeline.ts`, after the game shot manifests are loaded)
 * expands it into the game's own layered explosion, or drops it to silence.
 *
 * THE GAME DATA (CONFIRMED, `internal/vehiclesounds`, 2026-12-07): every `vehi` tag's
 * `+0xd68 destEffe` (`VehicleDamage.Destruction`) names one of exactly three destruction effects
 * in the installed game (`effe 51339d17`/`706a6345`/`b50d3063`), and all three resolve to the
 * SAME looping sound tag (`lsnd 4488f97a`) — one generic vehicle explosion, shared by every
 * family. `FAMILY_DESTRUCTION_EFFE` below is the family -> effect-id join, read directly off the
 * known chassis `vehi` ids (`third_party/film-decoder/replay/vehicle_families.go`'s
 * `vehicleFamilyByChassis`, the OBSERVED entries) through `gm.VehicleDamage`, not guessed:
 *   warthog/wasp  -> b50d3063   banshee -> b50d3063   ghost/mongoose/chopper -> 706a6345
 *   scorpion/wraith -> 51339d17
 * (probed 2026-12-07 against the installed game; every family resolves, and since all three
 * effects share one lsnd the extracted sound is identical across families today — this table is
 * still the real per-vehicle join, not a shortcut, and would start to matter the day the game's
 * own effects diverge).
 *
 * `internal/vehiclesounds.extractDestructionLoop` reads that lsnd's own Start event (two
 * containers played AT ONCE: a ~5 s explosion bed and a ~2 s debris pool, both one-shot — see its
 * own doc comment) into the `vehiclesounds.json` manifest's `destruction` map, keyed by the
 * effect id (`DestructionKey`, lowercase 8 hex). The Stop event's extra "settle" tail is NOT
 * extracted (its timing relative to the one destruction frame the film gives is in no decoded
 * field) and so never plays here — a gap, not a guess.
 *
 * WHAT DOES NOT SOUND: the DECOR (pelican, phantom, skiff — `vehicleIsDecor`, the same refusal as
 * the layer and the engines: nothing destroys them in a match), an UNRESOLVED FAMILY (empty
 * string), a family `FAMILY_DESTRUCTION_EFFE` does not name, or an effect this install's
 * `vehiclesounds.json` has no entry for — clean silence, never a fallback file (there is none any
 * more: the 18 shipped `vehicle_boom_*.ogg` takes were removed in the same change).
 */
import { layersOf, type FootstepEntry } from './footstepManifest'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { vehicleDestructionFrame, vehicleIsDecor } from '../model/vehiclesLayer'
import type { ReplayVehicleTrackReady } from '../../../lib/replay/replayNormalize'

/** One layer of the destruction explosion, ready to play (same shape as `gameShotSound.ts`'s
 * `ShotLayer`, kept local: these takes never carry a `falloff` id — `internal/vehiclesounds`'s
 * `mixedTake` does not set one — so there is no need for the manifest-wide falloffs table
 * `shotLayers` reads). */
interface DestructionLayer {
  stems: string[]
  gainDb: number
  reverbDb?: number
  maxRadius?: number
}

/** destructionLayers — an entry's layers (each the pick of one take among its own), the loudest
 * normalized to 0 dB against the others, same rule as `gameShotSound.ts`'s `shotLayers`. */
function destructionLayers(entry: FootstepEntry | undefined): DestructionLayer[] | null {
  const layers = layersOf(entry)
  if (!layers) return null
  const out = layers.map((takes) => ({
    stems: takes.map((t) => t.stem),
    gainDb: takes[0].gainDb ?? 0,
    reverbDb: takes[0].reverbDb,
    maxRadius: entry?.maxRadius,
  }))
  const peak = Math.max(...out.map((l) => l.gainDb))
  for (const l of out) l.gainDb -= peak
  return out
}

/**
 * FAMILY_DESTRUCTION_EFFE — `VehicleTrack.family` -> the destruction effect id
 * (`DestructionKey(effe)`, lowercase 8 hex) that `internal/vehiclesounds` keys its extracted
 * `destruction` manifest entries by. CONFIRMED against the installed game, 2026-12-07 (see the
 * header comment for the probe and its result); a family absent here plays nothing.
 */
export const FAMILY_DESTRUCTION_EFFE: Readonly<Record<string, string>> = {
  warthog: 'b50d3063',
  wasp: 'b50d3063',
  banshee: 'b50d3063',
  ghost: '706a6345',
  mongoose: '706a6345',
  chopper: '706a6345',
  scorpion: '51339d17',
  wraith: '51339d17',
}

/**
 * vehicleDestructionSound — the destruction of ONE vehicle: the frame of the proof and the
 * family, or `null` (destruction not established, decor, or a family with no entry at all). The
 * caller (`replaySound.ts`) places a marker event at this frame; `withGameVehicleDestruction`
 * expands it once the game's own manifest is loaded.
 */
export function vehicleDestructionSound(track: ReplayVehicleTrackReady): { frame: number; family: string } | null {
  const frame = vehicleDestructionFrame(track)
  if (frame === null || !track.family || vehicleIsDecor(track.family)) return null
  if (!FAMILY_DESTRUCTION_EFFE[track.family]) return null
  return { frame, family: track.family }
}

/**
 * withGameVehicleDestruction — the track with every vehicle-destruction marker
 * (`vehicleDestroyed: true`, `replaySound.ts`) replaced by the game's own layered explosion
 * (`destruction[FAMILY_DESTRUCTION_EFFE[family]]`, both containers of the lsnd's Start event
 * playing together, same mechanics as a weapon shot's near/mid/far layers — `gameShotSound.ts`'s
 * `shotLayersOf`). A marker whose family has no manifest entry (this install's extraction found
 * nothing, or an old manifest) plays NOTHING: there is no shipped file left to fall back to.
 */
export function withGameVehicleDestruction(
  track: readonly ReplaySoundEvent[],
  destruction: Readonly<Record<string, FootstepEntry>> | undefined,
): ReplaySoundEvent[] {
  if (!destruction) return track.filter((e) => !e.vehicleDestroyed)
  const cache = new Map<string, DestructionLayer[] | null>()
  const layersFor = (family: string): DestructionLayer[] | null => {
    let layers = cache.get(family)
    if (layers === undefined) {
      const effe = FAMILY_DESTRUCTION_EFFE[family]
      layers = effe ? destructionLayers(destruction[effe]) : null
      cache.set(family, layers)
    }
    return layers
  }
  const out: ReplaySoundEvent[] = []
  for (const e of track) {
    if (!e.vehicleDestroyed) {
      out.push(e)
      continue
    }
    const layers = layersFor(e.stem)
    if (!layers) continue
    for (const l of layers) {
      const ev: ReplaySoundEvent = { ...e, stem: l.stems[0], gainDb: (e.gainDb ?? 0) + l.gainDb }
      delete ev.vehicleDestroyed
      delete ev.variants
      if (l.stems.length > 1) ev.variants = l.stems
      if (l.reverbDb !== undefined) ev.reverbDb = l.reverbDb
      if (l.maxRadius !== undefined && l.maxRadius > 0) ev.maxRadius = l.maxRadius
      out.push(ev)
    }
  }
  return out
}
