// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The layers' heights, per Ekur's `layer_blending`, `heightblend` and `heightaccum_l1`: the
 * reference of LAYER_COMPOSE's older form (layeredMaterial), kept for a kind other than
 * CompositeDefault. `compositeStartHeight` / `compositeHeightWeight` mirror its CompositeDefault
 * form (infinite-library composite-dxil.md, DXIL of 269c9333 / 3b309bf4, CONFIRMED).
 */
export function initialHeight(scale: number, control: number, mask: number): number {
  return Math.max(0, Math.min(4, scale * (control + mask - 1)))
}

type HeightSettings = { scale: number; rank: number; range: number; opacity: number; accumulation: number }
export function heightWeight(h: number, control: number, mask: number, p: HeightSettings): { weight: number; height: number } {
  const next = Math.max(0, Math.min(4, p.scale * (control + mask - 1) + (p.rank - 1) * mask))
  const threshold = Math.min(p.rank - 1, h - 0.5 * p.range)
  const x = Math.max(0, Math.min(1, (next - threshold) / Math.max(p.range, 0.0001)))
  return { weight: (p.opacity < 0 ? 1 - x : x) * p.opacity, height: h + p.accumulation * (Math.max(h, next) - h) }
}

/**
 * CompositeDefault's base height: the base layer's block runs only where its mask channel is above
 * 0 (269c9333 line 919); elsewhere the running height is -1 (line 1032).
 */
export function compositeStartHeight(scale: number, control: number, mask: number): number {
  return mask > 0 ? initialHeight(scale, control, mask) : -1
}

/**
 * CompositeDefault's template layer of template number `p.rank` (2, 3, 4; cap rank - 1 = 1, 2, 3):
 * shown only where its mask channel is above 0 and next > min(rank - 1, h + 0.5 R) - R (269c9333
 * lines 1033-1063); its weight saturate((next - threshold) / R), and the running height accumulates
 * only then (lines 1164-1173, 1330-1331).
 */
export function compositeHeightWeight(h: number, control: number, mask: number, p: HeightSettings): { weight: number; height: number } {
  const next = Math.max(0, Math.min(4, p.scale * (control + mask - 1) + (p.rank - 1) * mask))
  const threshold = Math.min(p.rank - 1, h + 0.5 * p.range) - p.range
  if (!(mask > 0) || !(next > threshold)) return { weight: 0, height: h }
  const x = Math.max(0, Math.min(1, (next - threshold) / Math.max(p.range, 0.0001)))
  return { weight: (p.opacity < 0 ? 1 - x : x) * p.opacity, height: h + p.accumulation * (Math.max(h, next) - h) }
}
