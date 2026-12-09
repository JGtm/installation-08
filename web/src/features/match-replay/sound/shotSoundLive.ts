// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shotSoundLive.ts — the sound timeline's shot loop (one event per published shot that is not a
 * burst follower, `buildSoundTimeline`) for a document that grows (a live match): only the shots a
 * change can move are read again, and the sorted list equals the whole loop's stable sort
 * (shotSoundLive.test.ts checks the whole timeline against `buildSoundTimeline` without it).
 *
 * A shot is read again when it is appended, or, with a followed player, when its slot is a touched
 * track's (old or new version) and its frame falls in that track's window (its "own" test reads the
 * life of its slot at its frame). Appended events are merged into the previous sorted list when no
 * earlier event was read again; otherwise the list is sorted again.
 * WHOLE (the reason each time): no previous state, another match, another followed player, another
 * frame interval (every time moves), another weapon or vehicle weapon registry (every stem), a
 * replaced or shrunk shot array, or an appended shot before the last frame already walked (the burst
 * followers walk the shots in time order).
 */
import { changedIndexes } from '../../../lib/replay/docChange'
import type { DocChange } from '../../../lib/replay/docChange'
import { trackWindow } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { buildLivesBySlot } from '../model/livesPosition'
import { scanBurstFollowers, type BurstFollowerOpen } from './burstRecordingSound'
import { mergeSoundEvents, shotSoundEventOf } from './replaySound'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** What `shotSoundEventsLive` keeps between two documents of one live match. */
export interface ShotSoundLiveState {
  doc: ReplayDocumentReady
  followed: string | null
  /** One entry per published shot, null when it is a burst follower or has no sound. */
  perShot: (ReplaySoundEvent | null)[]
  followers: Set<number>
  open: BurstFollowerOpen
  /** The last shot frame the burst follower walk reached. */
  maxT: number
  /** The answer: the shot loop's events, stably sorted by time. */
  sorted: ReplaySoundEvent[]
}

const byMs = (a: ReplaySoundEvent, b: ReplaySoundEvent) => a.ms - b.ms

export function shotSoundEventsLive(
  prev: ShotSoundLiveState | null,
  doc: ReplayDocumentReady,
  followed: string | null,
  change: DocChange | null = null,
): ShotSoundLiveState {
  if (prev && prev.doc === doc && prev.followed === followed) return prev
  const p = prev?.doc
  if (
    !prev ||
    !p ||
    prev.followed !== followed ||
    p.matchId !== doc.matchId ||
    p.frameIntervalMs !== doc.frameIntervalMs ||
    p.weaponLabels !== doc.weaponLabels ||
    p.vehicleWeapons !== doc.vehicleWeapons
  ) {
    return whole(doc, followed)
  }
  const shots = changedIndexes(p.shots, doc.shots, change?.arrays.shots)
  const tracks = changedIndexes(p.tracks, doc.tracks, change?.arrays.tracks)
  if (!shots || !tracks || shots.replaced.length > 0) return whole(doc, followed)
  for (let i = shots.appendedFrom; i < doc.shots.length; i++) if (doc.shots[i].t < prev.maxT) return whole(doc, followed)

  // The burst followers: the walk resumes on the appended shots (copies, the previous state stays).
  const open: BurstFollowerOpen = new Map([...prev.open].map(([k, v]) => [k, { ...v }]))
  const followers = new Set(prev.followers)
  const appended: number[] = []
  for (let i = shots.appendedFrom; i < doc.shots.length; i++) appended.push(i)
  scanBurstFollowers(doc.shots, (w) => (w ? doc.weaponLabels?.[w]?.key : undefined), appended.slice(), open, followers)
  let maxT = prev.maxT
  for (const i of appended) maxT = Math.max(maxT, doc.shots[i].t)

  const lives = buildLivesBySlot(doc.tracks)
  const perShot = prev.perShot.slice()
  const read = (i: number) => (followers.has(i) ? null : shotSoundEventOf(doc, lives, followed, doc.shots[i]))
  // Only the followed player's "own" test reads the tracks: without one, no earlier shot moves.
  let earlierMoved = false
  if (followed !== null) {
    const windows = new Map<number, [number, number][]>()
    const add = (t: ReplayDocumentReady['tracks'][number] | undefined) => {
      if (!t) return
      const w = trackWindow(t)
      const list = windows.get(t.slot)
      if (list) list.push([w.start, w.end])
      else windows.set(t.slot, [[w.start, w.end]])
    }
    for (const i of tracks.replaced) {
      add(p.tracks[i])
      add(doc.tracks[i])
    }
    for (let i = tracks.appendedFrom; i < doc.tracks.length; i++) add(doc.tracks[i])
    if (windows.size > 0) {
      for (let i = 0; i < shots.appendedFrom; i++) {
        const s = doc.shots[i]
        if (!(windows.get(s.slot)?.some(([a, b]) => s.t >= a && s.t <= b) ?? false)) continue
        const before = perShot[i]
        const after = read(i)
        perShot[i] = after
        if (!sameEvent(before, after)) earlierMoved = true
      }
    }
  }
  const fresh: ReplaySoundEvent[] = []
  for (const i of appended) {
    const ev = read(i)
    perShot[i] = ev
    if (ev) fresh.push(ev)
  }
  const sorted = earlierMoved ? sortedOf(perShot) : mergeSoundEvents(prev.sorted, fresh.sort(byMs))
  return { doc, followed, perShot, followers, open, maxT, sorted }
}

function whole(doc: ReplayDocumentReady, followed: string | null): ShotSoundLiveState {
  const open: BurstFollowerOpen = new Map()
  const followers = new Set<number>()
  scanBurstFollowers(doc.shots, (w) => (w ? doc.weaponLabels?.[w]?.key : undefined), doc.shots.map((_, i) => i), open, followers)
  const lives = buildLivesBySlot(doc.tracks)
  const perShot = doc.shots.map((s, i) => (followers.has(i) ? null : shotSoundEventOf(doc, lives, followed, s)))
  let maxT = -Infinity
  for (const s of doc.shots) maxT = Math.max(maxT, s.t)
  return { doc, followed, perShot, followers, open, maxT, sorted: sortedOf(perShot) }
}

function sortedOf(perShot: readonly (ReplaySoundEvent | null)[]): ReplaySoundEvent[] {
  const out: ReplaySoundEvent[] = []
  for (const e of perShot) if (e) out.push(e)
  return out.sort(byMs)
}

/** Two shot events alike (the fields `shotSoundEventOf` sets): an unchanged one keeps its place. */
function sameEvent(a: ReplaySoundEvent | null, b: ReplaySoundEvent | null): boolean {
  if (a === null || b === null) return a === b
  return a.ms === b.ms && a.stem === b.stem && a.gainDb === b.gainDb && a.at?.x === b.at?.x && a.at?.y === b.at?.y && a.spaceAt?.x === b.spaceAt?.x && a.spaceAt?.y === b.spaceAt?.y
}
