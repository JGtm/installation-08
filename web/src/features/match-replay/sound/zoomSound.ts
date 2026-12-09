// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * zoomSound.ts — THE SCOPE-IN AND SCOPE-OUT SOUNDS, the followed player's own.
 *
 * THE SOURCE IS THE WEAPON'S SIGHT: every sight (`west`) names, per zoom level, a `zoom in sound`
 * and a `zoom out sound` in its `weapon zoom/zoom[]` records (+0x10, +0x2c; infinite-library
 * docs/research/scope-zoom.md "Zoom sounds", CONFIRMED). The extraction writes them per weapon tag
 * into `reloads.json` `zoom` (manifest v10, `internal/reloadsounds/zoom.go`): the S7 has its own
 * zoom-in per level (5x, 10x) and one zoom-out; the BR75, the Bandits and most other sights share
 * one pair. Each sound plays at the level its Wwise chain sets (gain plus bus path) and after its
 * chain's start delay, as the hit sounds do.
 *
 * WHEN: the zoom signal is the film's per-point scope level (`Point.s`, 0 or absent at the hip, 1,
 * 2), read with the same age rule the first-person scope overlay draws (`scopeLevelChanges`,
 * `scopeLogic.ts`). A rise of the level (0 to 1, 0 to 2, 1 to 2) plays the entered level's zoom-in
 * sound; a return to 0 plays the left level's zoom-out sound. A fall from 2 to 1 plays nothing (the
 * sight names no sound for it). A level the life starts with (a film opening on a zoomed player)
 * plays nothing. The weapon is the one in his hand at the change (the frame before it for a
 * zoom-out: the weapon whose sight was up).
 *
 * WHO: the followed player only, without a place (his own first-person sound). INFERRED: the
 * sight's zoom sounds are the scoping player's own; the films record the scope level for the
 * recording player alone in the matches checked, so other players have no zoom signal anyway.
 */
import { frameToMs, trackWindow } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { scopeLevelChanges } from '../model/scopeLogic'
import { weaponInHand } from '../model/weaponInHand'
import { busPathDb } from './masterBus'
import { takeStem, weaponTagOf } from './reloadManifest'
import { trackIdentity } from './reloadSound'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** One take of a zoom sound in the manifest (`reloadsounds.HitTake`). */
interface ZoomTakeManifest {
  file: string
  delayMs?: number
  gainDb?: number
  busDb?: number
  bus?: string
  reverbDb?: number
}

/** One zoom sound as the track plays it: its stems, its game level, its start delay. */
export interface ZoomSound {
  stems: readonly string[]
  gainDb: number
  delayMs: number
  bus?: string
  reverbDb?: number
}

/** One weapon's zoom sounds by level (index = level - 1); a level whose sight names none is undefined. */
export interface WeaponZoomSounds {
  in: readonly (ZoomSound | undefined)[]
  out: readonly (ZoomSound | undefined)[]
}

/** The zoom sounds by weapon tag. */
export type ZoomLibrary = ReadonlyMap<string, WeaponZoomSounds>

/** soundOf: one manifest take list as a zoom sound, its level, bus and delay its first take's. */
function soundOf(list: unknown): ZoomSound | undefined {
  if (!Array.isArray(list) || list.length === 0) return undefined
  const takes = list.filter((t): t is ZoomTakeManifest => !!t && typeof (t as ZoomTakeManifest).file === 'string')
  if (takes.length === 0) return undefined
  const first = takes[0]
  return {
    stems: takes.map((t) => takeStem(t.file)),
    gainDb: (typeof first.gainDb === 'number' ? first.gainDb : 0) + busPathDb(first.busDb),
    delayMs: typeof first.delayMs === 'number' ? first.delayMs : 0,
    ...(typeof first.bus === 'string' ? { bus: first.bus } : {}),
    ...(typeof first.reverbDb === 'number' ? { reverbDb: first.reverbDb } : {}),
  }
}

/**
 * zoomLibrary builds the track's zoom sounds for the given weapon tags from the manifest's `zoom`
 * (v10). A manifest without it (older) or a malformed entry gives no zoom sound for that weapon.
 */
export function zoomLibrary(manifest: object, tags: Iterable<string>): ZoomLibrary {
  const out = new Map<string, WeaponZoomSounds>()
  // `parseReloadManifest` passes the manifest's other fields through untouched, `zoom` among them.
  const zoom = (manifest as { zoom?: unknown }).zoom
  if (!zoom || typeof zoom !== 'object') return out
  for (const tag of tags) {
    const levels = (zoom as Record<string, { levels?: unknown }>)[tag]?.levels
    if (!Array.isArray(levels)) continue
    const w: WeaponZoomSounds = {
      in: levels.map((l) => soundOf((l as { in?: unknown } | null)?.in)),
      out: levels.map((l) => soundOf((l as { out?: unknown } | null)?.out)),
    }
    if (w.in.some(Boolean) || w.out.some(Boolean)) out.set(tag, w)
  }
  return out
}

/** zoomSoundEvents — the followed player's scope-in and scope-out sounds, for the weapons the library has them for. */
export function zoomSoundEvents(doc: ReplayDocumentReady, library: ZoomLibrary | undefined, followed: string | null): ReplaySoundEvent[] {
  if (!library || library.size === 0 || followed === null) return []
  const out: ReplaySoundEvent[] = []
  for (const track of doc.tracks) {
    if (trackIdentity(doc, track.slot) !== followed || track.points.length === 0) continue
    const { start, end } = trackWindow(track)
    for (const c of scopeLevelChanges(doc, track.points, start, end)) {
      const zoomIn = c.to > c.from
      if (!zoomIn && c.to !== 0) continue // 10x back to 5x: the sight names no sound for it
      const held = weaponInHand(doc, track.slot, zoomIn ? c.t : c.t - 1)
      const w = held ? library.get(weaponTagOf(held.id) ?? '') : undefined
      const s = zoomIn ? w?.in[c.to - 1] : w?.out[c.from - 1]
      if (!s || s.stems.length === 0) continue
      const e: ReplaySoundEvent = {
        ms: frameToMs(c.t, doc) + s.delayMs, stem: s.stems[0], gainDb: s.gainDb,
        ...(s.bus ? { bus: s.bus } : {}), ...(s.reverbDb !== undefined ? { reverbDb: s.reverbDb } : {}),
      }
      if (s.stems.length > 1) e.variants = s.stems
      out.push(e)
    }
  }
  return out.sort((a, b) => a.ms - b.ms)
}
