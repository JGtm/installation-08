// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footstepSound.ts — WHEN A FOOT STEP SOUNDS, FROM THE FILM'S OWN MOTION.
 *
 * THE SOURCE IS THE TRACK ITSELF: a player's positions per frame give a horizontal ground speed,
 * and the film's movement stances and jump actions give the two states the speed cannot, the AIR
 * (a jump, or a walk-off fall read from the heights) and the SLIDE (`slide`). No foot step sound is invented: an event is emitted only where the film
 * puts the player on the ground and moving, at the cadence of the game's locomotion animation for
 * the player's gait (two steps per authored cycle, `STEP_INTERVAL_MS`). The take is drawn deterministically at construction — seeded by the
 * event's time and the player's xuid — so the live player and the export draw the SAME file.
 *
 * WHAT IS MEASURED AND WHAT IS NOT. The film publishes a position, a frame interval, and the
 * stances; it does NOT publish a foot fall rate nor a per-frame surface. The cadence comes from
 * the animations' authored cycle lengths (CONFIRMED) with evenly spaced feet (INFERRED), and the surface is a parameter the caller fixes ("default" until a later task picks it per
 * material). The constants name their kind of authority in a comment.
 */
import { changedIndexes } from '../../../lib/replay/docChange'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { botKey } from '../../../lib/replay/rosterLogic'
import { covers } from '../model/replaySpans'
import { actionsBySlot, fallsOf, jumpFromAction } from '../scene3d/filmActions3d'
import { GAIT_WINDOW } from '../scene3d/gait3d'
import { buildTracks3d } from '../scene3d/tracks3d'
import { falloffOf, layersOf, type FootstepEntry, type FootstepManifest } from './footstepManifest'
import { busPathDb } from './masterBus'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** The gaits a ground step takes on (`shuffle` is the crouch walk, the game's own action name). */
export type FootstepGait = 'walk' | 'run' | 'sprint' | 'shuffle'

/** One timed foot sound, before the take is drawn. */
export interface FootstepTimedEvent {
  timeMs: number
  kind: 'step' | 'slide' | 'land' | 'jump'
  action: string
  xuid: string
  position: { x: number; y: number; z?: number }
}

/** What the pure function reads for one player. */
export interface FootstepInput {
  points: ReadonlyArray<{ t: number; x: number; y: number; z?: number }>
  stances: ReadonlyArray<{ kind: string; t0: number; t1: number }>
  frameIntervalMs: number
  xuid: string
  surface: string
}

// -- SPEED THRESHOLDS, in world units per second (the film's positions are world units, 1 u =
//    3.048 m). MEASURED on a 4v4 film (05dfe4e9, 111k frame-to-frame speeds): the horizontal speed
//    peaks at 2.0-2.5 u/s (running) and 2.75-3.25 u/s (sprinting), with a shoulder at 1.5-1.75 u/s
//    (crouching, strafing). The thresholds sit between the peaks; the game picks the gait from its
//    animation, which the film does not publish. --
const RUN_MIN_SPEED = 1.8
const SPRINT_MIN_SPEED = 2.7
// Below this horizontal speed a step is not heard (a shuffle, a slide in place). ESTIMATED.
const MIN_STEP_SPEED = 0.5

// -- THE CADENCE: TIME BETWEEN TWO FOOT STEPS, from the game's locomotion animations. The game
//    sounds a step on each left- and right-foot frame event of the movement animation it plays,
//    two per authored cycle. Cycle lengths CONFIRMED (Library sound audit item 4, animation set
//    000033ce at 30 fps): run 22 frames, walk 26, sprint 17, crouch walk 28. The steps are spaced
//    evenly, half a cycle apart: INFERRED until the loops' foot-event frames are decoded (audit
//    UNRESOLVED 4). The interval is not scaled by speed: the game plays its loops at their authored
//    rate. (The viewer's body animation advances its phase by ground distance over the clip's
//    stride, `motion3d.phaseOf`, from the runtime-loaded Spartan clips the sound timeline does not
//    have; at a clip's own speed both give the same cadence.) --
const ANIMATION_FPS = 30
const STEPS_PER_CYCLE = 2
const CYCLE_FRAMES: Record<FootstepGait, number> = { run: 22, walk: 26, sprint: 17, shuffle: 28 }
export const STEP_INTERVAL_MS: Readonly<Record<FootstepGait, number>> = {
  run: (CYCLE_FRAMES.run / ANIMATION_FPS / STEPS_PER_CYCLE) * 1000, // 366.7 ms
  walk: (CYCLE_FRAMES.walk / ANIMATION_FPS / STEPS_PER_CYCLE) * 1000, // 433.3 ms
  sprint: (CYCLE_FRAMES.sprint / ANIMATION_FPS / STEPS_PER_CYCLE) * 1000, // 283.3 ms
  shuffle: (CYCLE_FRAMES.shuffle / ANIMATION_FPS / STEPS_PER_CYCLE) * 1000, // 466.7 ms
}
// -- THE FIRST STEP after a start from standing, a landing or a slide's end comes this fraction of
//    the gait's interval after the player starts moving on the ground, not a whole interval late.
//    INFERRED: the game's loop starts at its entry transition's own foot event, which is not
//    decoded; a quarter interval (about 90 ms running) puts the first foot down promptly. --
export const FIRST_STEP_FRACTION = 0.25
// -- THE SLIDE plays two sounds, both at its start: the slide_into and the slide_outof. The game's
//    slide_outof event resolves to the surface's own slide takes (its 39 takes are exactly the 13
//    surfaces' 3 slide takes, checked 2026-11-19 against footsteps.json; the switch on the surface
//    is INFERRED), and its plain slide event is an empty no-op (`internal/footstepsounds/tags.go`).
//    Those takes are the slide itself: an impact in the first 100 ms (-7 dB RMS), then a scrape held
//    near -20 dB for 0.9 s (default take foot_0fd977ef, 1.13 s, read 2026-11-30), about a slide's
//    length (film 2b58d3c0: slides of 0.5 to 0.7 s). Played at the slide's end they were heard
//    after the slide (Jordan, 2026-11-30), so the name reads as "slide out of a sprint". Each slide
//    plays them once: an earlier scrape per world unit was heard twice (1854 slides, six matches). --
// -- THE SLIDE_INTO's MOMENT: the game's sprint-to-slide transition plays the slide_into at its
//    frame 9, 300 ms after the transition starts (Library sound audit item 5, frames CONFIRMED; that
//    the film's slide stance starts with that transition is INFERRED). The slide_outof stays at the
//    slide's start: the audit puts it at frame 22 of the slide-to-crouch exit, but the Library
//    reads it as stop-only while I08 resolves it to the surface scrapes, an open conflict. --
export const SLIDE_INTO_DELAY_MS = 300

// -- LANDING FALL HEIGHTS (world units). ESTIMATED: a fall beyond LAND_SOFT plays the soft
//    landing, beyond LAND_HARD the hard one. A track without Z never reaches here, so a landing is
//    only ever detected where the film carries a vertical axis. --
const LAND_SOFT = 0.4
const LAND_HARD = 1.8

// -- THE LEVEL OF A TAKE WITHOUT ITS OWN (a manifest older than version 3, which did not carry the
//    game's authored volumes). A placement choice, not a measurement. Version 3 takes play at the
//    volume the game's mix hierarchy authors for them (walk -29 dB, run -11 and -20 dB, sprint
//    -9.5 and -14 dB, slides -7 dB). --
export const FOOTSTEP_GAIN_DB = -3

/**
 * gaitOf — the gait at a frame, decided as the viewer picks the body's locomotion clip
 * (`clipSelect3d.locomotion`): the film's crouch stance first (the crouch walk), then its sprint
 * stance, then walk or run by speed. A player whose film carries no sprint stance at all falls
 * back to sprint by speed, so films without the stance still sprint.
 */
function gaitOf(speed: number, crouched: boolean, sprinting: boolean, sprintBySpeed: boolean): FootstepGait {
  if (crouched) return 'shuffle'
  if (sprinting || (sprintBySpeed && speed >= SPRINT_MIN_SPEED)) return 'sprint'
  if (speed >= RUN_MIN_SPEED) return 'run'
  return 'walk'
}

/** at — a track point as a sound's place: x, y, and z when the film carries it. */
function at(p: { x: number; y: number; z?: number }): FootstepTimedEvent['position'] {
  return p.z === undefined ? { x: p.x, y: p.y } : { x: p.x, y: p.y, z: p.z }
}

/** between — the place a fraction `u` of the way from track point `a` to `b`. */
function between(a: { x: number; y: number; z?: number }, b: { x: number; y: number; z?: number }, u: number): FootstepTimedEvent['position'] {
  const x = a.x + (b.x - a.x) * u
  const y = a.y + (b.y - a.y) * u
  return a.z === undefined || b.z === undefined ? { x, y } : { x, y, z: a.z + (b.z - a.z) * u }
}

/** coversAny — does any span cover the frame? */
function coversAny(spans: ReadonlyArray<{ t0: number; t1: number }>, frame: number): boolean {
  for (const s of spans) if (covers(s, frame)) return true
  return false
}

/**
 * footstepTimedEvents — the timed foot sounds of one player's track. PURE: same input, same
 * events, no clock, no take, no randomness.
 */
export function footstepTimedEvents(input: FootstepInput): FootstepTimedEvent[] {
  const { points, stances, frameIntervalMs, xuid } = input
  const out: FootstepTimedEvent[] = []
  if (points.length < 2 || frameIntervalMs <= 0) return out

  // In the air: a jump (the decoder's `jumpDerived`, or `jump` from the film's jump actions) or a
  // walk-off `fall`, which lands like a jump but leaves the ground without a jump-up.
  const airborne = stances.filter((s) => s.kind === 'jumpDerived' || s.kind === 'jump' || s.kind === 'fall')
  const falls = stances.filter((s) => s.kind === 'fall')
  const slides = stances.filter((s) => s.kind === 'slide')
  const crouches = stances.filter((s) => s.kind === 'crouch')
  const sprints = stances.filter((s) => s.kind === 'sprint')
  const sprintBySpeed = sprints.length === 0

  // Cumulative ground distance, for the speed over the viewer's gait window (`gait3d.GAIT_WINDOW`):
  // a single jittery frame neither starts nor stops the steps.
  const cum = new Float64Array(points.length)
  for (let i = 1; i < points.length; i++) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  const windowMs = GAIT_WINDOW * 1000
  let back = 0

  let inAir = false
  let peakZ: number | null = null
  let sliding = false
  // The film time of the next foot step, or null when the player is not walking on the ground.
  let nextStepMs: number | null = null

  for (let i = 1; i < points.length; i++) {
    const p = points[i]
    const prev = points[i - 1]
    const dt = (p.t - prev.t) * frameIntervalMs
    if (dt <= 0) continue
    while (back < i - 1 && (p.t - points[back + 1].t) * frameIntervalMs >= windowMs) back++
    const spanMs = (p.t - points[back].t) * frameIntervalMs
    const speed = spanMs > 0 ? (cum[i] - cum[back]) / (spanMs / 1000) : 0
    const air = coversAny(airborne, p.t)
    const slide = coversAny(slides, p.t)
    const timeMs = p.t * frameIntervalMs

    if (air) {
      if (!inAir) {
        // Entering the air: the jump-up, at the take-off frame (a walk-off fall has none).
        if (!coversAny(falls, p.t)) out.push({ timeMs: prev.t * frameIntervalMs, kind: 'jump', action: 'jumpup', xuid, position: at(prev) })
        inAir = true
        peakZ = p.z ?? null
      } else if (p.z !== undefined && (peakZ === null || p.z > peakZ)) {
        peakZ = p.z
      }
      nextStepMs = null
      sliding = false
      continue
    }

    if (inAir) {
      // Landing: judge the fall by the height gained in the air and the ground regained.
      if (peakZ !== null && p.z !== undefined) {
        const fall = peakZ - p.z
        if (fall > LAND_HARD) out.push({ timeMs, kind: 'land', action: 'landhard', xuid, position: at(p) })
        else if (fall > LAND_SOFT) out.push({ timeMs, kind: 'land', action: 'land', xuid, position: at(p) })
      }
      inAir = false
      peakZ = null
      nextStepMs = null
    }

    if (slide) {
      if (!sliding) {
        // The slide begins: the slide_into and the surface's slide (the slide_outof). Nothing more.
        // The slide_into sounds SLIDE_INTO_DELAY_MS into the slide, where the game's transition plays it.
        out.push({ timeMs: timeMs + SLIDE_INTO_DELAY_MS, kind: 'slide', action: 'slide_into', xuid, position: at(p) })
        out.push({ timeMs, kind: 'slide', action: 'slide_outof', xuid, position: at(p) })
        sliding = true
      }
      nextStepMs = null
    } else {
      sliding = false
      if (speed >= MIN_STEP_SPEED) {
        const gait = gaitOf(speed, coversAny(crouches, p.t), coversAny(sprints, p.t), sprintBySpeed)
        const interval = STEP_INTERVAL_MS[gait]
        const prevMs = prev.t * frameIntervalMs
        // Moving from standing, a landing or a slide: the first foot comes down promptly.
        if (nextStepMs === null) nextStepMs = prevMs + FIRST_STEP_FRACTION * interval
        while (nextStepMs <= timeMs) {
          const u = (nextStepMs - prevMs) / dt
          out.push({ timeMs: nextStepMs, kind: 'step', action: gait, xuid, position: between(prev, p, u) })
          nextStepMs += interval
        }
      } else {
        nextStepMs = null
      }
    }
  }
  return out
}

/**
 * firstPersonEntryFor — the first-person entry of a timed event (the followed player's own, as
 * `shotsFirstPerson` is for his shots): the slide scrape and slide_into so far; `undefined` where
 * the manifest has none, and the third-person entry plays instead.
 */
function firstPersonEntryFor(manifest: FootstepManifest, surface: string, kind: FootstepTimedEvent['kind'], action: string): FootstepEntry | undefined {
  switch (kind) {
    case 'step':
      return manifest.feetFirstPerson?.[surface]?.[action]
    case 'slide':
      if (action === 'slide_into') return manifest.movementFirstPerson?.slide_into
      if (action === 'slide_outof') return manifest.feetFirstPerson?.[surface]?.slide
      return manifest.feetFirstPerson?.[surface]?.slide
    default:
      return manifest.movementFirstPerson?.[action]
  }
}

/** entryFor — the manifest entry of a timed event for a surface. */
function entryFor(manifest: FootstepManifest, surface: string, kind: FootstepTimedEvent['kind'], action: string): FootstepEntry | undefined {
  switch (kind) {
    case 'step':
      return manifest.feet[surface]?.[action]
    case 'slide':
      // The slide_outof plays the surface's own slide takes where it has them (see the SLIDE
      // note above), else the event's takes drawn across every surface.
      if (action === 'slide_outof') return manifest.feet[surface]?.slide ?? manifest.movement.slide_outof
      if (action === 'slide_into') return manifest.movement.slide_into
      return manifest.feet[surface]?.slide
    case 'land':
      return manifest.movement[action]
    case 'jump':
      return manifest.movement.jumpup
  }
}

/** pickTake — the take of an event's layer, DETERMINISTIC: seeded by time, xuid and layer, so live and export agree. */
function pickTake<T>(e: FootstepTimedEvent, layer: number, takes: readonly T[]): T {
  if (takes.length <= 1) return takes[0]
  return takes[fnv1a(e.timeMs, e.xuid, e.kind, layer === 0 ? e.action : `${e.action}#${layer}`) % takes.length]
}

/** fnv1a — a 32-bit FNV-1a fold of the event's identity, stable across runs and builds. */
function fnv1a(timeMs: number, xuid: string, kind: string, action: string): number {
  let h = 0x811c9dc5
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 15) + (h << 16))) >>> 0
    }
  }
  feed(`${timeMs}|${xuid}|${kind}|${action}`)
  return h >>> 0
}

