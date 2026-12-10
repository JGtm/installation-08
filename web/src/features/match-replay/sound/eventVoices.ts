// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * eventVoices.ts — WHAT ONE EVENT OF THE TRACK PLAYS, voice by voice, for the live player
 * (`useReplaySound.ts`'s beat) and the film export (`replayAudioMix.planAudioMix`) alike.
 *
 * The export used to re-implement the live expansion and drifted from it: it played no event layer,
 * no per-layer falloff, filter or take normalization, and picked a shot's Sound Tails from entry 0
 * whatever the listener's zone. Both now call these two functions, so a change to how an event
 * becomes voices reaches the exported film with no second copy to update.
 *
 * - `eventTailPlays`: a shot's Sound Tails take plays only for the LISTENER's acoustic space
 *   (`layeredSound.staiTailPlaysFor`).
 * - `eventVoices`: a layered stem (`layeredSound.ts`) is one voice per layer that plays in its
 *   space (a blast's tail layers in the listener's), at that layer's own falloff, its picked take's
 *   gain plus the layer trim (`filmMixTrims.ts`), its bus, its reverb send and its filter curves; a
 *   plain stem is one voice at the event's own place, bus, send and chain positioning.
 *
 * The only thing a caller chooses is `random`, the take pick's generator: the live player draws
 * fresh (`Math.random`), the export passes its event-seeded generator so two exports sound the same.
 */
import type { SpaceLookup } from './acousticSpace'
import { filmMixTrimDb } from './filmMixTrims'
import { layerPlaceOf, layerPlaysIn, pickLayerTake, staiTailPlaysFor, type SoundLayer } from './layeredSound'
import { hasFilterCurves, listenerDistance, type VoiceFilterCurves } from './layerFilters'
import type { ChainPositioning } from './panLaw'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { placeOf, type SoundListener, type SoundPlacement, type SoundSource } from './soundSpatial'
import type { SoundDraw } from './weaponSoundLogic'
import { HEIGHT_ABOVE_LISTENER_ID, rtpcVolumeGain } from './wwiseMath'

/** One voice an event plays. */
export interface EventVoice {
  /** A layer's picked take URL; absent: the event's own file (its stem). */
  url?: string
  /** The voice's draw: the event's variation and gain, plus the layer's take gain and trim. */
  draw: SoundDraw
  place?: SoundPlacement
  /** Its start after the event's moment, ms (a layer's offset inside the gesture). */
  offsetMs: number
  reverbDb?: number
  bus?: string
  /** Its own LPF/HPF curves over distance, the source they are read from, and the distance now. */
  filters?: { curves: VoiceFilterCurves; at: SoundSource; distance: number }
  /** The chain's positioning (a plain stem's `pos`); a layer has none. */
  pos?: ChainPositioning
}

/** What the expansion reads around the event: who listens, the zone lookup and the layered stems. */
export interface EventVoiceScene {
  listener: SoundListener | null
  spaceOf: SpaceLookup | null
  layers: ReadonlyMap<string, readonly SoundLayer[]> | undefined
  /** The take pick's generator (default `Math.random`). */
  random?: () => number
}

/** eventTailPlays — false for a shot's Sound Tails take that does not name the listener's space. */
export function eventTailPlays(e: Pick<ReplaySoundEvent, 'stai'>, scene: Pick<EventVoiceScene, 'listener' | 'spaceOf'>): boolean {
  return !e.stai || staiTailPlaysFor(e.stai, scene.spaceOf?.(scene.listener) ?? null)
}

/**
 * listenerHeightGain — the linear gain of an event's `height_above_listener` gate (a step's world
 * layer, footstep manifest 27) at the source's height minus the listener's, in world units
 * (INFERRED: the engine hands Wwise world units, as for distance). 1 without a gate, or when either
 * height is unknown (no guess).
 */
export function listenerHeightGain(e: Pick<ReplaySoundEvent, 'heightGate' | 'at'>, listener: SoundListener | null): number {
  if (!e.heightGate || e.at?.z === undefined || listener?.z === undefined) return 1
  return rtpcVolumeGain(e.heightGate, { [HEIGHT_ABOVE_LISTENER_ID]: e.at.z - listener.z })
}

/**
 * eventVoices — the voices of one event whose variant `stem` is already drawn, at `draw`. A layer
 * silent at the listener's distance on both its dry and its game aux curve is left out (it takes
 * no voice), as is a layer whose space branch is not the one playing.
 */
export function eventVoices(e: ReplaySoundEvent, stem: string, draw: SoundDraw, scene: EventVoiceScene): EventVoice[] {
  const layers = scene.layers?.get(stem)
  if (!layers) {
    const gate = listenerHeightGain(e, scene.listener)
    if (gate <= 0) return []
    const gated = gate === 1 ? draw : { ...draw, gainDb: draw.gainDb + 20 * Math.log10(gate) }
    return [{ draw: gated, place: placeOf(scene.listener, e), offsetMs: 0, reverbDb: e.reverbDb, bus: e.bus, ...(e.pos ? { pos: e.pos } : {}) }]
  }
  const { listener, spaceOf } = scene
  // A spaced layer (an acoustic_space_type branch) plays only in its space: the sound's place, or
  // the own sound's `spaceAt` (INFERRED: a grenade's space is its detonation point's zone).
  const space = layers.some((l) => l.space) ? (spaceOf?.(e.at ?? e.spaceAt) ?? null) : null
  // A Sound Tails layer picks its entry from the LISTENER's acoustic space, not the blast's
  // (CONFIRMED, the game exe: the stai index is the listener environment's `snde` +0x18 index).
  const listenerSpace = layers.some((l) => l.tail) ? (spaceOf?.(listener) ?? null) : null
  const out: EventVoice[] = []
  for (const layer of layers) {
    if (!layerPlaysIn(layer, layers, layer.tail ? listenerSpace : space)) continue
    // Each layer at its OWN falloff: silent at the listener's distance, it is not played, unless
    // its reverb send is alive there (its game aux curve still sounds).
    const place = layerPlaceOf(listener, e, layer)
    const reverbDb = layer.reverbDb ?? e.reverbDb
    if (place && place.gain <= 0 && (reverbDb === undefined || (place.aux ?? 1) <= 0)) continue
    // A by-ear mix trim, NOT game data (`filmMixTrims.ts`): applied here, the same for both paths.
    const trimDb = filmMixTrimDb({ at: 'layer', stem, durationMs: layer.durationMs })
    const filters = listener && e.at && hasFilterCurves(layer)
      ? { curves: layer, at: e.at, distance: listenerDistance(listener, e.at) }
      : undefined
    const take = pickLayerTake(layer, scene.random)
    out.push({
      url: take.url,
      draw: { ...draw, gainDb: draw.gainDb + take.gainDb + trimDb },
      ...(place ? { place } : {}),
      offsetMs: layer.offsetMs,
      ...(reverbDb !== undefined ? { reverbDb } : {}),
      ...((layer.bus ?? e.bus) ? { bus: layer.bus ?? e.bus } : {}),
      ...(filters ? { filters } : {}),
    })
  }
  return out
}
