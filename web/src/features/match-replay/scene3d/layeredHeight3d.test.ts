// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { compositeHeightWeight, compositeStartHeight, initialHeight, heightWeight } from './layeredHeight3d'

describe('height blending', () => {
  it('computes the metal weight at the measured point', () => {
    const h = initialHeight(1, 99 / 255, 170 / 255)
    expect(h).toBeCloseTo(14 / 255)
    const p = { scale: 0, rank: 2, range: 0.9, opacity: 1, accumulation: 1 }
    expect(heightWeight(h, 242 / 255, 82 / 255, p).weight).toBeCloseTo(0.7963, 3)
    expect(heightWeight(h, 242 / 255, 153 / 255, p).weight).toBe(1)
  })

  it('saturates the fourth layer at the wall\'s measured point', () => {
    const p = { scale: 0.35064936, rank: 4, range: 1.333, opacity: 1, accumulation: 0 }
    expect(heightWeight(0.9, 0, 1, p).weight).toBe(1)
  })
})

describe('CompositeDefault height blending (269c9333 / 3b309bf4)', () => {
  it('starts at -1 where the base layer\'s mask channel is 0', () => {
    expect(compositeStartHeight(1, 0.6, 0)).toBe(-1)
    expect(compositeStartHeight(1, 0.6, 0.5)).toBeCloseTo(0.1, 6)
  })

  it('uses min(rank, h + 0.5 R) - R, apart from the older min(rank, h - 0.5 R)', () => {
    // h = 1, R = 0.6, cap 1: threshold 0.4 (older form 0.7); next = 0.5 * (0.5 + 0.8 - 1) + 0.8 = 0.95.
    const p = { scale: 0.5, rank: 2, range: 0.6, opacity: 1, accumulation: 0.5 }
    expect(compositeHeightWeight(1, 0.5, 0.8, p).weight).toBeCloseTo(0.55 / 0.6, 6)
    expect(heightWeight(1, 0.5, 0.8, p).weight).toBeCloseTo(0.25 / 0.6, 6)
    expect(compositeHeightWeight(1, 0.5, 0.8, p).height).toBe(1)
  })

  it('adds nothing and keeps the height below the threshold or where the mask channel is 0', () => {
    // Below: threshold min(1, 1.05) - 0.1 = 0.9 > next 0.5.
    const below = compositeHeightWeight(1, 0.6, 0.5, { scale: 1, rank: 2, range: 0.1, opacity: 1, accumulation: 1 })
    expect(below).toEqual({ weight: 0, height: 1 })
    // Gated: next 0 > threshold -1.3, but the channel is 0 (the older form would show it fully).
    const p = { scale: 0.5, rank: 2, range: 0.6, opacity: 1, accumulation: 1 }
    expect(compositeHeightWeight(-1, 1, 0, p)).toEqual({ weight: 0, height: -1 })
    expect(heightWeight(-1, 1, 0, p).weight).toBe(1)
  })

  it('caps the threshold at the layer\'s rank and accumulates the height when shown', () => {
    // Template layer 4 (cap 3): h = 3.5, R = 0.2: threshold min(3, 3.6) - 0.2 = 2.8; next = clamp(0 + 3 * 1) = 3.
    const r = compositeHeightWeight(3.5, 0.5, 1, { scale: 0, rank: 4, range: 0.2, opacity: 0.5, accumulation: 1 })
    expect(r.weight).toBeCloseTo(0.5, 6)
    expect(r.height).toBe(3.5)
  })
})