/**
 * footstepReplayEvents — the timed events as the track plays them, as the game plays them: one
 * take drawn from every layer the game sounds together (a run step is three), each at the volume
 * the game authors for it and with its own distance falloff. Every player's steps are placed but
 * the followed player's own (full and centered, no place); with nobody followed (the free camera,
 * the 2D view) every step is placed, so none plays full and centered behind the camera.
 */
export function footstepReplayEvents(
  manifest: FootstepManifest,
  surface: string,
  events: readonly FootstepTimedEvent[],
  followed: string | null,
): ReplaySoundEvent[] {
  const out: ReplaySoundEvent[] = []
  for (const e of events) {
    const own = followed !== null && e.xuid === followed
    // The followed player's own slide plays the game's first-person event where it was extracted.
    const layers = (own ? layersOf(firstPersonEntryFor(manifest, surface, e.kind, e.action)) : null) ?? layersOf(entryFor(manifest, surface, e.kind, e.action))
    if (!layers) continue
    layers.forEach((takes, i) => {
      const take = pickTake(e, i, takes)
      // Each take starts when the game starts it: its Play action's delay plus its own.
      const ev: ReplaySoundEvent = { ms: e.timeMs + take.startMs, stem: take.stem, gainDb: (take.gainDb ?? FOOTSTEP_GAIN_DB) + busPathDb(take.busDb), footstep: true, ...(take.bus ? { bus: take.bus } : {}) }
      if (take.reverbDb !== undefined) ev.reverbDb = take.reverbDb
      if (!own) {
        ev.at = e.position
        const falloff = falloffOf(manifest, take)
        if (falloff) ev.falloff = falloff
      }
      out.push(ev)
    })
  }
  return out
}

