// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { beatOf } from './gpuHeartbeat3d'

describe('beatOf', () => {
  const ready = { route: 'match', matchId: 'm1', match: { stage: 'ready' } }

  it('is armed only while the match is ready and frames come', () => {
    expect(beatOf(ready, true, 123)).toEqual({ armed: true, matchId: 'm1', readyAt: 123 })
    expect(beatOf(ready, false, 123).armed).toBe(false)
  })

  it('is never armed during a load or off the match', () => {
    for (const stage of ['document', 'map-check', 'map-build', 'quality-choice', 'scene', 'countdown', 'error']) {
      expect(beatOf({ ...ready, match: { stage } }, true, 1)).toEqual({ armed: false, matchId: '', readyAt: 0 })
    }
    expect(beatOf({ ...ready, route: 'list' }, true, 1).armed).toBe(false)
    expect(beatOf({ route: 'match', match: { stage: 'ready' } }, true, 1).armed).toBe(false)
    expect(beatOf(undefined, true, 1).armed).toBe(false)
  })
})
