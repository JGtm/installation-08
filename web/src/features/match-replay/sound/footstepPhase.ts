// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footstepPhase.ts — WHERE A FOOT PLANTS ON SCREEN: the body's own locomotion phase
 * (`scene3d/lifePhase3d.lifePhases`, distance over the blend's stride) and the frames where it
 * crosses a foot plant. The footstep sounds read it, so a step sounds when the legs the viewer
 * draws put a foot down, at any speed, in any direction, crouched or sprinting.
 *
 * THE STRIDES the sound timeline divides by are the Spartan GLB's own (`data/weapons/spartan.glb`,
 * each clip's root motion summed as `clips3d.travelOf` does; read 2026-12-09, CONFIRMED): the sound
 * timeline is built without the 3D view's loaded clips (the 2D view, the export's audio), so it
 * carries their numbers. Only the locomotion clips are listed: every other base clip (idle, slide,
 * jump, land, clamber) travels no stride, so `mixStride` never reads it.
 *
 * THE PLANTS: a moving clip plays at `phaseTime(clip, phase)`, so at a whole phase every blended
 * clip is at its sync point, where its left foot leads furthest in the direction of travel
 * (`SpartanClip.sync`, measured on the skeleton): the left heel strike. The right foot plants half
 * a cycle later. INFERRED: the loops' left- and right-foot frame events (animation set 000033ce)
 * are not decoded (Library sound audit, UNRESOLVED 4); the plant at the furthest lead and the even
 * spacing of the two feet are the authored cycle's shape, not its events.
 */
import type { ClipCatalog } from '../scene3d/clipSelect3d'
import type { SpartanClip } from '../scene3d/clips3d'
import { bracketAt, smoothAt, type Bracket, type GaitPoint } from '../scene3d/gait3d'

/** The foot plants per locomotion cycle, at these phases (fractions of the cycle): left, right. */
export const PLANT_PHASES: readonly number[] = [0, 0.5]

const CLIP_FPS = 30
const DIRS: readonly (readonly [string, number])[] = [
  ['front', 0], ['frontleft', 45], ['left', 90], ['backleft', 135],
  ['back', 180], ['backright', -135], ['right', -90], ['frontright', -45],
]
/** The rifle's run strides by direction (u per cycle); its walks are 0.9403 every way. */
const RUN_STRIDE: Readonly<Record<string, number>> = {
  front: 1.5327, frontleft: 1.4596, frontright: 1.4559, left: 1.386, right: 1.386, back: 1.386, backleft: 1.386, backright: 1.386,
}

function clip(name: string, frames: number, stride: number, deg: number): SpartanClip {
  const a = (deg * Math.PI) / 180
  return { name, frames, frameRate: CLIP_FPS, cycle: frames / CLIP_FPS, once: (frames - 1) / CLIP_FPS, stride, sync: 0, dir: [Math.cos(a), -Math.sin(a)], tracks: [] }
}

const LOCOMOTION: readonly SpartanClip[] = [
  clip('sprint:rifle:locomote', 17, 1.6319, 0),
  ...DIRS.map(([d, a]) => clip(`combat:rifle:locomote_walk_${d}`, 26, 0.9403, a)),
  ...DIRS.map(([d, a]) => clip(`combat:rifle:locomote_run_${d}`, 22, RUN_STRIDE[d], a)),
  ...DIRS.filter(([d]) => ['front', 'back', 'left', 'right'].includes(d)).map(([d, a]) => clip(`crouch:rifle:locomote_walk_${d}`, 28, 0.6182, a)),
]
const BY_NAME = new Map(LOCOMOTION.map((c) => [c.name, c]))

/** The Spartan's locomotion clips as the stride blend reads them (frames and strides of the GLB, no tracks). */
export const LOCOMOTION_CLIPS: ClipCatalog = { get: (name) => BY_NAME.get(name) }

/** A life's phase clock: its points and the phase at each (`lifePhases`). */
export interface PhaseClock {
  pts: readonly GaitPoint[]
  phases: ArrayLike<number>
}

const BR: Bracket = { lo: 0, hi: 0, u: 0 }

/** phaseAt — the clock's phase at frame `f`, on the body's C1 curve (`motion3d.gaitOf`). */
export function phaseAt(clock: PhaseClock, f: number): number {
  return smoothAt(clock.pts, clock.phases, bracketAt(clock.pts, f, BR))
}

/** Bisection steps for a plant's frame: 2^-30 of a film frame interval, far below a millisecond. */
const BISECT_STEPS = 30

/**
 * plantFrames — the frames in (`from`, `to`] where the clock crosses a foot plant
 * (`PLANT_PHASES`), in order, each with its foot. The phase never decreases (distance over a
 * positive stride, on a monotone curve), so each crossing is found by bisection.
 */
export function plantFrames(clock: PhaseClock, from: number, to: number): { frame: number; foot: 'left' | 'right' }[] {
  const out: { frame: number; foot: 'left' | 'right' }[] = []
  if (!(to > from) || clock.pts.length < 2) return out
  const p0 = phaseAt(clock, from)
  const p1 = phaseAt(clock, to)
  if (!(p1 > p0)) return out
  const per = PLANT_PHASES.length
  // Plant n sits at phase floor(n / per) + PLANT_PHASES[n % per]; the first after p0, through p1.
  let n = Math.floor(p0) * per
  const plantPhase = (k: number) => Math.floor(k / per) + PLANT_PHASES[((k % per) + per) % per]
  while (plantPhase(n) <= p0) n++
  for (; plantPhase(n) <= p1; n++) {
    const target = plantPhase(n)
    let lo = from
    let hi = to
    for (let i = 0; i < BISECT_STEPS; i++) {
      const mid = (lo + hi) / 2
      if (phaseAt(clock, mid) < target) lo = mid
      else hi = mid
    }
    out.push({ frame: hi, foot: n % per === 0 ? 'left' : 'right' })
  }
  return out
}
