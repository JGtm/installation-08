// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { deviceRects } from './slotBackdropPaint'

describe('deviceRects', () => {
  it('maps the export HUD\'s logical slot boxes through the frame density to device pixels', () => {
    // The export paints its HUD in a 960x540 layout scaled 2x into a 1920x1080 frame: a slot at the
    // corner (x 860 logical) lands at x 1720 device pixels, not left of the reticle at 860.
    const ctx = { getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) } as unknown as CanvasRenderingContext2D
    expect(deviceRects(ctx, [{ x: 860, y: 450, w: 40, h: 20 }])).toEqual([{ x: 1720, y: 900, w: 80, h: 40 }])
  })

  it('keeps the boxes as given on an identity transform', () => {
    const ctx = { getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) } as unknown as CanvasRenderingContext2D
    expect(deviceRects(ctx, [{ x: 10, y: 20, w: 30, h: 40 }])).toEqual([{ x: 10, y: 20, w: 30, h: 40 }])
  })
})
