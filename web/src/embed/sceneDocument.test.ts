// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The host entry prepares the document the way the standalone fetch boundary does: the published decoder's
 * channel names (`damage`, `gestures`, `reloads`, `vitals`, `crouchCommand`) are adapted before the scene's
 * own normalizer reads it. A host passes the document exactly as the server serves it, so this test feeds
 * `preparedDocumentOf` the PUBLISHED shape only.
 */
import { describe, expect, it } from 'vitest'

import { fromPublishedDocument, type PublishedReplayDocument } from '@/lib/replay/publishedDocument'
import { normalizeReplayDocument } from '@/lib/replay/replayNormalize'

import { preparedDocumentOf, type ServedReplayDocument } from './sceneDocument'

function publishedDocument(): ServedReplayDocument {
  return {
    matchId: 'm1',
    titleSlug: 'halo_infinite',
    schemaVersion: 154,
    frameCount: 40,
    frameIntervalMs: 100,
    bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    roster: [{ filmIndex: 3, name: 'Alpha', xuid: 'xuid-1', seat: 0 }],
    tracks: [
      {
        slot: 7,
        team: 0,
        xuid: 'xuid-1',
        startFrame: 2,
        endFrame: 30,
        points: [{ t: 2, x: 10, y: 20 }],
        fullRate: { t: [200, 100], x: [1000, 50], y: [2000, 0], z: [300, 10] },
      },
    ],
    damage: [{ t: 5, slot: 7, by: 8, effect: '677d514a', category: 'shield' }],
    gestures: [{ t: 7, ms: 700, place: 3, kind: 'melee' }, { t: 9, ms: 900, place: 3, kind: 'throwStart' }],
    reloads: [{ t: 11, ms: 1100, place: 3 }],
    vitals: [{ t: 4, ms: 400, slot: 7, sh: 1, hp: 1 }, { t: 6, ms: 600, slot: 7, sh: 0.5, hp: 0.8 }],
    stances: [
      { slot: 7, kind: 'crouchCommand', t0: 10, t1: 14, ms0: 1000, ms1: 1400 },
      { slot: 7, kind: 'jumpCommand', t0: 15, t1: 16, ms0: 1500, ms1: 1600 },
    ],
  } as ServedReplayDocument
}

describe('preparedDocumentOf, published document', () => {
  it('adapts the published channels the scene reads', () => {
    const doc = preparedDocumentOf(publishedDocument())
    expect(doc.damages).toEqual([{ t: 5, slot: 7, by: 8, src: 0x677d514a, category: 'shield' }])
    expect(doc.actions.map((a) => a.kind)).toEqual(['melee', 'throwStart', 'reload', 'jump'])
    expect(doc.actions.every((a) => a.slot === 7)).toBe(true)
    expect(doc.tracks[0].vitals).toHaveLength(2)
    expect(doc.stances.filter((s) => s.kind === 'crouch')).toHaveLength(1)
    expect(doc.stances.some((s) => s.kind === 'crouchCommand')).toBe(false)
  })

  it('equals what the standalone path yields for the same input', () => {
    const served = publishedDocument()
    const standalone = normalizeReplayDocument(fromPublishedDocument(structuredClone(served) as PublishedReplayDocument))
    expect(preparedDocumentOf(served)).toEqual(standalone)
  })

  it('is memoized on the identity of the served document', () => {
    const served = publishedDocument()
    expect(preparedDocumentOf(served)).toBe(preparedDocumentOf(served))
  })
})