/**
 * How far past a change's own frames a footstep can still depend on it: a jump's air lasts until
 * its landing and a fall until it lands, both a few seconds at most. Generous on purpose: a wider
 * window only re-reads a neighbouring life, a narrower one could keep a stale step.
 */
const AIR_MARGIN_MS = 10_000

/** trackWindow — the frames a track covers: its start (or first point) to its last point. */
function trackWindow(track: { startFrame?: number; points: readonly { t: number }[] }): [number, number] {
  const first = track.points.length > 0 ? track.points[0].t : 0
  const last = track.points.length > 0 ? track.points[track.points.length - 1].t : first
  return [Math.min(track.startFrame ?? first, first), last]
}

/** The xuid a track plays under: its real xuid, or its bot key. */
function trackIdentity(track: { xuid?: string; bot?: string }): string {
  return track.xuid || (track.bot ? botKey(track.bot) : '')
}

/**
 * footstepSoundEvents — every player's foot sounds for a match, sorted by time. The surface is a
 * single parameter the caller fixes ("default" for now); a later task can pick it per material.
 */
export function footstepSoundEvents(
  manifest: FootstepManifest,
  doc: ReplayDocumentReady,
  surface: string,
  followed: string | null,
): ReplaySoundEvent[] {
  return joinSorted(footstepEventsPerTrack(manifest, doc, surface, followed, null, []))
}

