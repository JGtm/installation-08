// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { gameScale, videoRange } from './footage-compare-range.mjs'

describe('video YUV range decision', () => {
  it('is limited when the out-of-window luma is tiny (streets_tour: 0.007% below 16, 0.015% above 235)', () => {
    const r = videoRange({ tag: 'unknown', belowFrac: 0.00007, aboveFrac: 0.00015 })
    expect(r).toEqual({ range: 'limited', source: 'stats', tag: 'unknown', belowFrac: 0.00007, aboveFrac: 0.00015, warning: false })
  })

  it('is full when a real share of luma sits outside the limited window', () => {
    const r = videoRange({ tag: 'unknown', belowFrac: 0.02, aboveFrac: 0.001 })
    expect(r).toEqual({ range: 'full', source: 'stats', tag: 'unknown', belowFrac: 0.02, aboveFrac: 0.001, warning: false })
  })

  it('is full when the high side alone has a real share outside the window', () => {
    expect(videoRange({ tag: 'unknown', belowFrac: 0.0001, aboveFrac: 0.05 }).range).toBe('full')
  })

  it('keeps limited but flags a warning when the fractions are ambiguous (between the two thresholds)', () => {
    const r = videoRange({ tag: 'unknown', belowFrac: 0.004, aboveFrac: 0.0002 })
    expect(r.range).toBe('limited')
    expect(r.warning).toBe(true)
  })

  it('lets a tagged color_range win over the distribution', () => {
    // A limited tag with full-looking fractions still decodes limited: the tag is authoritative.
    const tv = videoRange({ tag: 'tv', belowFrac: 0.3, aboveFrac: 0.3 })
    expect(tv.range).toBe('limited')
    expect(tv.source).toBe('tag')
    expect(tv.warning).toBe(false)
    // A full tag with limited-looking fractions still decodes full.
    expect(videoRange({ tag: 'pc', belowFrac: 0, aboveFrac: 0 }).range).toBe('full')
  })

  it('falls back to limited, no warning, when there are no fractions (an unreadable video)', () => {
    const r = videoRange({ tag: 'unknown', belowFrac: NaN, aboveFrac: NaN })
    expect(r.range).toBe('limited')
    expect(r.warning).toBe(false)
  })

  it('builds the game-frame scale filter with the range in and full out', () => {
    expect(gameScale(1920, 1080, 'full')).toBe('scale=1920:1080:flags=area:in_range=full:out_range=full')
    expect(gameScale(320, 180, 'limited')).toBe('scale=320:180:flags=area:in_range=limited:out_range=full')
    expect(gameScale(1920, 1080, 'full', '')).toBe('scale=1920:1080:in_range=full:out_range=full')
  })
})
