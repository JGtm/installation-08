// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * replaySoundVariants.ts — ONE GESTURE, SEVERAL FILES: the drawing of a variant.
 *
 * EXTRACTED FROM `replaySound.ts` ON 2026-08-26, for the same reason as `replaySoundCursor.ts`
 * and `grenadeSound.ts` before it: the original file was reaching its readability ceiling.
 * What lives here is everything that concerns the CHOICE of the file — the event type, the
 * manifest of variants, the constructor that attaches them, and the drawing itself.
 *
 * WHY VARIANTS. A Wwise event whose layer is a `RandomSequence` does not play a file: it
 * DRAWS one, uniformly (measurement of the weapons work site: 6,976 tables of equal weights out
 * of 6,976). Delivering a single variant was therefore publishing an impoverished gesture —
 * three placements of repair field in the same match sounded exactly the same, where the game
 * plays three different ones.
 *
 * THE DRAWING HAPPENS AT PLAYBACK, NEVER AT THE CONSTRUCTION OF THE TRACK. A track is built
 * once for the whole match (`buildSoundTimeline`, memoized): drawing in it would freeze the
 * choice, and two occurrences of the same gesture would replay the same file — exactly what the
 * variant is meant to avoid.
 */

import type { ChainPositioning } from './panLaw'
import type { SoundFalloff } from './soundSpatial'
import { VEHICLE_SHOT_SOUND_VARIANTS } from './vehicleShotSound'
import type { RtpcVolumeCurve } from './wwiseMath'