/** What `footstepSoundEventsLive` keeps between two documents of one live match. */
export interface FootstepLiveState {
  doc: ReplayDocumentReady
  manifest: FootstepManifest
  surface: string
  followed: string | null
  /** Each track's foot sounds (`doc.tracks[i]`), in the order the whole build emits them. */
  perTrack: ReplaySoundEvent[][]
  /** The answer: exactly `footstepSoundEvents(manifest, doc, surface, followed)`. */
  events: ReplaySoundEvent[]
}

/**
 * footstepSoundEventsLive — `footstepSoundEvents` for a document that grows (a live match): only
 * the tracks a change's frame window reaches are read again (see DIRTY WINDOWS in the body), and
 * the answer equals the whole build (footstepSoundLive.test.ts). A track's steps read its own
 * points, its slot's stances, its slot's jump actions and falls, and each jump's life by player key
 * at its frame (`jumpFromAction`, `Tracks3d.life`), all within its own frames. Untouched elements
 * keep their identity in a delta (`liveDelta.ts`), so the change is read by identity
 * (`changedIndexes`), a pointer walk.
 * WHOLE (the reason each time): no previous state or another document's, another manifest,
 * surface, followed player or frame interval (every event moves), a shrunk array (no index to patch).
 * Still whole per update: the final sort of every step (a stable sort, as the whole build's), and
 * `buildTracks3d` when a dirty slot has a jump action (its lives are read by player key).
 */
