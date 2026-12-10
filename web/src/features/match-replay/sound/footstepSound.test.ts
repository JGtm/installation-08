// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footstepSound.test.ts — THE PURE RULES of when a foot step sounds, from the film's motion.
 *
 * Cadence (a sprint stamps more than a walk), the silences (stationary, airborne), the slide
 * (one slide_into at the start, one slide_outof at the end), the landing (soft vs hard), and
 * the deterministic take (same event, same file, live and export).
 */
import { describe, expect, it } from 'vitest'

import { listenerHeightGain } from './eventVoices'
import { PLAYER_GRAVITY } from '../scene3d/filmActions3d'
import { busPathDb } from './masterBus'
import { planAudioMix } from './replayAudioMix'
import {
  footstepReplayEvents,
  footstepSoundEvents,
  footstepTimedEvents,
  defaultClock,
  FOOTSTEP_GAIN_DB,
  type FootstepInput,
  type FootstepTimedEvent,
} from './footstepSound'
import type { FootstepManifest } from './footstepManifest'
import { phaseAt } from './footstepPhase'
import { testReplayDoc } from '../test/testDoc'

/** A manifest that has a single take per sound: enough to see WHICH sound the rules name. */
const MANIFEST: FootstepManifest = {
  version: 1,
  feet: {
    default: {
      walk: { takes: [{ file: 'foot_walk.ogg', media: 1, durationMs: 180 }] },
      run: { takes: [{ file: 'foot_run.ogg', media: 2, durationMs: 170 }] },
      sprint: { takes: [{ file: 'foot_sprint.ogg', media: 3, durationMs: 160 }] },
      slide: { takes: [{ file: 'foot_slide.ogg', media: 4, durationMs: 240 }] },
    },
  },
  movement: {
    land: { takes: [{ file: 'move_land.ogg', media: 10, durationMs: 220 }] },
    landhard: { takes: [{ file: 'move_landhard.ogg', media: 11, durationMs: 260 }] },
    slide_into: { takes: [{ file: 'move_slide_into.ogg', media: 12, durationMs: 300 }] },
    slide_outof: { takes: [{ file: 'move_slide_outof.ogg', media: 14, durationMs: 300 }] },
    jumpup: { takes: [{ file: 'move_jumpup.ogg', media: 13, durationMs: 200 }] },
  },
}

const FRAME_MS = 20

/** frames of a horizontal walk at a fixed speed: x advances by speed * frameMs per frame. */
function horizontal(speed: number, frames: number): FootstepInput {
  const step = speed * (FRAME_MS / 1000)
  return {
    points: Array.from({ length: frames + 1 }, (_, i) => ({ t: i, x: i * step, y: 0 })),
    stances: [],
    frameIntervalMs: FRAME_MS,
    xuid: 'P',
    surface: 'default',
  }
}

describe('footstepTimedEvents — cadence', () => {
  it('a sprint stamps MORE steps than a walk over the same time', () => {
    const walk = footstepTimedEvents(horizontal(2, 300)).filter((e) => e.kind === 'step')
    const sprint = footstepTimedEvents(horizontal(8, 300)).filter((e) => e.kind === 'step')
    expect(walk.length).toBeGreaterThan(0)
    expect(sprint.length).toBeGreaterThan(walk.length)
  })

  it('names the gait by speed in world units per second: walk, run at 2-2.5, sprint at 3', () => {
    expect(footstepTimedEvents(horizontal(1, 60)).find((e) => e.kind === 'step')?.action).toBe('walk')
    expect(footstepTimedEvents(horizontal(2.2, 60)).find((e) => e.kind === 'step')?.action).toBe('run')
    expect(footstepTimedEvents(horizontal(3, 60)).find((e) => e.kind === 'step')?.action).toBe('sprint')
  })
})

