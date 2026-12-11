// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { hudGlyphFile, parseHudIndex, slotGlyphFit } from './slotGlyphFit'

describe('slotGlyphFit (the whole atlas image fitted to the slot icon box)', () => {
  it('draws the crop at its share of the image, not stretched to the box', () => {
    // An 84 px tall glyph in a 128 x 128 image, in a 75 x 75 box: 84 / 128 of the box tall. The
    // served image is the crop centered in a square, so the place is that square (84 on each side).
    const p = slotGlyphFit({ sourceW: 128, sourceH: 128, cropX: 32, cropY: 22, cropW: 64, cropH: 84 }, [75, 75])!
    expect(p.h).toBeCloseTo(75 * 84 / 128)
    expect(p.w).toBeCloseTo(75 * 84 / 128)
    // Centered in the image: no offset. Lower in the image: below the box's center.
    expect(p.dx).toBeCloseTo(0)
    expect(p.dy).toBeCloseTo((22 + 42 - 64) * 75 / 128)
  })
  it('keeps the image aspect in a non-square box and refuses an empty crop', () => {
    const p = slotGlyphFit({ sourceW: 100, sourceH: 100, cropX: 0, cropY: 11, cropW: 100, cropH: 89 }, [90, 60])!
    expect(p.w).toBeCloseTo(60)
    expect(p.h).toBeCloseTo(60)
    // The Frag's crop (index.json): a 71 x 114 glyph keeps its 114 / 128 of the box in height.
    const frag = slotGlyphFit({ sourceW: 128, sourceH: 128, cropX: 29, cropY: 8, cropW: 71, cropH: 114 }, [67.5, 67.5])!
    expect(frag.h).toBeCloseTo(67.5 * 114 / 128)
    expect(slotGlyphFit({ sourceW: 100, sourceH: 100, cropX: 0, cropY: 0, cropW: 0, cropH: 10 }, [90, 90])).toBeNull()
  })
})

describe('the HUD set index', () => {
  it('reads the crops index.json names and leaves out entries without one', () => {
    const m = parseHudIndex([
      { file: 'Frag.png', source_w: 128, source_h: 128, crop_x: 30, crop_y: 12, crop_w: 68, crop_h: 104 },
      { file: 'Old.png', source_w: 100, source_h: 100 },
    ])
    expect([...m.keys()]).toEqual(['Frag.png'])
    expect(m.get('Frag.png')).toEqual({ sourceW: 128, sourceH: 128, cropX: 30, cropY: 12, cropW: 68, cropH: 104 })
    expect(parseHudIndex(null).size).toBe(0)
  })
  it('finds a glyph file in a HUD set URL only', () => {
    expect(hudGlyphFile('/static/weapons-assets/halo_infinite/hud/Frag.png')).toEqual({ dir: '/static/weapons-assets/halo_infinite/hud/', file: 'Frag.png' })
    expect(hudGlyphFile('/static/weapons-assets/halo_infinite/jeu/contour-01.png')).toBeNull()
  })
})