/** A sound event placed on the replay clock. */
export interface ReplaySoundEvent {
  /** Moment in ms on the replay clock (that of the thread and the cards). */
  ms: number
  /**
   * Stem of the file under static/sounds/{titleSlug}/ — the FIRST variant when there are
   * several, and the file played when `variants` is absent.
   */
  stem: string
  /** All the playable variants of this gesture, `stem` included. Absent = a single file. */
  variants?: readonly string[]
  /**
   * THE HELD SOUND of a continuous fire burst (schema 71): the file plays IN A LOOP during
   * `holdMs`, then fades out (`SOUND_HOLD_RELEASE_S`). Absent = a point sound.
   */
  holdMs?: number
  /**
   * THE SHOT CUT TO THE RATE: a shot of a burst without loop stops at the next shot, like the
   * game's container in "trigger rate" mode — one voice per burst, never a wall.
   */
  cutMs?: number
  /**
   * The fade of a cut sound, in ms, ending at `cutMs`. Absent = the ordinary fade (`SOUND_FADE_S`,
   * bounded to half the sound). A sound the game stops at an instant (the Plasma's fuse whine at its
   * detonation) fades over a few ms only.
   */
  cutFadeMs?: number
  /**
   * AN ANNOUNCER VOICE ("round ended"): it escapes the voice ceiling, at the page as at the
   * export (`soundOccupiesVoice`). Absent = a sound effect, subject to the ceiling.
   */
  announcer?: true
  /**
   * A LEVEL GAIN of this event, in dB, added to the playback's draw at the page as at the export
   * (`withEventGain`). Absent = the file's level. The reloads carry the game's (`reloadManifest.clipOf`),
   * and a shot or a burst of a shooter who is not the followed player carries
   * `OTHER_SHOOTER_GAIN_DB` (`fireBurstSound.ts`) — the bus gap between "my gun" and "theirs"
   * that distance alone does not make.
   */
  gainDb?: number
  /**
   * Where the sound comes from, in map coordinates (x, y, and z when the source has a height):
   * the place of spatial sound (`soundSpatial.ts`). Absent = a sound without a place, played as
   * is whatever the listener.
   */
  at?: { x: number; y: number; z?: number }
  /**
   * Where a sound WITHOUT a place (the followed player's own shot) is made, for its acoustic
   * space only (`acousticSpace.ts`): never spatialized. INFERRED: the game sets the first-person
   * shot's space from the shooter's (the listener's) position.
   */
  spaceAt?: { x: number; y: number; z?: number }
  /**
   * A shot's Sound Tails take (`gameShotSound.ts`, footsteps.json 22): the `stai` entry indexes
   * that name it. It plays only when the LISTENER's acoustic space at its start picks one of them
   * (`layeredSound.ts`'s `staiTailPlaysFor`). Absent: not a tail, always plays.
   */
  stai?: number[]
  /**
   * The followed player's own shot: the rounds left in the weapon's magazine AFTER this shot
   * (`magazineAtReload` at the shot's time), the value its first-person layers' `weapon_clipcount`
   * curves are read at (`gameShotSound.ts`). Absent when the film does not say. INFERRED: rounds
   * left after the shot; the data does not settle before or after.
   */
  mag?: number
  /**
   * THE GAME'S DISTANCE FALLOFF of this sound (`SoundFalloff`, read from the Wwise attenuation
   * its node chain names): when present, the level by distance follows it, cut at its end,
   * instead of the generic 1/d (`spatialOf`).
   */
  falloff?: SoundFalloff
  /**
   * THE GAME'S PER-SOUND CUT (`FootstepManifest.maxRadius`, the sound tag's `snd!` +0x1c): beyond
   * it the sound is not heard at all, whatever `falloff` says (`spatialOf`/`placeOf`, applied the
   * same way at the page and in the film export's offline mix). Absent = no cap of its own, the
   * falloff decides alone.
   */
  maxRadius?: number
  /**
   * The game's own reverb send of the sound, in dB against its level (`zoneReverb.reverbSendOf`):
   * absent, it feeds the zone reverb at the common level.
   */
  reverbDb?: number
  /**
   * The sound's output bus id (8 hex digits, the take's `bus` in its manifest): where the game's
   * Audio settings walk its bus chain (`gameAudioSettings.ts`). Absent: the sfx chain (INFERRED).
   */
  bus?: string
  /**
   * The take's `height_above_listener` volume curves (footstep manifest 27): the game gates a step's
   * world layer on the source's height minus the listener's, so it is read where the listener is
   * known, at play time (`eventVoices.ts`'s `listenerHeightGain`). Absent: no such gate.
   */
  heightGate?: readonly RtpcVolumeCurve[]
  /** The take's chain positioning (`panLaw.ChainPositioning`, footstep manifest 25); absent: decided by whether it has a place. */
  pos?: ChainPositioning
  /**
   * The weapon key whose RANGED variation this event draws (`WEAPON_SOUND_VARIATIONS`), when its
   * stem is not that key: a layer take of the game's own shot (`gameShotSound.ts`). Absent = the
   * stem itself.
   */
  weapon?: string
  /**
   * A CHARGED SHOT of a weapon that declares one (the Plasma Pistol's overcharge, fire mode 1 of
   * its tag's fire sounds table, version 14 of `footsteps.json`): it plays the weapon's charged
   * shot sound (`shotsCharged`/`shotsChargedFirstPerson`), falling back to the normal shot sound
   * when the weapon has no charged entry (`gameShotSound.ts`). Absent = the normal shot sound.
   */
  charged?: true
  /**
   * A FOOT OR MOVEMENT SOUND (`footstepSound.ts`): at a full voice ceiling it may take only another
   * such sound's slot (`admitVoice`), never a shot's. Absent = any other sound.
   */
  footstep?: true
  /**
   * THE TAIL OF AN AUTOMATIC WEAPON'S FIRE BURST (`fireBurstSound.ts`, `gameShotSound.ts`'s
   * `withGameShotTails`): the game's looping fire sound plays a long "last round" take once the
   * trigger releases, read apart from its per-shot grain takes (`FootstepManifest.shotsTail`,
   * `internal/footstepsounds/shots.go`'s `loopFireSplit`). Absent = a per-shot grain sound (or any
   * other event). A tail marker for a weapon the manifest has no tail for plays nothing: there is
   * no shipped file to fall back to for it.
   */
  tail?: true
  /**
   * A VEHICLE DESTRUCTION MARKER (`vehicleDestructionSound.ts`, `replaySound.ts`): `stem` carries
   * the vehicle's family, not a playable file. `withGameVehicleDestruction`
   * (`useSoundTimeline.ts`, once the extracted vehicle manifest is loaded) replaces it with the
   * game's own layered explosion, or drops it to silence when the install has none. A marker
   * event reaching the page unexpanded (the manifest failed to load) must never play `stem` as a
   * literal file.
   */
  vehicleDestroyed?: true
}

/**
 * SOUND_VARIANTS — the gestures that the game plays by DRAWING a variant, and the EXACT list
 * of their files. It is a MANIFEST just like the tables of `replaySound.ts`: the guardrail
 * `replaySoundAssets.guard.test.ts` replays it against the assets folder, a stem without a file
 * or a file without a stem breaks the test.
 *
 * THE FIRST VARIANT KEEPS THE BARE STEM, and that is not vanity: the existing tables and
 * guardrails already name `grapple_fire`, `repulsor_kill`, `repair_field_activate`. Suffixing
 * the three would have made a cascade renaming without giving anything to the ear.
 *
 * SCOPE: only the gestures of which the render of 2026-08-26 produced several variants enter.
 * A stem absent from this table plays as is — that is the case of all the others, including
 * the seven objective sounds (their events have only one variant per layer).
 */