describe('footstepTimedEvents — steps where the legs plant a foot', () => {
  const steps = (input: FootstepInput) => footstepTimedEvents(input).filter((e) => e.kind === 'step')
  const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i])
  // The GLB's strides (footstepPhase.ts): a step every half stride of ground.
  const RUN_STRIDE = 1.5327
  const SPRINT_STRIDE = 1.6319
  const CROUCH_STRIDE = 0.6182

  it('a run at the run clip\'s own speed steps every 367 ms (22-frame cycle, two plants)', () => {
    const speed = RUN_STRIDE / (22 / 30)
    const run = steps(horizontal(speed, 150))
    expect(run.every((e) => e.action === 'run')).toBe(true)
    expect(run.length).toBeGreaterThanOrEqual(7)
    for (const g of gaps(run.map((e) => e.timeMs)).slice(1)) expect(g).toBeCloseTo(366.67, 0)
  })

  it('the steps follow the ground, not the clock: a faster run steps more often, half a stride apart', () => {
    for (const speed of [2.2, 2.6]) {
      const run = steps(horizontal(speed, 200))
      for (const g of gaps(run.map((e) => e.timeMs)).slice(1)) expect(g).toBeCloseTo(((RUN_STRIDE / 2) / speed) * 1000, 0)
    }
  })

  it('a sprint (the film\'s sprint stance) steps every half sprint stride', () => {
    const input = { ...horizontal(2.9, 150), stances: [{ kind: 'sprint', t0: 0, t1: 150 }] }
    const sprint = steps(input)
    expect(sprint.every((e) => e.action === 'sprint')).toBe(true)
    // Past the stance's 150 ms fade in, the sprint clip alone sets the stride.
    for (const g of gaps(sprint.filter((e) => e.timeMs > 400).map((e) => e.timeMs))) expect(g).toBeCloseTo(((SPRINT_STRIDE / 2) / 2.9) * 1000, 0)
  })

  it('a crouch walk (the crouch stance) plays the shuffle every half crouch stride', () => {
    const input = { ...horizontal(0.8, 200), stances: [{ kind: 'crouch', t0: 0, t1: 200 }] }
    const crouch = steps(input)
    expect(crouch.every((e) => e.action === 'shuffle')).toBe(true)
    for (const g of gaps(crouch.filter((e) => e.timeMs > 400).map((e) => e.timeMs))) expect(g).toBeCloseTo(((CROUCH_STRIDE / 2) / 0.8) * 1000, 0)
  })

  it('every step sits on a foot plant of the body\'s phase clock, alternating feet', () => {
    const input = horizontal(2.2, 150)
    const clock = defaultClock(input)
    const run = steps(input)
    run.forEach((e, i) => {
      const phase = phaseAt(clock, e.timeMs / FRAME_MS)
      expect(phase * 2).toBeCloseTo(Math.round(phase * 2), 4)
      if (i > 0) expect(Math.round(phase * 2) - Math.round(phaseAt(clock, run[i - 1].timeMs / FRAME_MS) * 2)).toBe(1)
    })
  })

  it('a start after a stop: the legs stand on the left foot, the right foot plants first', () => {
    // Still for 1 s (50 frames), then a run.
    const step = 2.2 * (FRAME_MS / 1000)
    const points = Array.from({ length: 151 }, (_, i) => ({ t: i, x: Math.max(0, i - 50) * step, y: 0 }))
    const input = { points, stances: [], frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' }
    const first = steps(input)[0]
    expect(first.timeMs).toBeGreaterThan(50 * FRAME_MS)
    expect(phaseAt(defaultClock(input), first.timeMs / FRAME_MS)).toBeCloseTo(0.5, 4)
  })

  it('a jump keeps the legs\' phase: the steps after the landing stay on its plants, none in the air', () => {
    const step = 2.2 * (FRAME_MS / 1000)
    const points = Array.from({ length: 101 }, (_, i) => ({ t: i, x: i * step, y: 0, z: i >= 20 && i <= 40 ? Math.sin(((i - 20) / 20) * Math.PI) : 0 }))
    const input = { points, stances: [{ kind: 'jumpDerived', t0: 20, t1: 40 }], frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' }
    const clock = defaultClock(input)
    const all = steps(input)
    expect(all.filter((e) => e.timeMs > 20 * FRAME_MS && e.timeMs <= 40 * FRAME_MS)).toHaveLength(0)
    const after = all.filter((e) => e.timeMs > 40 * FRAME_MS)
    expect(after.length).toBeGreaterThan(0)
    for (const e of after) {
      const phase = phaseAt(clock, e.timeMs / FRAME_MS)
      expect(phase * 2).toBeCloseTo(Math.round(phase * 2), 4)
    }
  })

  it('a clamber plays no step', () => {
    const input = { ...horizontal(2.2, 100), stances: [{ kind: 'clamber', t0: 0, t1: 100 }] }
    expect(steps(input)).toHaveLength(0)
  })

  it('a seek into the middle of a run hears the same steps as playing from the start', () => {
    // The steps are one pure timeline of the whole film: a seek to 1.5 s reads the same events
    // the play from 0 reaches there.
    const fromStart = steps(horizontal(2.2, 150))
    const seekMs = 1500
    const afterSeek = steps(horizontal(2.2, 150)).filter((e) => e.timeMs >= seekMs)
    expect(afterSeek.length).toBeGreaterThan(0)
    expect(afterSeek.map((e) => e.timeMs)).toEqual(fromStart.filter((e) => e.timeMs >= seekMs).map((e) => e.timeMs))
  })
})

