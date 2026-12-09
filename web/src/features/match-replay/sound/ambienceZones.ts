// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ambienceZones.ts — THE MAP'S ACOUSTIC ZONES: ground polygons, each extruded from a floor up to
 * a ceiling, each bound to a looping bed ("room tone") the game authored for that place.
 *
 * WHERE THEY COME FROM: the server (`internal/ambience`) extracts, per map, one loop per acoustic
 * zone and serves the whole layout of a match as JSON (`/api/matches/<id>/ambience.json`); the
 * loops themselves are separate files served on demand. Zones OVERLAP: a huge fallback zone covers
 * the whole world and the rooms sit inside the bigger areas.
 *
 * THE RULE (`ambienceLoopAt`): the zone that CONTAINS the listener and has the SMALLEST volume
 * (polygon area x height) wins; when no zone contains it, or there is no listener (2D view), the
 * `fallback` loop sounds. This is the same smallest-area lookup the HUD uses for its place names
 * (`mapCallouts.calloutAt`); `inPolygon` is imported, not copied.
 */
import { inPolygon } from '../model/mapCallouts'

/** One acoustic zone as the server's layout JSON says it. `loop` is empty for a zone with no bed
 * (a reverb-only room); `reverb` names its sound environment, a key of the layout's `reverbs`. */
export interface AmbienceZone {
  zone: number
  loop: string
  reverb?: string
  floor: number
  height: number
  points: [number, number][]
  /** The zone's local priority (level record +0xf8, `internal/ambience/level.go`); absent in
   * layouts extracted before manifest version 6. */
  priority?: number
  /** The zone's type flags (+0x0a: 1 propagate, 2 transparent, 4 override, 8 remove voxels). */
  type?: number
}

/** One sound environment's impulse response: its file and the game's wet level (dB). */
export interface AmbienceReverb {
  file: string
  wetDb: number
  /** The reverb's aux bus chain to the master, dB (ambience 12, `Reverb.ReturnDB`); absent when unread. */
  returnDb?: number
  durationMs?: number
}

/** The layout served at `/api/matches/<id>/ambience.json`. */
export interface AmbienceLayout {
  fallback: string
  files: Record<string, string>
  gains?: Record<string, number>
  /** Each loop's bus path dB (`masterBus.busPathDb`), for the loops whose path reaches the master. */
  buses?: Record<string, number>
  /** Each loop's output bus id (ambience manifest 7), for the game's Audio settings. */
  busIds?: Record<string, string>
  /** Each loop's zone reverb send, dB (ambience 12, `zoneReverb.reverbSendOf`): present only when its
   * chain uses the game-defined aux sends; absent = dry. */
  sends?: Record<string, number>
  zones: AmbienceZone[]
  reverbs?: Record<string, AmbienceReverb>
  fallbackReverb?: string
  /**
   * A Forge variant's Base Air Sweetener: a loop (a key of `files`) the game layers over the bed
   * everywhere (ambience manifest 8). Empty or absent when none. Played by `ambienceBed.ts`.
   */
  sweetener?: string
  /** A Forge variant's mix state pick (name StringID, 8 hex digits); exported only, its effect is not decoded. */
  mixState?: string
  /**
   * A Forge variant's placed objects whose effect starts a looping sound (ambience manifest 10,
   * `internal/ambience/forge_fx.go`): each plays its loop (a key of `files`) at its position
   * (Halo axes, world units), already filtered to the match's mode by the server.
   */
  emitters?: AmbienceEmitter[]
  /** Each emitter loop's distance falloff: volume and its LPF/HPF curves (`soundtags.Falloff`). */
  falloffs?: Record<string, AmbienceFalloff>
}

/** One placed looping-sound object. */
export interface AmbienceEmitter {
  object: number
  loop: string
  position: [number, number, number]
  /** A map's scenario point emitter (ambience manifest 14); `object` is then its row in the level's table. */
  scenario?: boolean
}

/** A loop's distance falloff, the event sounds' curve form (`SoundFalloff`). */
export interface AmbienceFalloff {
  volume: Array<[number, number, number]>
  /** The dry curve's scaling when not 2, and the game aux send curve with its scaling (ambience 12). */
  volumeScaling?: number
  gameAux?: Array<[number, number, number]>
  gameAuxScaling?: number
  lowPass?: Array<[number, number, number]>
  highPass?: Array<[number, number, number]>
}

/** A zone prepared for many lookups: volume, XY box and the polygon to test. */
interface PreparedAmbienceZone {
  loop: string
  volume: number
  priority: number
  floor: number
  top: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  points: readonly (readonly [number, number])[]
}

