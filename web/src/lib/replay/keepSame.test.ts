// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { keepIfSameJson } from './keepSame'

describe('keepIfSameJson', () => {
  it('keeps the previous object when the content did not move', () => {
    const prev = [{ xuid: 'a', replayMs: 1200, medals: [{ name: 'Double Kill' }] }]
    const next = [{ xuid: 'a', replayMs: 1200, medals: [{ name: 'Double Kill' }] }]
    expect(keepIfSameJson(prev, next)).toBe(prev)
  })

  it('takes the new object when an element was added or moved', () => {
    const prev = [{ xuid: 'a', replayMs: 1200 }]
    const appended = [{ xuid: 'a', replayMs: 1200 }, { xuid: 'b', replayMs: 4800 }]
    const moved = [{ xuid: 'a', replayMs: 1300 }]
    expect(keepIfSameJson(prev, appended)).toBe(appended)
    expect(keepIfSameJson(prev, moved)).toBe(moved)
  })

  it('takes the new value on the first call and for null bounds', () => {
    const next = { startFrame: 30 }
    expect(keepIfSameJson(undefined, next)).toBe(next)
    expect(keepIfSameJson<{ startFrame: number } | null>(next, null)).toBeNull()
  })
})