export function footstepSoundEventsLive(
  prev: FootstepLiveState | null,
  manifest: FootstepManifest,
  doc: ReplayDocumentReady,
  surface: string,
  followed: string | null,
): FootstepLiveState {
  const whole = (): FootstepLiveState => {
    const perTrack = footstepEventsPerTrack(manifest, doc, surface, followed, null, [])
    return { doc, manifest, surface, followed, perTrack, events: joinSorted(perTrack) }
  }
  if (!prev) return whole()
  if (prev.doc === doc && prev.manifest === manifest && prev.surface === surface && prev.followed === followed) return prev
  // A viewpoint change alone: `followed` only decides which steps are the player's own
  // (`footstepReplayEvents`), so only the old and the new followed player's tracks are read again.
  // Rebuilding every track here was 260 ms of the 444 ms freeze of a follow switch (rc.2, Live Fire,
  // 2026-12-08).
  if (prev.doc === doc && prev.manifest === manifest && prev.surface === surface) {
    const redo = new Set<number>()
    doc.tracks.forEach((t, i) => {
      const key = trackIdentity(t)
      if (key !== '' && (key === prev.followed || key === followed)) redo.add(i)
    })
    const perTrack = footstepEventsPerTrack(manifest, doc, surface, followed, redo, prev.perTrack)
    return { doc, manifest, surface, followed, perTrack, events: joinSorted(perTrack) }
  }
  const p = prev.doc
  if (
    prev.manifest !== manifest ||
    prev.surface !== surface ||
    prev.followed !== followed ||
    p.matchId !== doc.matchId ||
    p.frameIntervalMs !== doc.frameIntervalMs
  ) {
    return whole()
  }
  const tracks = changedIndexes(p.tracks, doc.tracks, undefined)
  const stances = changedIndexes(p.stances, doc.stances, undefined)
  const actions = changedIndexes(p.actions, doc.actions, undefined)
  if (!tracks || !stances || !actions) return whole()
  // DIRTY WINDOWS, not dirty slots: at every live update every player's open life changes, so a
  // dirty slot (or player) re-read every life of the match (measured 2026-12-06: ~260 ms per update
  // at film 11 min). A track's steps read only what lies inside its own frames: its points, its
  // slot's stances there, its slot's air (jumps until landing, falls) there, and each jump's life by
  // player key at the jump's frame. So a change marks a frame window (widened by AIR_MARGIN_MS for
  // a landing or a fall that ends after its start) on its slot and on its player key, and a track
  // is read again only when a window of its slot or key overlaps its own frames.
  const margin = Math.ceil(AIR_MARGIN_MS / (doc.frameIntervalMs ?? 1))
  const bySlot = new Map<number, [number, number][]>()
  const byKey = new Map<string, [number, number][]>()
  const mark = <K,>(map: Map<K, [number, number][]>, k: K, lo: number, hi: number) => {
    const list = map.get(k)
    const w: [number, number] = [lo - margin, hi + margin]
    if (list) list.push(w)
    else map.set(k, [w])
  }
  const markTrack = (t: ReplayDocumentReady['tracks'][number] | undefined) => {
    if (!t) return
    const [lo, hi] = trackWindow(t)
    mark(bySlot, t.slot, lo, hi)
    const key = trackIdentity(t)
    if (key) mark(byKey, key, lo, hi)
  }
  for (const i of tracks.replaced) {
    markTrack(p.tracks[i])
    markTrack(doc.tracks[i])
  }
  for (let i = tracks.appendedFrom; i < doc.tracks.length; i++) markTrack(doc.tracks[i])
  const markStance = (s: { slot: number; t0: number; t1: number } | undefined) => {
    if (s) mark(bySlot, s.slot, s.t0, s.t1)
  }
  for (const i of stances.replaced) {
    markStance(p.stances[i])
    markStance(doc.stances[i])
  }
  for (let i = stances.appendedFrom; i < doc.stances.length; i++) markStance(doc.stances[i])
  // An action (a jump) reaches every later frame of its slot: its air lasts until the landing.
  const markAction = (a: { slot: number; t: number } | undefined) => {
    if (a) mark(bySlot, a.slot, a.t, Infinity)
  }
  for (const i of actions.replaced) {
    markAction(p.actions[i])
    markAction(doc.actions[i])
  }
  for (let i = actions.appendedFrom; i < doc.actions.length; i++) markAction(doc.actions[i])
  if (bySlot.size === 0 && tracks.appendedFrom === doc.tracks.length) {
    return { ...prev, doc }
  }
  const hits = (list: [number, number][] | undefined, lo: number, hi: number) => list?.some(([a, b]) => a <= hi && lo <= b) ?? false
  const redo = new Set<number>()
  for (let i = 0; i < doc.tracks.length; i++) {
    const t = doc.tracks[i]
    if (i >= prev.perTrack.length) {
      redo.add(i)
      continue
    }
    const [lo, hi] = trackWindow(t)
    const key = trackIdentity(t)
    if (hits(bySlot.get(t.slot), lo, hi) || (key !== '' && hits(byKey.get(key), lo, hi))) redo.add(i)
  }
  const perTrack = footstepEventsPerTrack(manifest, doc, surface, followed, redo, prev.perTrack)
  return { doc, manifest, surface, followed, perTrack, events: joinSorted(perTrack) }
}

