// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { tintedEmblem } from './ScoreBar3d'

describe('tintedEmblem (the score bar repaints only when what it draws changes)', () => {
  it('hands back the same tinted canvas for the same emblem and ink, so the repaint key holds', () => {
    const img = new Image()
    const first = tintedEmblem(img, '#ff0000')
    expect(tintedEmblem(img, '#ff0000')).toBe(first)
  })

  it('tints anew for another ink or another emblem, so the key changes and the bar repaints', () => {
    const img = new Image()
    const red = tintedEmblem(img, '#ff0000')
    expect(tintedEmblem(img, '#0000ff')).not.toBe(red)
    expect(tintedEmblem(new Image(), '#ff0000')).not.toBe(red)
  })
})