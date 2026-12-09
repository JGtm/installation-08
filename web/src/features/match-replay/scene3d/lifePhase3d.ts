// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * lifePhase3d.ts — A LIFE'S LOCOMOTION PHASE, the one clock the body's legs and the footstep sounds
 * share. Pure functions of the document (and a clip catalog's strides), no three.js.
 *
 * The phase (cycles) is integrated point by point: each step's ground distance divided by the
 * stride of the locomotion blend at that point (`clipSelect3d.selectClips` then `mixStride`, rifle
 * class: strides don't change from one class to another). A moving clip plays at
 * `phaseTime(clip, phase)`, so at a whole phase every blended clip is at its own sync point, the
 * moment its left foot leads furthest (`SpartanClip.sync`), and the legs on screen follow the
 * ground, not the clock. `Motion3d` drives the body with it and `footstepSound` sounds a step
 * where it crosses a foot plant, so the two can never drift apart.
 *
 * The stances read are the body's: the film's crouch, sprint, slide and clamber stances and its
 * derived jumps (`STANCE_KINDS`), plus a jump per film jump action (`jumpFromAction`), each list
 * sorted by start (`motionStancesBySlot`).
 */
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { covers } from '../model/replaySpans'
import { newClipMix, type ClipMix } from './clipSample3d'
import {
  mixStride,
  selectClips,
  type ClipCatalog,
  type MotionGait,
  type MotionInput,
  type MotionStances,
  type Span,
  type WeaponSwap,
} from './clipSelect3d'
import { actionsBySlot, jumpFromAction } from './filmActions3d'
import { gaitAt, type Gait } from './gait3d'
import { filmPosture } from './posturesFilm3d'
import type { LifeView, Tracks3d } from './tracks3d'
import { DEFAULT_WEAPON_CLASS } from './weaponClass3d'

/** The film stance kinds the body reads, by its own stance name. */
export const STANCE_KINDS: Readonly<Record<string, keyof MotionStances>> = {
  crouch: 'crouch',
  sprint: 'sprint',
  slide: 'slide',
  clamber: 'clamber',
  jumpDerived: 'jump',
}
const NO_SPANS: readonly Span[] = []
const NO_FRAMES: readonly number[] = []
const NO_SWAPS: readonly WeaponSwap[] = []
export const NO_STANCES: MotionStances = { crouch: NO_SPANS, sprint: NO_SPANS, slide: NO_SPANS, clamber: NO_SPANS, jump: NO_SPANS }

/**
 * motionStancesBySlot — every slot's stances as the body reads them: the film's stances by kind
 * (`filmPosture`), plus a jump per film jump action not already inside a derived jump, each list
 * sorted by start.
 */
export function motionStancesBySlot(doc: ReplayDocumentReady, tracks: Tracks3d): Map<number, MotionStances> {
  const out = new Map<number, MotionStances>()
  const of = (slot: number): MotionStances => {
    let byKind = out.get(slot)
    if (!byKind) {
      byKind = { crouch: [], sprint: [], slide: [], clamber: [], jump: [] }
      out.set(slot, byKind)
    }
    return byKind
  }
  for (const s of doc.stances) {
    const kind = STANCE_KINDS[s.kind]
    if (!kind) continue
    ;(of(s.slot)[kind] as Span[]).push(filmPosture(s, doc))
  }
  for (const [slot, starts] of actionsBySlot(doc, 'jump')) {
    const postures = of(slot)
    for (const start of starts) {
      if (postures.jump.some((j) => covers({ t0: j.t0, t1: j.t1 + 1 }, start))) continue
      ;(postures.jump as Span[]).push(jumpFromAction(doc, tracks, slot, start))
    }
  }
  for (const byKind of out.values()) for (const list of Object.values(byKind)) (list as Span[]).sort((a, b) => a.t0 - b.t0)
  return out
}

/**
 * lifePhases — the locomotion phase (cycles) at each point of `life`: each step's distance divided
 * by that point's blend's stride (rifle class), 0 at the first point. A point where nothing of the
 * blend moves (standing, a full slide or jump: those clips travel no stride) divides by the rifle's
 * forward run stride.
 */
export function lifePhases(life: LifeView, fps: number, clips: ClipCatalog, stances: MotionStances, scratch: ClipMix = newClipMix()): Float64Array {
  const out = new Float64Array(life.pts.length)
  const fallback = clips.get('combat:rifle:locomote_run_front')?.stride ?? 1
  const g: Gait = { speed: 0, heading: 0, distance: 0 }
  const q: MotionInput = { frame: 0, fps, weapon: DEFAULT_WEAPON_CLASS, gait: null, stances, events: { melee: NO_FRAMES, grenade: NO_FRAMES, reload: NO_FRAMES, swaps: NO_SWAPS } }
  const motion: MotionGait = { speed: 0, rel: 0, phase: 0 }
  for (let k = 1; k < life.pts.length; k++) {
    const p = life.pts[k]
    gaitAt(life.pts, life.dist, p.t, fps, g)
    motion.speed = g.speed
    motion.rel = g.heading - p.h
    q.frame = p.t
    q.gait = motion
    const stride = mixStride(selectClips(q, clips, scratch)) || fallback
    out[k] = out[k - 1] + (life.dist[k] - life.dist[k - 1]) / stride
  }
  return out
}
