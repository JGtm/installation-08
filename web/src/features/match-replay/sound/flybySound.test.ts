// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { OTHER_SHOOTER_GAIN_DB } from './fireBurstSound'
import { FLYBY_EYE_HEIGHT, flybySoundEvents } from './flybySound'
import type { FootstepManifest } from './footstepManifest'
import { FALLOFF_UNITS_PER_WORLD_UNIT } from './soundSpatial'

const FRAME_MS = 1000 / 30

const EMPTY_LISTS = /s$|Episodes$|Changes$|Timeline$/

/** A document's proxy: an absent array key reads as an empty list. */
function asDoc(d: Record<string | symbol, unknown>): ReplayDocumentReady {
  return new Proxy(d, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' && EMPTY_LISTS.test(k) ? [] : undefined),
  }) as unknown as ReplayDocumentReady
}

/**
 * Shooter A at the origin aiming along +x; the followed player B at x = 10, `side` units off the
 * line. The raw object is returned: a test may add lives and damages to it before wrapping it.
 */
function doc(shot: Record<string, unknown>, side = 1): Record<string, unknown> {
  const life = (slot: number, xuid: string, x: number, y: number) => ({ slot, xuid, startFrame: 0, endFrame: 100, points: [{ t: 0, x, y, z: 0 }, { t: 100, x, y, z: 0 }] })
  return {
    frameIntervalMs: FRAME_MS,
    frameCount: 100,
    tracks: [life(1, 'A', 0, 0), life(2, 'B', 10, side)],
    shots: [{ t: 30, o: 5, slot: 1, x: 0, y: 0, h: 0, p: 0, w: 'w1', ...shot }],
    weaponLabels: { w1: { key: 'hinf_bandit' } },
  }
}

const take = (file: string, gainDb: number) => ({ file, media: 1, durationMs: 200, gainDb, falloff: 'f' })
const MANIFEST: FootstepManifest = {
  version: 8,
  feet: {},
  movement: {},
  flybys: { hinf_bandit: { takes: [take('foot_00000001.ogg', -30), take('foot_00000002.ogg', -30)] } },
  // Full level to 5 units, silent from 8.
  falloffs: { f: { volume: [[0, 0, 4], [5 * FALLOFF_UNITS_PER_WORLD_UNIT, 0, 4], [8 * FALLOFF_UNITS_PER_WORLD_UNIT, -1, 4]] } },
}