/**
 * Each track's foot sounds, in track order: the tracks in `redo` (all of them when null) are read,
 * the others keep `kept[i]`.
 */
function footstepEventsPerTrack(
  manifest: FootstepManifest,
  doc: ReplayDocumentReady,
  surface: string,
  followed: string | null,
  redo: ReadonlySet<number> | null,
  kept: readonly ReplaySoundEvent[][],
): ReplaySoundEvent[][] {
  const frameIntervalMs = doc.frameIntervalMs ?? 0
  if (frameIntervalMs <= 0) return doc.tracks.map(() => [])
  // The air, as the first-person gun reads it (motion3d): each film jump action until its landing,
  // and each walk-off fall. Most films carry their jumps only as actions, no `jumpDerived` stance.
  const jumpStarts = actionsBySlot(doc, 'jump')
  let tracks3d: ReturnType<typeof buildTracks3d> | null | undefined
  const tracks3dOf = () => (tracks3d === undefined ? (tracks3d = jumpStarts.size > 0 ? buildTracks3d(doc) : null) : tracks3d)
  const airBySlot = new Map<number, { kind: string; t0: number; t1: number }[]>()
  const airOf = (slot: number) => {
    let air = airBySlot.get(slot)
    if (!air) {
      const starts = jumpStarts.get(slot) ?? []
      const t3 = starts.length > 0 ? tracks3dOf() : null
      const jumps = t3 ? starts.map((f) => jumpFromAction(doc, t3, slot, f)) : []
      air = [...jumps.map((j) => ({ kind: 'jump', ...j })), ...fallsOf(doc, slot, jumps).map((f) => ({ kind: 'fall', ...f }))]
      airBySlot.set(slot, air)
    }
    return air
  }
  // Each slot's stances in document order, one pass (was one filter of every stance per track).
  let stancesBySlot: Map<number, ReplayDocumentReady['stances']> | null = null
  const stancesOf = (slot: number) => {
    if (!stancesBySlot) {
      stancesBySlot = new Map()
      for (const s of doc.stances) {
        const list = stancesBySlot.get(s.slot)
        if (list) list.push(s)
        else stancesBySlot.set(s.slot, [s])
      }
    }
    return stancesBySlot.get(slot) ?? []
  }
  return doc.tracks.map((track, i) => {
    if (redo && !redo.has(i)) return kept[i]
    const xuid = trackIdentity(track)
    if (!xuid) return []
    const stances = [...stancesOf(track.slot), ...airOf(track.slot)]
    const timed = footstepTimedEvents({ points: track.points, stances, frameIntervalMs, xuid, surface })
    return timed.length > 0 ? footstepReplayEvents(manifest, surface, timed, followed) : []
  })
}

/** Every track's sounds in track order, stably sorted by time (the whole build's order). */
function joinSorted(perTrack: readonly ReplaySoundEvent[][]): ReplaySoundEvent[] {
  const out: ReplaySoundEvent[] = []
  for (const list of perTrack) for (const e of list) out.push(e)
  return out.sort((a, b) => a.ms - b.ms)
}