describe('footstepTimedEvents — the silences', () => {
  it('a stationary player makes NO step', () => {
    expect(footstepTimedEvents({ points: Array.from({ length: 50 }, (_, i) => ({ t: i, x: 5, y: 5 })), stances: [], frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })).toHaveLength(0)
  })

  it('a player fully in the air makes NO step (only the jump)', () => {
    const points = Array.from({ length: 40 }, (_, i) => ({ t: i, x: i * 0.2, y: 0, z: Math.sin((i / 39) * Math.PI) * 2 }))
    const stances = [{ kind: 'jumpDerived', t0: 0, t1: 39 }]
    const events = footstepTimedEvents({ points, stances, frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    expect(events.filter((e) => e.kind === 'step')).toHaveLength(0)
    expect(events.some((e) => e.kind === 'jump')).toBe(true)
  })
})

describe('footstepTimedEvents — the slide', () => {
  it('marks one slide_outof at the start and one slide_into 300 ms into the slide, nothing after', () => {
    const speed = 6
    const step = speed * (FRAME_MS / 1000)
    const points = Array.from({ length: 60 }, (_, i) => ({ t: i, x: i * step, y: 0 }))
    const stances = [{ kind: 'slide', t0: 10, t1: 40 }]
    const events = footstepTimedEvents({ points, stances, frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    const slides = events.filter((e) => e.kind === 'slide')
    // The surface's slide take (the slide_outof) is the slide's own scrape: heard while sliding.
    expect(slides.map((e) => [e.action, e.timeMs])).toEqual([['slide_into', 10 * FRAME_MS + 300], ['slide_outof', 10 * FRAME_MS]])
    // No ordinary steps while sliding.
    expect(events.filter((e) => e.kind === 'step' && e.timeMs >= 10 * FRAME_MS && e.timeMs <= 40 * FRAME_MS)).toHaveLength(0)
  })

  it('plays the slide_outof as the surface\'s own slide take, the event\'s takes without one', () => {
    const outof = [{ timeMs: 0, kind: 'slide' as const, action: 'slide_outof', xuid: 'P', position: { x: 0, y: 0 } }]
    expect(footstepReplayEvents(MANIFEST, 'default', outof, null).map((e) => e.stem)).toEqual(['foot_slide'])
    expect(footstepReplayEvents(MANIFEST, 'rock', outof, null).map((e) => e.stem)).toEqual(['move_slide_outof'])
  })

  it('plays one slide_outof when a slide is cut short by a jump', () => {
    const speed = 6
    const step = speed * (FRAME_MS / 1000)
    const points = Array.from({ length: 60 }, (_, i) => ({ t: i, x: i * step, y: 0, z: i < 40 ? 0 : (i - 40) * 0.2 }))
    const stances = [{ kind: 'slide', t0: 10, t1: 30 }, { kind: 'jumpDerived', t0: 31, t1: 45 }]
    const events = footstepTimedEvents({ points, stances, frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    const outof = events.filter((e) => e.kind === 'slide' && e.action === 'slide_outof')
    expect(outof).toHaveLength(1)
    // It fires at the slide's start; the take-off adds none.
    expect(outof[0].timeMs).toBe(10 * FRAME_MS)
  })
})

describe('footstepTimedEvents — the landing', () => {
  /** A jump: z rises then falls over frames, airborne across the whole arc. */
  function jump(peak: number) {
    const points = Array.from({ length: 21 }, (_, i) => ({ t: i, x: i * 0.1, y: 0, z: peak * Math.sin((i / 20) * Math.PI) }))
    const stances = [{ kind: 'jumpDerived', t0: 1, t1: 19 }]
    return { points, stances }
  }

  it('a low fall lands softly', () => {
    const { points, stances } = jump(0.8)
    const events = footstepTimedEvents({ points, stances, frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    expect(events.filter((e) => e.kind === 'land' && e.action === 'land')).toHaveLength(1)
    expect(events.some((e) => e.action === 'landhard')).toBe(false)
  })

  it('a high fall lands hard', () => {
    const { points, stances } = jump(3)
    const events = footstepTimedEvents({ points, stances, frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    expect(events.filter((e) => e.kind === 'land' && e.action === 'landhard')).toHaveLength(1)
  })

  it('a walk-off fall lands with no jump-up', () => {
    const points = Array.from({ length: 30 }, (_, i) => ({ t: i, x: i * 0.05, y: 0, z: i <= 10 ? 0 : i >= 20 ? -1.2 : -(i - 10) * 0.12 }))
    const events = footstepTimedEvents({ points, stances: [{ kind: 'fall', t0: 10, t1: 19 }], frameIntervalMs: FRAME_MS, xuid: 'P', surface: 'default' })
    expect(events.some((e) => e.kind === 'jump')).toBe(false)
    expect(events.filter((e) => e.kind === 'land').map((e) => [e.action, e.timeMs])).toEqual([['land', 20 * FRAME_MS]])
  })
})

describe('footstepSoundEvents — the air from the film', () => {
  it("lands the film's jump actions and its walk-off falls (no jumpDerived stance)", () => {
    // 33 ms frames. A jump action at frame 20 (rises 0.9 u, back down by frame 40), then a walk-off
    // fall from frame 70: 1.5 u at the player's gravity, on the ground again at frame 91 (a steady
    // 4.5 u/s descent would be faster than a free fall: a walk down a slope, `fasterThanFreeFall`).
    const fall = (t: number) => -(PLAYER_GRAVITY / 2) * ((t - 70) * 0.033) ** 2
    const z = (t: number) => (t > 20 && t < 40 ? 0.9 * Math.sin(((t - 20) / 20) * Math.PI) : t <= 70 ? 0 : Math.max(-1.5, fall(t)))
    const doc = testReplayDoc({
      frameIntervalMs: 33,
      tracks: [{ slot: 1, team: 0, xuid: 'ME', startFrame: 0, endFrame: 120,
        points: Array.from({ length: 121 }, (_, t) => ({ t, x: 0, y: 0, z: z(t), h: 0 })) }],
      actions: [{ kind: 'jump', slot: 1, t: 20, ms: 20 * 33 }],
    })
    const events = footstepSoundEvents(MANIFEST, doc, 'default', null)
    expect(events.filter((e) => e.stem === 'move_jumpup')).toHaveLength(1)
    const lands = events.filter((e) => e.stem === 'move_land').map((e) => Math.round(e.ms / 33))
    expect(lands).toHaveLength(2)
    expect(lands[0]).toBeGreaterThanOrEqual(38)
    expect(lands[0]).toBeLessThanOrEqual(42)
    expect(lands[1]).toBe(91)
  })
})

describe('footstepReplayEvents — the take and the place', () => {
  it('picks the SAME take for the same event (deterministic, live and export agree)', () => {
    const timed = footstepTimedEvents(horizontal(2, 120))
    const a = footstepReplayEvents(MANIFEST, 'default', timed, null)
    const b = footstepReplayEvents(MANIFEST, 'default', timed, null)
    expect(a.map((e) => e.stem)).toEqual(b.map((e) => e.stem))
    expect(a.every((e) => e.gainDb === FOOTSTEP_GAIN_DB)).toBe(true)
    // Marked for the voice ceiling: a step takes only a step's slot (`admitVoice`).
    expect(a.every((e) => e.footstep === true)).toBe(true)
  })

  it('draws across takes deterministically when there are several', () => {
    const manifest: FootstepManifest = {
      version: 1,
      feet: { default: { walk: { takes: [{ file: 'foot_a.ogg', media: 1, durationMs: 1 }, { file: 'foot_b.ogg', media: 2, durationMs: 1 }, { file: 'foot_c.ogg', media: 3, durationMs: 1 }] } } },
      movement: {},
    }
    const timed = footstepTimedEvents(horizontal(1, 200))
    const stems = footstepReplayEvents(manifest, 'default', timed, null).map((e) => e.stem)
    expect(new Set(stems).size).toBeGreaterThan(1)
    // Stable: the same input draws the same sequence again.
    expect(footstepReplayEvents(manifest, 'default', timed, null).map((e) => e.stem)).toEqual(stems)
  })

  it('plays one take of every layer, at the game\'s volume and with its falloff', () => {
    const fall: FootstepManifest['falloffs'] = { aa: { volume: [[0, 0, 4], [10, -1, 4]] }, bb: { volume: [[0, 0, 4], [18, -1, 4]] } }
    const manifest: FootstepManifest = {
      version: 3,
      feet: {
        default: {
          run: {
            takes: [
              { file: 'foot_a.ogg', media: 1, durationMs: 1, gainDb: -11, falloff: 'aa' },
              { file: 'foot_b.ogg', media: 2, durationMs: 1, gainDb: -11, falloff: 'aa' },
              { file: 'foot_c.ogg', media: 3, durationMs: 1, gainDb: -20, falloff: 'bb' },
            ],
            layers: [[0, 1], [2]],
          },
        },
      },
      movement: {},
      falloffs: fall,
    }
    const timed = footstepTimedEvents(horizontal(2.2, 60)).filter((e) => e.kind === 'step').slice(0, 1)
    const placed = footstepReplayEvents(manifest, 'default', timed, null)
    expect(placed).toHaveLength(2)
    expect(placed[0].gainDb).toBe(-11)
    expect(['foot_a', 'foot_b']).toContain(placed[0].stem)
    expect(placed[0].falloff).toEqual(fall.aa.volume)
    expect(placed[1]).toMatchObject({ stem: 'foot_c', gainDb: -20, falloff: fall.bb.volume })
    expect(placed.every((e) => e.at !== undefined && e.ms === placed[0].ms)).toBe(true)
    // The followed player's own steps: the same layers, unplaced, no falloff.
    const own = footstepReplayEvents(manifest, 'default', timed, 'P')
    expect(own).toHaveLength(2)
    expect(own.every((e) => e.at === undefined && e.falloff === undefined)).toBe(true)
  })

  it('plays the first-person slide for the followed player, the third-person one for others, each at its delay', () => {
    const manifest: FootstepManifest = {
      version: 13,
      feet: {
        default: {
          slide: {
            takes: [
              { file: 'foot_s1.ogg', media: 1, durationMs: 1, gainDb: -7 },
              { file: 'foot_s2.ogg', media: 2, durationMs: 1, gainDb: -7 },
            ],
            layers: [[0, 1], [1, 0]],
            delays: [250, 250],
          },
        },
      },
      movement: { slide_into: { takes: [{ file: 'foot_i3p.ogg', media: 3, durationMs: 1 }] } },
      feetFirstPerson: { default: { slide: { takes: [{ file: 'foot_f1.ogg', media: 4, durationMs: 1, gainDb: -3, delayMs: 10 }], layers: [[0]], delays: [250] } } },
      movementFirstPerson: { slide_into: { takes: [{ file: 'foot_i1p.ogg', media: 5, durationMs: 1, gainDb: -17 }] } },
    }
    const at = { x: 0, y: 0, z: 0 }
    const timed: FootstepTimedEvent[] = [
      { timeMs: 1000, kind: 'slide', action: 'slide_outof', xuid: 'P', position: at },
      { timeMs: 1300, kind: 'slide', action: 'slide_into', xuid: 'P', position: at },
    ]
    const own = footstepReplayEvents(manifest, 'default', timed, 'P')
    expect(own.map((e) => [e.stem, e.ms, e.at])).toEqual([['foot_f1', 1260, undefined], ['foot_i1p', 1300, undefined]])
    const other = footstepReplayEvents(manifest, 'default', timed, 'Q')
    expect(other.map((e) => e.ms)).toEqual([1250, 1250, 1300])
    for (const e of other.slice(0, 2)) expect(['foot_s1', 'foot_s2']).toContain(e.stem)
    expect(other[2].stem).toBe('foot_i3p')
    expect(other.every((e) => e.at !== undefined)).toBe(true)
  })

  it("the followed player's own run step plays its one first-person layer, never the world's three", () => {
    // The game's run tag a25b3e34: 3P event 2ae5030d has three layers, 1P event 57e1965e has one.
    const take = (file: string, media: number, gainDb: number) => ({ file, media, durationMs: 1, gainDb, busDb: -5 })
    const manifest: FootstepManifest = {
      version: 26,
      feet: { default: { run: { takes: [take('foot_a.ogg', 1, -12.6), take('foot_b.ogg', 2, -6), take('foot_c.ogg', 3, -3.6)], layers: [[0], [1], [2]] } } },
      movement: {},
      feetFirstPerson: { default: { run: { takes: [take('foot_p.ogg', 4, -15.7)], layers: [[0]] } } },
    }
    const timed: FootstepTimedEvent[] = [{ timeMs: 500, kind: 'step', action: 'run', xuid: 'P', position: { x: 0, y: 0, z: 0 } }]
    const own = footstepReplayEvents(manifest, 'default', timed, 'P')
    expect(own.map((e) => [e.stem, e.at])).toEqual([['foot_p', undefined]])
    const other = footstepReplayEvents(manifest, 'default', timed, 'Q')
    expect(other.map((e) => e.stem)).toEqual(['foot_a', 'foot_b', 'foot_c'])
  })

  it("another player's run step plays only the world layers the game's gates let through (manifest 27)", () => {
    // The game's run tag a25b3e34, event 2ae5030d (libtool sound a25b3e34 -tree, -who-plays -props).
    const take = (file: string, media: number, gainDb: number) => ({ file, media, durationMs: 1, gainDb, busDb: -5 })
    const team = { rtpc: 'team_allegiance', rtpcId: 'd4d4bef6', param: 'volume', scaling: 2, on: '1b9bf3a9', points: [[0, 0, 4], [0.5, 0, 4], [0.5, -1, 4], [1, -1, 4]] as [number, number, number][] }
    // An unnamed curve on the chain (289657e2's 8f1c1cc0): no value given, skipped.
    const other = { rtpcId: '8f1c1cc0', param: 'volume', scaling: 2, on: '289657e2', points: [[0, 0, 4], [1, -0.75, 4]] as [number, number, number][] }
    const occA = { rtpc: 'occlusion', rtpcId: '0af62540', param: 'volume', scaling: 2, on: '31f5c330', points: [[0, 0, 4], [5, -1, 9], [100, -1, 4]] as [number, number, number][] }
    const occB = { rtpc: 'occlusion', rtpcId: '0af62540', param: 'volume', scaling: 2, on: '283ac05e', points: [[0, -1, 4], [5, 0, 9], [100, 0, 4]] as [number, number, number][] }
    const height = { rtpc: 'height_above_listener', rtpcId: '006c582d', param: 'volume', scaling: 2, on: '283ac05e', points: [[-10, -1, 4], [-1, -1, 4], [0, 0, 4], [1, -1, 4], [10, -1, 4]] as [number, number, number][] }
    const manifest: FootstepManifest = {
      version: 27,
      feet: { default: { run: {
        takes: [take('foot_a.ogg', 1, -12.6), take('foot_b.ogg', 2, -6), take('foot_c.ogg', 3, -3.6)],
        layers: [[0], [1], [2]],
        rtpcs: [[team, other], [occA, other], [height, occB]],
      } } },
      movement: {},
    }
    const timed: FootstepTimedEvent[] = [{ timeMs: 500, kind: 'step', action: 'run', xuid: 'P', position: { x: 0, y: 0, z: 0 } }]
    const out = footstepReplayEvents(manifest, 'default', timed, 'Q')
    // team_allegiance 1 silences foot_a, Occlusion 0 silences foot_c: foot_b alone, at its own level.
    expect(out.map((e) => [e.stem, e.gainDb])).toEqual([['foot_b', -6 + busPathDb(-5)]])
  })

  it('a height_above_listener gate is read at play time against the listener', () => {
    const height = { rtpcId: '006c582d', param: 'volume', scaling: 2, points: [[-10, -1, 4], [-1, -1, 4], [0, 0, 4], [1, -1, 4], [10, -1, 4]] as [number, number, number][] }
    const at = { x: 0, y: 0, z: 2 }
    expect(listenerHeightGain({ at, heightGate: [height] }, { x: 0, y: 0, heading: 0, z: 2 })).toBe(1)
    expect(listenerHeightGain({ at, heightGate: [height] }, { x: 0, y: 0, heading: 0, z: 1.5 })).toBeCloseTo(0.5)
    expect(listenerHeightGain({ at, heightGate: [height] }, { x: 0, y: 0, heading: 0, z: 0 })).toBe(0)
    expect(listenerHeightGain({ at, heightGate: [height] }, { x: 0, y: 0, heading: 0 })).toBe(1)
    expect(listenerHeightGain({ at }, { x: 0, y: 0, heading: 0, z: 0 })).toBe(1)
  })

  it('with nobody followed, every step is placed', () => {
    const timed = footstepTimedEvents(horizontal(1, 120))
    const events = footstepReplayEvents(MANIFEST, 'default', timed, null)
    expect(events.length).toBeGreaterThan(0)
    expect(events.every((e) => e.at !== undefined)).toBe(true)
  })

  it('the followed player is unplaced; every other player is', () => {
    const doc = testReplayDoc({
      frameIntervalMs: FRAME_MS,
      tracks: [
        { slot: 1, team: -1, xuid: 'ME', points: Array.from({ length: 61 }, (_, i) => ({ t: i, x: i * 0.04, y: 0 })), startFrame: 0, endFrame: 60 },
        { slot: 2, team: -1, xuid: 'OTHER', points: Array.from({ length: 61 }, (_, i) => ({ t: i, x: 4 + i * 0.04, y: 3 })), startFrame: 0, endFrame: 60 },
      ],
    })
    const events = footstepSoundEvents(MANIFEST, doc, 'default', 'ME')
    expect(events.filter((e) => e.ms >= 0 && e.at === undefined).length).toBeGreaterThan(0)
    const me = events.filter((e) => e.stem !== undefined).length
    expect(me).toBeGreaterThan(0)
    // OTHER's steps carry a place; ME's do not.
    const withPlace = events.filter((e) => e.at).length
    const withoutPlace = events.filter((e) => !e.at).length
    expect(withPlace).toBeGreaterThan(0)
    expect(withoutPlace).toBeGreaterThan(0)
  })
})

describe('the mix', () => {
  it('footsteps enter the export in the effects family, a bit under gunfire', () => {
    const doc = testReplayDoc({
      frameIntervalMs: FRAME_MS,
      tracks: [{ slot: 1, team: -1, xuid: 'ME', points: Array.from({ length: 121 }, (_, i) => ({ t: i, x: i * 0.04, y: 0 })), startFrame: 0, endFrame: 120 }],
    })
    const events = footstepSoundEvents(MANIFEST, doc, 'default', 'ME')
    expect(events.length).toBeGreaterThan(0)
    const mixed = planAudioMix(events, { startMs: 0, endMs: events[events.length - 1].ms + 1000 }, { variationPercent: 0 })
    expect(mixed.length).toBeGreaterThan(0)
    expect(mixed.every((s) => s.family === 'sfx')).toBe(true)
    expect(mixed.every((s) => s.footstep === true)).toBe(true)
  })
})
