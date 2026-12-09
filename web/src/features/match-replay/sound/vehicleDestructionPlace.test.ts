// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { buildSoundTimeline } from './replaySound'

/** A document with one destroyed Ghost and nothing else: every other list empty, every other field absent. */
function docWithDestroyedGhost(): ReplayDocumentReady {
  const doc: Record<string | symbol, unknown> = {
    frameIntervalMs: 1000 / 30,
    frameCount: 200,
    tracks: [],
    shots: [],
    vehicles: [
      {
        slot: 700, gen: 1, t0: 0, t1: 90, t1max: 90, end: 'destroyed', tEnd: 60, family: 'ghost', rides: [],
        samples: [{ t: 0, x: 0, y: 0 }, { t: 60, x: 12, y: -4 }],
      },
    ],
  }
  const EMPTY_LISTS = /s$|Episodes$|Changes$|Timeline$/
  return new Proxy(doc, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' && EMPTY_LISTS.test(k) ? [] : undefined),
  }) as unknown as ReplayDocumentReady
}

describe('vehicle destruction sound', () => {
  it('is placed where the vehicle is at its destruction', () => {
    const only = { weapon: true, grenade: false, melee: false, equipment: false, objective: false, announcer: false }
    const events = buildSoundTimeline(docWithDestroyedGhost(), [], only).filter((e) => e.vehicleDestroyed)
    expect(events).toHaveLength(1)
    expect(events[0].stem).toBe('ghost')
    expect(events[0].at).toEqual({ x: 12, y: -4 })
  })
})