export const SOUND_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  grapple_fire: ['grapple_fire', 'grapple_fire_v2', 'grapple_fire_v3'],
  repulsor_kill: ['repulsor_kill', 'repulsor_kill_v2', 'repulsor_kill_v3'],
  repair_field_activate: [
    'repair_field_activate',
    'repair_field_activate_v2',
    'repair_field_activate_v3',
  ],
  repair_field_end: ['repair_field_end', 'repair_field_end_v2', 'repair_field_end_v3'],
  // THE THRUSTER (bank `sb_007_abl_evade`, event `307114b6` =
  // `play_007_abl_evade_blast_player`, render of 2026-09-03): "1 layer, 1 of 3", the game
  // draws a variant AT EACH dash. Same shape as the grapple, and for the same reason — it is
  // the same kind of gesture, a single impulse without loop or tail.
  thruster_activate: ['thruster_activate', 'thruster_activate_v2', 'thruster_activate_v3'],
  // THE WORLD TWINS (events.json 30, `equipmentWorldTwin.ts`): another player's gesture plays the
  // `_nonplayer` event, each its own random container's takes; the Threat Sensor's player event too.
  grapple_fire_world: ['grapple_fire_world', 'grapple_fire_world_v2', 'grapple_fire_world_v3'],
  repulsor_kill_world: ['repulsor_kill_world', 'repulsor_kill_world_v2'],
  thruster_activate_world: ['thruster_activate_world', 'thruster_activate_world_v2', 'thruster_activate_world_v3'],
  shroud_deploy_world: ['shroud_deploy_world', 'shroud_deploy_world_v2', 'shroud_deploy_world_v3'],
  sensor_activate_player: ['sensor_activate_player', 'sensor_activate_player_v2', 'sensor_activate_player_v3'],
  // THE CRANE of Oddball (bank `sb_004_mod_mp_oddball`, render of 2026-08-29): four of its
  // gestures are `RandomSequence` with several `.wem`, exactly like the grapple. The game
  // DRAWS a variant at each reading; the replay does too. `objective_skull_spawn` is not in it:
  // its event is "1 layer, 1 sound", a single file.
  objective_skull_despawn: ['objective_skull_despawn', 'objective_skull_despawn_v2'],
  objective_skull_taken: ['objective_skull_taken', 'objective_skull_taken_v2'],
  objective_skull_pickup: ['objective_skull_pickup', 'objective_skull_pickup_v2'],
  objective_skull_dropped: [
    'objective_skull_dropped',
    'objective_skull_dropped_v2',
    'objective_skull_dropped_v3',
  ],
  // THE SHOTS OF VEHICLE WEAPONS (lot of 2026-09-04): two takes per weapon, drawn at each
  // shot as the game does. The table lives in `vehicleShotSound.ts` (with the join
  // `Shot.w` -> stem and all the doctrine) and merges here so that `soundEvent` attaches
  // them without any caller changing. Their `_1`/`_2` naming (not `stem`/`_v2`) follows the
  // delivery rule of the vehicles lot; the guardrail recognizes them by their prefix to apply
  // to them the duration rule of WEAPONS (1.2 s), not of equipment.
  ...VEHICLE_SHOT_SOUND_VARIANTS,
  // THE DESTRUCTIONS OF VEHICLES (2026-12-07): no longer a static table here. The game's own
  // layered explosion is read at runtime from the install's extraction
  // (`vehicleDestructionSound.ts`'s `withGameVehicleDestruction`, `useSoundTimeline.ts`), since
  // its stems are discovered per-install, not known at build time like the pack files were.
}

/**
 * soundEvent — the ONLY sound event constructor of the chain: it attaches the variants of
 * the stem when it has them. Going through it everywhere is what guarantees that a gesture
 * with variants cannot be pushed "bare" by a caller who would ignore them.
 */
export function soundEvent(ms: number, stem: string, at?: { x: number; y: number }): ReplaySoundEvent {
  const variants = SOUND_VARIANTS[stem]
  const base = variants ? { ms, stem, variants } : { ms, stem }
  return at ? { ...base, at } : base
}

/**
 * pickVariantStem — THE DRAWING of a variant, at playback. Uniform, like the
 * `RandomSequence` of the game. `rnd` is injectable so that the test is deterministic.
 */
export function pickVariantStem(
  event: Pick<ReplaySoundEvent, 'stem' | 'variants'>,
  rnd: () => number = Math.random,
): string {
  const list = event.variants
  if (!list || list.length === 0) return event.stem
  const i = Math.min(list.length - 1, Math.max(0, Math.floor(rnd() * list.length)))
  return list[i] ?? event.stem
}

/** All the playable stems of an event — what the preloading must cover. */
export function stemsOf(event: Pick<ReplaySoundEvent, 'stem' | 'variants'>): readonly string[] {
  return event.variants && event.variants.length > 0 ? event.variants : [event.stem]
}
