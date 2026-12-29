// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * publishedDocument.ts — THE PUBLISHED DECODER'S DOCUMENT, READ INTO THE SHAPE THE SCENE KNOWS.
 *
 * The server serves the replay document exactly as the published film decoder
 * (`github.com/JGtm/halo-infinite-film-decoder`) writes it. Some of its layers have another name or
 * another form than the ones the scene was written against. This module is the ONLY place that knows
 * both: `fetchReplayDocument` runs it on the parsed JSON, and everything after it (`normalizeReplayDocument`,
 * the contract types, the layers) keeps reading the shape it always read.
 *
 *  - `damage[]` -> `damages`. `by` is a plain number there (0 = no responsible life), the damage source is
 *    `effect` (eight hex digits, the damage-effect tag) where the scene read a number `src`, and the body part
 *    hit is `zone` (`leftArm`, `pelvis`, ...) where the scene names it `region` (`left_arm`, `gut`, ...).
 *  - `roundClock[]` is a list of readings `{t, left, limit, state}`, `overtimeClock[]` the same for the
 *    sudden-death clock; the scene reads one object `roundClock {points, overtime}` of
 *    `{t, remainingS, limitS, rate}`. `left` is the timer value and `limit` its limit, both in seconds (the scene
 *    holds whole seconds), `state` is the same 5-bit code as `rate` (1 stopped, 6 counting down, 19 counting up).
 *    A `roundClock` that is already an object is left as is. A variant that has an overtime writes its length at
 *    the start of the film, stopped: that announcement is not an overtime (`playedOvertime`).
 *  - `gestures[]` (melee, throwStart) and `reloads[]` -> `actions`. A published gesture names its author by the
 *    roster's film index (`place`), not by a track slot: the life that player holds at the gesture's frame is
 *    the actor (a gesture without such a life is dropped, as the old list dropped it). The `jump` actions are the
 *    published `jumpCommand` stances (same slot, same frame); a film whose build publishes only the DERIVED jump
 *    (`jumpDerived`) has none, and none is invented.
 *  - `vitals[]` -> the vitality columns `tracks[].fullRate` used to carry (`vitT`, `sq`, `hp`), so `vitalsOf`
 *    reads one shape. The recharge flag `rc` and the recharge delay `dl` are not published and stay absent
 *    (nothing in the scene reads them).
 *  - `stances[]`: the held crouch button (`crouchCommand`, published on every build whose control inputs are
 *    read, at 60 Hz and at 30 Hz) is the scene's `crouch` stance, millisecond bounds included. When a film
 *    publishes it, it REPLACES the crouch component (`crouch`, read on older builds only), never doubles it.
 *    The slide is published nowhere on those builds (the game does not tell it from the crouch) and none is
 *    estimated; a slide component read on an older film passes through untouched.
 *  - `damage[].by` may name a life that has ended (a posthumous damage); it is read as the slot, as before.
 *  - `grenadeSwaps[]`, `controlSpans[]` and `shots[].secondBarrel` have the scene's names and pass through;
 *    the scene falls back where a decoder version does not publish them.
 *  - `projectiles[].attach.pose` is raw 16-bit integers of unproven range: it is not read here (see
 *    `replayNormalizeElements.attachOf`), a stuck projectile sits on its node.
 *  - `offUnitDamage[]` replaces `entityDamages`: the web reads neither.
 *
 * A document that already has the old names (an artifact stored before the switch) passes through untouched.
 */
import type { ReplayDocument } from '@/lib/api/types'

/** One `damage[]` element as the published decoder writes it (only what the scene reads). */
export interface PublishedDamage {
  t: number
  slot?: number
  by?: number
  effect?: string
  category?: string
  zone?: string
  /** `[health, shield]`, the message's own signed codes (-31..31; 31 = the maximum, negative = given back). */
  amt?: [number, number]
}

/** One `roundClock[]` or `overtimeClock[]` reading. */
interface PublishedClockSample {
  t: number
  left: number
  limit: number
  state: number
}

/** One `gestures[]` element. */
interface PublishedGesture {
  t: number
  ms: number
  place: number
  kind: string
}

/** One `reloads[]` element. */
interface PublishedReload {
  t: number
  ms: number
  place: number
}

/** One `vitals[]` element: shield (1 = full, up to 4) and health (0..1) at an instant of a life. */
interface PublishedVital {
  t: number
  ms: number
  slot: number
  sh: number
  hp: number
}