describe('flybySoundEvents', () => {
  it('plays a round passing the followed player at its closest point, at the shot time', () => {
    const out = flybySoundEvents(asDoc(doc({})), MANIFEST, 'B')
    expect(out).toHaveLength(1)
    expect(out[0].ms).toBeCloseTo(30 * FRAME_MS + 5, 6)
    expect(out[0].at).toEqual({ x: 10, y: 0, z: FLYBY_EYE_HEIGHT })
    expect(out[0].variants).toEqual(['foot_00000001', 'foot_00000002'])
    expect(out[0].gainDb).toBeCloseTo(OTHER_SHOOTER_GAIN_DB, 6)
    expect(out[0].weapon).toBe('hinf_bandit')
  })

  it('is silent for the followed player\'s own shot, a hit, a listener behind, a far miss, or no aim', () => {
    expect(flybySoundEvents(asDoc(doc({})), MANIFEST, 'A')).toEqual([])
    expect(flybySoundEvents(asDoc(doc({}, 0.1)), MANIFEST, 'B')).toEqual([])
    expect(flybySoundEvents(asDoc(doc({ h: 180 })), MANIFEST, 'B')).toEqual([])
    expect(flybySoundEvents(asDoc(doc({}, 9)), MANIFEST, 'B')).toEqual([])
    expect(flybySoundEvents(asDoc(doc({ h: undefined })), MANIFEST, 'B')).toEqual([])
    expect(flybySoundEvents(asDoc(doc({})), MANIFEST, null)).toEqual([])
  })

  it('keeps the game balance against the weapon\'s own shot', () => {
    const withShot: FootstepManifest = { ...MANIFEST, shots: { hinf_bandit: { takes: [take('foot_00000003.ogg', -10)] } } }
    const [e] = flybySoundEvents(asDoc(doc({})), withShot, 'B')
    expect(e.gainDb).toBeCloseTo(OTHER_SHOOTER_GAIN_DB - 20, 6)
  })

  it('times the enter and exit by the round\'s travel to the closest point', () => {
    // Round speed 10 u/s: the closest point at x 10 is 1000 ms after the shot, the trigger
    // radius 8, the miss 1, the half-chord sqrt(63) (85.7 ms).
    const manifest: FootstepManifest = { ...MANIFEST, flybySpeeds: { hinf_bandit: 10 }, flybyExits: { hinf_bandit: { takes: [take('foot_00000009.ogg', -30)] } } }
    const out = flybySoundEvents(asDoc(doc({})), manifest, 'B')
    expect(out).toHaveLength(2)
    const [enter, exit] = out
    expect(enter.ms).toBeCloseTo(30 * FRAME_MS + 5 + 1000 - Math.sqrt(63) * 100, 4)
    expect(exit.ms).toBeCloseTo(30 * FRAME_MS + 5 + 1000 + Math.sqrt(63) * 100, 4)
    expect(enter.at).toEqual({ x: 10, y: 0, z: FLYBY_EYE_HEIGHT })
    expect(exit.at).toEqual({ x: 10, y: 0, z: FLYBY_EYE_HEIGHT })
    expect(exit.stem).toBe('foot_00000009')
    expect(enter.variants).toEqual(['foot_00000001', 'foot_00000002'])
  })

  it('keeps the exit 6 dB under the enter, with and without an extracted shot', () => {
    // The exit entry is authored 6 dB under the enter (-36 against -30). Whatever the reference
    // peak (the shot when extracted, the enter otherwise), the gap is the authored one.
    const manifest: FootstepManifest = { ...MANIFEST, flybyExits: { hinf_bandit: { takes: [take('foot_00000009.ogg', -36)] } } }
    const outNoShot = flybySoundEvents(asDoc(doc({})), manifest, 'B')
    expect(outNoShot).toHaveLength(2)
    const noShot = new Map(outNoShot.map((e) => [e.stem, e]))
    expect((noShot.get('foot_00000001')?.gainDb ?? 0) - (noShot.get('foot_00000009')?.gainDb ?? 0)).toBeCloseTo(6, 6)
    const withShot: FootstepManifest = { ...manifest, shots: { hinf_bandit: { takes: [take('foot_00000003.ogg', -10)] } } }
    const outShot = flybySoundEvents(asDoc(doc({})), withShot, 'B')
    expect(outShot).toHaveLength(2)
    const shot = new Map(outShot.map((e) => [e.stem, e]))
    expect((shot.get('foot_00000001')?.gainDb ?? 0) - (shot.get('foot_00000009')?.gainDb ?? 0)).toBeCloseTo(6, 6)
  })

  it('has a round inside the trigger radius enter at the shot time', () => {
    // A round at 0.4 u/s: the closest point (10 u) is 25000 ms after the shot, but the half-chord
    // (21432 ms) is smaller, so the round reaches the trigger radius only 3568 ms after the shot
    // (tC - half, clamped to the shot time): the enter lags the shot, never before it.
    const manifest: FootstepManifest = { ...MANIFEST, flybySpeeds: { hinf_bandit: 0.4 }, flybyExits: { hinf_bandit: { takes: [take('foot_00000009.ogg', -30)] } } }
    const [enter] = flybySoundEvents(asDoc(doc({})), manifest, 'B')
    expect(enter.ms).toBeCloseTo(30 * FRAME_MS + 5 + 25000 - Math.sqrt(63) * 2500, 4)
    expect(enter.ms).toBeGreaterThan(30 * FRAME_MS + 5)
  })

  it('is silent when the round stopped in another player between the shooter and the listener', () => {
    // The victim at x 5 is between the shooter and the line (10); the round never reaches the
    // listener.
    const d = doc({}, 1)
    d.tracks = [
      { slot: 1, xuid: 'A', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 0, y: 0, z: 0 }, { t: 100, x: 0, y: 0, z: 0 }] },
      { slot: 2, xuid: 'B', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 10, y: 1, z: 0 }, { t: 100, x: 10, y: 1, z: 0 }] },
      { slot: 3, xuid: 'C', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 5, y: 0, z: 0 }, { t: 100, x: 5, y: 0, z: 0 }] },
    ]
    d.damages = [{ t: 30, slot: 3, by: 1 }]
    expect(flybySoundEvents(asDoc(d), MANIFEST, 'B')).toEqual([])
  })

  it('uses the enter\'s own max radius as the trigger when smaller than the falloff reach', () => {
    // The falloff (`f`) is silent from 8; a max radius of 3 caps the trigger well short of that.
    const manifest: FootstepManifest = {
      ...MANIFEST,
      flybys: { hinf_bandit: { takes: [take('foot_00000001.ogg', -30), take('foot_00000002.ogg', -30)], maxRadius: 3 } },
    }
    // A miss of 5 is inside the falloff's reach (8) but outside the max radius (3): no flyby.
    expect(flybySoundEvents(asDoc(doc({}, 5)), manifest, 'B')).toEqual([])
    // A miss of 2 is inside the max radius: the flyby plays, and carries the max radius along.
    const out = flybySoundEvents(asDoc(doc({}, 2)), manifest, 'B')
    expect(out).toHaveLength(1)
    expect(out[0].maxRadius).toBe(3)
  })

  it('is not silent when the round stopped in another player beyond the listener', () => {
    // The victim at x 20 is past the listener's line: the round passed the followed player.
    const d = doc({}, 1)
    d.tracks = [
      { slot: 1, xuid: 'A', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 0, y: 0, z: 0 }, { t: 100, x: 0, y: 0, z: 0 }] },
      { slot: 2, xuid: 'B', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 10, y: 1, z: 0 }, { t: 100, x: 10, y: 1, z: 0 }] },
      { slot: 3, xuid: 'C', startFrame: 0, endFrame: 100, points: [{ t: 0, x: 20, y: 0, z: 0 }, { t: 100, x: 20, y: 0, z: 0 }] },
    ]
    d.damages = [{ t: 30, slot: 3, by: 1 }]
    const out = flybySoundEvents(asDoc(d), MANIFEST, 'B')
    expect(out).toHaveLength(1)
  })
})
