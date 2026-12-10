// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** pathCheck.test.ts — the script's path against a fake map (one wall). */
import { expect, it } from 'vitest'

import type { CameraScript, ScriptSubjects, ScriptVec3 } from '../scene3d/cameraScript3d'
import type { SightCast } from '../scene3d/cameraSight3d'
import { blockedMoves } from './pathCheck'

/** A wall: the plane x = 5 (game axes), infinite. A ray hits it where it crosses x = 5 within [near, far]. */
const wall: SightCast = (origin, dir, near, far) => {
  if (Math.abs(dir[0]) < 1e-9) return null
  const d = (5 - origin[0]) / dir[0]
  return d >= near && d <= far ? d : null
}
const subjects: ScriptSubjects = { feetAt: () => null }
const w = (point: ScriptVec3) => ({ at: 'world' as const, point })

it('marks the move whose camera sees the wall between it and its subject, and only that move', () => {
  // The subject is at x = 20. From x = 0 to 4 the wall at x = 5 is between; from 6 on it is not.
  const look = w([20, 0, 0])
  const script: CameraScript = {
    version: 1,
    matchId: 'm',
    name: 's',
    pace: 'keys',
    keys: [
      { t: 0, pos: w([0, 0, 0]), look },
      { t: 2000, pos: w([4, 0, 0]), look },
      { t: 4000, pos: w([10, 0, 0]), look },
      { t: 6000, pos: w([14, 0, 0]), look },
    ],
  }
  const moves = blockedMoves(script, subjects, wall)
  expect(moves[0]).toMatchObject({ fromMs: 0, share: 1 })
  expect(moves[1]).not.toBeNull()
  expect(moves[1]!.share).toBeGreaterThan(0)
  expect(moves[1]!.share).toBeLessThan(1)
  expect(moves[2]).toBeNull()
  expect(moves[3]).toBeNull()
})

it('a cutaway (near) past the wall clears it, and a move into a cut is not checked', () => {
  const look = w([20, 0, 0])
  const script: CameraScript = {
    version: 1,
    matchId: 'm',
    name: 's',
    keys: [
      { t: 0, pos: w([0, 0, 0]), look, near: 6 },
      { t: 2000, pos: w([1, 0, 0]), look },
      { t: 2000, pos: w([0, 0, 0]), look, ease: 'cut' },
      { t: 4000, pos: w([1, 0, 0]), look },
    ],
  }
  const moves = blockedMoves(script, subjects, wall)
  expect(moves[0]).toBeNull()
  expect(moves[1]).toBeNull()
  expect(moves[2]).not.toBeNull()
})