/** The document as served: the old names stay optional so a stored artifact still reads. */
export type PublishedReplayDocument = Omit<ReplayDocument, 'damages' | 'actions' | 'roundClock'> & {
  roundClock?: PublishedClockSample[] | ReplayDocument['roundClock']
  overtimeClock?: PublishedClockSample[] | null
  damages?: ReplayDocument['damages']
  actions?: ReplayDocument['actions']
  damage?: PublishedDamage[] | null
  gestures?: PublishedGesture[] | null
  reloads?: PublishedReload[] | null
  vitals?: PublishedVital[] | null
}

/** The shield quantum of a full shield (`SHIELD_FULL_QUANTUM` in replayFullRate.ts): `sq = round(sh * 64)`. */
const QUANTA_PER_SHIELD = 64

/** The damage effect tag back into the number the scene read as `src`; undefined when absent or zero. */
export function effectTag(effect: string | undefined): number | undefined {
  if (!effect) return undefined
  const n = Number.parseInt(effect, 16)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** The published body zone under the scene's region name. */
const REGION_OF_ZONE: Record<string, string> = {
  pelvis: 'gut',
  chest: 'chest',
  head: 'head',
  leftArm: 'left_arm',
  rightArm: 'right_arm',
  leftLeg: 'left_leg',
  rightLeg: 'right_leg',
}

/** What a hit took off, as the scene names it. The one place to change if the published amounts take another form. */
function amountsOf(d: PublishedDamage): { amt?: [number, number] } {
  return d.amt ? { amt: d.amt } : {}
}

type ClockPoint = NonNullable<NonNullable<ReplayDocument['roundClock']>['points']>[number]

/**
 * The scene's clock points from the published readings. Rounding to whole seconds can make two readings equal:
 * only a change is kept. Readings before frame 0 fold into one at frame 0, the value in force when the match opens.
 */
function clockPoints(samples: readonly PublishedClockSample[]): ClockPoint[] {
  const out: ClockPoint[] = []
  const first = samples.findIndex((s) => s.t >= 0)
  const early = first < 0 ? samples.length : first
  const opening = early > 0 && samples[early]?.t !== 0 ? [{ ...samples[early - 1], t: 0 }] : []
  for (const s of [...opening, ...samples.slice(early)]) {
    const point = { t: s.t, remainingS: Math.round(s.left), limitS: Math.round(s.limit), rate: s.state }
    const last = out.at(-1)
    if (!last || last.remainingS !== point.remainingS || last.limitS !== point.limitS || last.rate !== point.rate) out.push(point)
  }
  return out
}

/**
 * The overtime readings of an overtime that was played. A stopped reading (`state` 1) says only that the variant
 * has an overtime, until the round clock has reached zero: from there on the overtime clock is the one to show,
 * stopped readings included. A running reading always counts.
 */
function playedOvertime(main: readonly PublishedClockSample[], overtime: readonly PublishedClockSample[]): PublishedClockSample[] {
  const zero = main.find((s) => Math.round(s.left) === 0)?.t ?? Infinity
  return overtime.filter((s) => s.state !== 1 || s.t >= zero)
}

/** The scene's round clock; none without a main reading, as a film without the timer has none. */
function roundClockOf(main: readonly PublishedClockSample[], overtime: readonly PublishedClockSample[]): ReplayDocument['roundClock'] {
  if (main.length === 0) return undefined
  return { points: clockPoints(main), overtime: clockPoints(playedOvertime(main, overtime)) }
}

function damagesOf(published: readonly PublishedDamage[]): NonNullable<ReplayDocument['damages']> {
  return published.map((d) => {
    const src = effectTag(d.effect)
    const region = d.zone ? REGION_OF_ZONE[d.zone] : undefined
    return {
      t: d.t,
      slot: d.slot ?? 0,
      ...(d.by ? { by: d.by } : {}),
      ...(src !== undefined ? { src } : {}),
      ...(d.category ? { category: d.category } : {}),
      ...(region ? { region } : {}),
      ...amountsOf(d),
    }
  })
}

type Actions = NonNullable<ReplayDocument['actions']>

/**
 * Resolves a roster film index to the track slot of the life that player holds at a frame: the life
 * covering it, else the player's nearest life (a gesture on the death frame lands one frame after the
 * published end of its life). Undefined when the player has no life at all, as the old list dropped the
 * gestures of a slot with no published life.
 */
function slotResolver(doc: PublishedReplayDocument): (place: number, frame: number) => number | undefined {
  const tracks = doc.tracks ?? []
  const byPlace = new Map<number, NonNullable<ReplayDocument['tracks']>>()
  for (const r of doc.roster ?? []) {
    byPlace.set(r.filmIndex, tracks.filter((t) => (r.xuid ? t.xuid === r.xuid : r.bot === true && t.bot === r.name)))
  }
  return (place, frame) => {
    let best: { slot: number; dist: number } | undefined
    for (const t of byPlace.get(place) ?? []) {
      const start = t.startFrame ?? 0
      const end = t.endFrame ?? Number.MAX_SAFE_INTEGER
      const dist = frame < start ? start - frame : frame > end ? frame - end : 0
      if (!best || dist < best.dist) best = { slot: t.slot, dist }
    }
    return best?.slot
  }
}

function actionsOf(doc: PublishedReplayDocument): Actions {
  const slotOf = slotResolver(doc)
  const out: Actions = []
  const push = (kind: string, t: number, ms: number, slot: number | undefined) => {
    if (slot !== undefined) out.push({ kind, ms, slot, t })
  }
  for (const g of doc.gestures ?? []) push(g.kind, g.t, g.ms, slotOf(g.place, g.t))
  for (const r of doc.reloads ?? []) push('reload', r.t, r.ms, slotOf(r.place, r.t))
  const step = doc.frameIntervalMs ?? 0
  for (const s of doc.stances ?? []) {
    if (s.kind === 'jumpCommand') push('jump', s.t0, s.ms0 ?? s.t0 * step, s.slot)
  }
  return out.sort((a, b) => a.ms - b.ms || a.t - b.t)
}

/**
 * Puts `vitals[]` back into each life's full-rate vitality columns (differential ms, shield quantum, health in
 * thousandths). A slot can be held by several lives: a reading goes to the life covering its frame, else to the
 * slot's nearest life.
 */
function tracksWithVitals(doc: PublishedReplayDocument): ReplayDocument['tracks'] {
  const vitals = doc.vitals ?? []
  const tracks = doc.tracks ?? []
  if (vitals.length === 0) return doc.tracks
  const livesOfSlot = new Map<number, number[]>()
  tracks.forEach((t, i) => livesOfSlot.set(t.slot, [...(livesOfSlot.get(t.slot) ?? []), i]))
  const readsOf = new Map<number, PublishedVital[]>()
  for (const v of vitals) {
    let life: number | undefined
    let best = Infinity
    for (const i of livesOfSlot.get(v.slot) ?? []) {
      const start = tracks[i].startFrame ?? 0
      const end = tracks[i].endFrame ?? Number.MAX_SAFE_INTEGER
      const dist = v.t < start ? start - v.t : v.t > end ? v.t - end : 0
      if (dist < best) [life, best] = [i, dist]
    }
    if (life !== undefined) readsOf.set(life, [...(readsOf.get(life) ?? []), v])
  }
  return tracks.map((t, i) => {
    const reads = readsOf.get(i)
    if (!reads || !t.fullRate) return t
    let prev = 0
    const vitT = reads.map((v) => {
      const gap = v.ms - prev
      prev = v.ms
      return gap
    })
    return {
      ...t,
      fullRate: {
        ...t.fullRate,
        vitT,
        sq: reads.map((v) => Math.round(v.sh * QUANTA_PER_SHIELD)),
        hp: reads.map((v) => Math.round(v.hp * 1000)),
      },
    }
  })
}

type Stances = NonNullable<ReplayDocument['stances']>

/** The crouch the scene reads: the held command where the film publishes it, else the crouch component. */
function stancesOf(stances: Stances): Stances {
  if (!stances.some((s) => s.kind === 'crouchCommand')) return stances
  return stances
    .filter((s) => s.kind !== 'crouch')
    .map((s) => (s.kind === 'crouchCommand' ? { ...s, kind: 'crouch' } : s))
}

/**
 * fromPublishedDocument reads the document as the server serves it into the shape the scene reads
 * (see the header). A document with none of the published layers is returned as is.
 */
export function fromPublishedDocument(raw: PublishedReplayDocument): ReplayDocument {
  const crouchCommand = raw.stances?.some((s) => s.kind === 'crouchCommand') ?? false
  const layers = !!(raw.damage || raw.gestures || raw.reloads || crouchCommand)
  const clock = Array.isArray(raw.roundClock) ? raw.roundClock : undefined
  if (!layers && !clock) return raw as ReplayDocument
  return {
    ...raw,
    ...(clock ? { roundClock: roundClockOf(clock, raw.overtimeClock ?? []) } : {}),
    ...(crouchCommand ? { stances: stancesOf(raw.stances ?? []) } : {}),
    ...(layers ? { damages: damagesOf(raw.damage ?? []), actions: actionsOf(raw), tracks: tracksWithVitals(raw) } : {}),
  } as ReplayDocument
}