/** The layout ready for per-frame lookups. */
export interface PreparedAmbience {
  fallback: string
  zones: PreparedAmbienceZone[]
  /** True when the lookup ranks by the zones' priority (every kept zone carries one). */
  ranked: boolean
}

/** prepareAmbienceZones precomputes each zone's volume and XY box; broken zones are dropped
 * (fewer than 3 points, no height, a loop with no served file). The beds keep the smallest-zone
 * rule: the priority ranking below is settled for the sound environment only. */
export function prepareAmbienceZones(layout: AmbienceLayout): PreparedAmbience {
  return prepareZones(layout.fallback, layout.zones, (z) => (layout.files[z.loop] !== undefined ? z.loop : null), false)
}

/**
 * prepareReverbZones — the same lookup keyed by sound environment, RANKED BY PRIORITY:
 * `ambienceLoopAt` on the result answers the environment of the highest-priority containing zone
 * that names one (ties: the smallest), and elsewhere the catch-all, the lowest-priority zone that
 * names one. The game's level record carries a local priority per zone (+0xf8); that the
 * highest wins and that the catch-all is the lowest (-300 on Recharge, Aquarius and Drydock) is
 * INFERRED by the Library from the priorities' spread (2026-12-07), not confirmed against the
 * game. A layout without priorities (extracted before manifest version 6) keeps the old rule: the
 * smallest containing zone, `fallbackReverb` elsewhere (empty when the map names none). Zones whose
 * reverb was not extracted are dropped.
 */
export function prepareReverbZones(layout: AmbienceLayout): PreparedAmbience {
  const reverbs = layout.reverbs ?? {}
  return prepareZones(layout.fallbackReverb ?? '', layout.zones, (z) => (z.reverb && reverbs[z.reverb] ? z.reverb : null), true)
}

/**
 * prepareSpaceZones — `prepareReverbZones` over every zone that names a sound environment, whether
 * or not its impulse response was extracted: the environment also names the zone's acoustic space
 * (`acousticSpace.ts`), which needs no file.
 */
export function prepareSpaceZones(layout: AmbienceLayout): PreparedAmbience {
  return prepareZones(layout.fallbackReverb ?? '', layout.zones, (z) => z.reverb || null, true)
}

function prepareZones(fallback: string, all: AmbienceZone[], keyOf: (z: AmbienceZone) => string | null, byPriority: boolean): PreparedAmbience {
  const zones = all
    .filter((z) => z.points.length >= 3 && z.height > 0 && keyOf(z) !== null)
    .map((z) => {
      let area = 0
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const p = z.points
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        area += p[j][0] * p[i][1] - p[i][0] * p[j][1]
        minX = Math.min(minX, p[i][0])
        maxX = Math.max(maxX, p[i][0])
        minY = Math.min(minY, p[i][1])
        maxY = Math.max(maxY, p[i][1])
      }
      return {
        loop: keyOf(z) as string,
        volume: (Math.abs(area) / 2) * z.height,
        priority: z.priority ?? NaN,
        floor: z.floor,
        top: z.floor + z.height,
        minX,
        maxX,
        minY,
        maxY,
        points: p,
      }
    })
  const ranked = byPriority && zones.length > 0 && zones.every((z) => Number.isFinite(z.priority))
  if (ranked) {
    // The catch-all: the lowest priority; among equals, the largest volume.
    let catchAll = zones[0]
    for (const z of zones) {
      if (z.priority < catchAll.priority || (z.priority === catchAll.priority && z.volume > catchAll.volume)) catchAll = z
    }
    fallback = catchAll.loop
  }
  return { fallback, zones, ranked }
}

/**
 * ambienceLoopAt — the loop to play at a position: among the containing zones, the one with the
 * highest priority when the layout is ranked, else (and on equal priority) the one with the
 * smallest volume; the fallback when none contains it or the listener is absent. Without a z, only
 * XY is tested.
 */
export function ambienceLoopAt(prepared: PreparedAmbience, pos: { x: number; y: number; z?: number } | null): string {
  if (!pos) return prepared.fallback
  let best: PreparedAmbienceZone | null = null
  for (const z of prepared.zones) {
    if (pos.x < z.minX || pos.x > z.maxX || pos.y < z.minY || pos.y > z.maxY) continue
    if (pos.z !== undefined && (pos.z < z.floor || pos.z > z.top)) continue
    if (!inPolygon(z.points, pos.x, pos.y)) continue
    if (!best) best = z
    else if (prepared.ranked && z.priority !== best.priority) {
      if (z.priority > best.priority) best = z
    } else if (z.volume < best.volume) best = z
  }
  return best ? best.loop : prepared.fallback
}
