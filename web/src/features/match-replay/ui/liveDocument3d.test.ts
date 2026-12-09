// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'
import { loadDocumentFor } from './Replay3DView'

const docOf = (matchId: string, frameCount: number) => ({ matchId, frameCount }) as unknown as ReplayDocumentReady

describe('loadDocumentFor', () => {
  it('keeps the loaded document across a later document of the same match', () => {
    const loaded = docOf('live-1', 300)
    const later = docOf('live-1', 600)
    expect(loadDocumentFor(loaded, later)).toBe(loaded)
    expect(loadDocumentFor(loaded, docOf('live-1', 900))).toBe(loaded)
  })

  it('takes a document of another match as a new load', () => {
    const loaded = docOf('live-1', 300)
    const other = docOf('live-2', 100)
    expect(loadDocumentFor(loaded, other)).toBe(other)
  })
})
