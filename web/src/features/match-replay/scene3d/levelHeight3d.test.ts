// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { defaultLayerWeights, LEVEL_HEIGHT_GLSL, levelHeightWeights, type CohBase, type CohLayer } from './levelHeight3d'
import { fragmentHead, wetnessTerms } from './layeredArrays3d'
import { LAYER_COMPOSE } from './layeredMaterial'

describe('defaultLayerWeights, the Default family without coh (4a4ee76a f8cc6982, 3e65bef5 5a2835fa)', () => {
  const layer = (o: Partial<CohLayer>): CohLayer => ({ mask: 0, control: 0.5, green: 1, hauteur: [0, 0, 0], opacity: 1, normalIntensity: 1, ...o })

  it('gives a layer no weight where its mask is 0 (Live Fire deck 5de03165: its metal base alone)', () => {
    // Deck 5de03165's layer 2 at the deck's median texel; base height 0.25 x 1 x (0.02 - 0.5) + 0.5.
    const l2 = layer({ control: 0.38, hauteur: [0.75, 0.5, 0], opacity: 0.5, occlusion: 0.5, precedente: 1 })
    expect(defaultLayerWeights(0.25 * (0.02 - 0.5) + 0.5, 0.96, [l2])).toEqual([0])
    expect(defaultLayerWeights(0.38, 1, [{ ...l2, control: 1 }])).toEqual([0])
  })

  it('is a near step at a wide blend range (r 2: 0 below the edge, the opacity above)', () => {
    // The decoder's 2bbf9dde arithmetic: heightScale 0.3, height 0.55, Hprev 0.72.
    const l2 = layer({ mask: 0.54, control: 0.55, hauteur: [0.3, 2, 0], precedente: 1 })
    expect(defaultLayerWeights(0.72, 1, [l2])).toEqual([0])
    expect(defaultLayerWeights(0.72, 1, [{ ...l2, mask: 0.6 }])).toEqual([1])
    expect(defaultLayerWeights(0.72, 1, [{ ...l2, mask: 0.6, opacity: 0.4 }])[0]).toBeCloseTo(0.4, 6)
  })

  it('runs the height and occlusion from layer to layer (5a2835fa lines 1332-1336, 1385-1389)', () => {
    // Layer 2 fully in (t 1), accumulation 1: the running height becomes its own, 0.5 + 0.4 x 0.5.
    // Layer 3 then reads H = 0.5 + 1 x (0.7 - 0.5) = 0.7: x = sat(0 - 0.5 + 3 x 0.4 - 0.7) = 0.
    const l2 = layer({ mask: 1, control: 1, hauteur: [0.4, 0, 1] })
    const l3 = layer({ mask: 0.4, control: 0.5, hauteur: [1, 0, 0], precedente: 1 })
    const [w2, w3] = defaultLayerWeights(0.5, 1, [l2, l3])
    expect(w2).toBe(1)
    expect(w3).toBeCloseTo(0, 6)
    // Without layer 2's accumulation the running height stays the base's 0.5: x = 0.2.
    expect(defaultLayerWeights(0.5, 1, [{ ...l2, hauteur: [0.4, 0, 0] }, l3])[1]).toBeCloseTo(0.2, 6)
  })

  it("leaves Live Fire's hallway floor c2517e5a to its base except where its mask red is high", () => {
    // 3e65bef5, four layers; base 0.1 x 1 x (0.94 - 0.5) + 0.5, occlusion sat((0.97 - 1) x 1.2 + 1).
    const l2 = layer({ control: 0.49, green: 0.99, hauteur: [2.5, 0.6, 0.2], normalIntensity: 1.5, decalage: -0.54, inversion: 1 })
    const l3 = layer({ control: 0.38, hauteur: [1.5, 0.25, 0], opacity: 0.4, occlusion: -0.446, precedente: -0.1 })
    const l4 = layer({ control: 0.44, green: 0.98, hauteur: [2.5, 0.8, 0], decalage: -0.5, occlusion: -0.2, precedente: 1, occludeMacro: 1 })
    const base = 0.1 * (0.94 - 0.5) + 0.5
    expect(defaultLayerWeights(base, 0.964, [l2, l3, l4])).toEqual([0, 0, 0])
    // Mask red 1 over a low spot of layer 2 (height 0.44): x = 0.38 - a = 0.53, t = 7 x 0.53 - 3.
    expect(defaultLayerWeights(base, 0.964, [{ ...l2, mask: 1, control: 0.44 }, l3, l4])[0]).toBeCloseTo(0.71, 6)
  })

  it('hands the running height to the wetness (5a2835fa: previous influence x (%851 + %900))', () => {
    expect(fragmentHead(1)).toContain('if (byDefault) lhRunning = run.x;')
  })
})

describe('the wetness terms (3e65bef5 5a2835fa %1056-%1098)', () => {
  // c2517e5a: offset 0, previous influence 1 x (0.544 - 0.5), contrast 0.05, puddle 0.25 / 0.
  const terms = (h: number, wetH: number) => wetnessTerms(h, wetH, 0.044, 0.05, 0.25, 0)

  it('leaves a texel with no mask red dry, whatever the water height', () => {
    for (const wetH of [0, 0.5, 1]) expect(terms(0, wetH)).toEqual({ wet: 0, puddle: 0 })
  })

  it('wets a partly wet texel by its own height: low spots wet, high spots dry', () => {
    expect(terms(0.25, 0.5).wet).toBeCloseTo((1 - 0.5 * 0.544) * 0.5 * 1.5 - 0.25, 6)
    expect(terms(0.25, 0.1).wet).toBe(1)
    expect(terms(0.25, 0.9).wet).toBe(0)
    // The puddle: -1.5 + height - 0.044 + 3 x sat((0.5 - 0.25) / 0.25).
    expect(terms(0.5, 0.5).puddle).toBeCloseTo(1, 6)
    expect(terms(0.4, 0.1).puddle).toBeCloseTo(-1.5 + 0.1 - 0.044 + 1.8, 6)
  })

  it('is what applyWetness draws', () => {
    const s = fragmentHead(1)
    expect(s).toContain('float ov = clamp(dry <= 0.5 ? 2.0 * dry * wetH : 1.0 - 2.0 * (1.0 - dry) * (1.0 - wetH), 0.0, 1.0);')
    expect(s).toContain('float wetT = clamp((1.0 - ov * blendBase) * (1.0 - ov) * (1.0 + 10.0 * wt.z) - 5.0 * wt.z, 0.0, 1.0);')
    expect(s).toContain('clamp(-1.5 + wetH - wt.y * (prevBlend - 0.5) + 3.0 * clamp((H - wp.x) / max(wp.x, 1e-4), 0.0, 1.0), 0.0, 1.0)')
  })

  it('is what the layer shader draws (defaultWeight in LAYER_COMPOSE)', () => {
    expect(LAYER_COMPOSE).toContain('float defaultWeight(inout vec2 run, vec4 c, vec4 m, int k)')
    expect(LAYER_COMPOSE).toContain('3.0 * clamp(L_OFF(k) + mask, 0.0, 1.0) - hp - 2.0 * a * L_INV(k)')
    expect(LAYER_COMPOSE).toContain('run.x += t * t * L_HEIGHT(k).z * (a + 0.5 - run.x)')
  })
})

/** A layer of neutral constants, overridden per case. */
const layer = (o: Partial<CohLayer> = {}): CohLayer => ({
  mask: 0.5,
  control: 0.5,
  green: 0.5,
  hauteur: [0, 0, 0],
  opacity: 1,
  normalIntensity: 1,
  ...o,
})

/** The neutral base: coh (curvature, occlusion, height) = (0.5, 1, 0.5). */
const base = (o: Partial<CohBase> = {}): CohBase => ({ coh: [0.5, 1, 0.5], h0s: 1, ni0: 2, ...o })

describe('levelHeightWeights, variant "coh" (program 7ac74a0a, shader 3ee58c8d)', () => {
  it('gives 0.5 to every layer at the neutral point', () => {
    // curv = 0, occ0 = 1, h0 = 1 * 0 + 0.5 = 0.5; ref = 0.5, x = sat(0 - 0.5 + sat(0.5) * 3 - sat(0.5)) = 0.5;
    // contrast(0, 0.5) = 0.5, for all three layers (layer 3's base is 0.5 with acc = 0).
    expect(levelHeightWeights('coh', base(), [layer(), layer(), layer()])).toEqual([0.5, 0.5, 0.5])
  })

  it('saturates at 1 on a high mask channel', () => {
    // m = 1: x = sat(0 - 0.5 + sat(1) * 3 - sat(0.5)) = sat(2) = 1, contrast(0, 1) = 1.
    expect(levelHeightWeights('coh', base(), [layer({ mask: 1 }), layer({ mask: 1 }), layer({ mask: 1 })])).toEqual([1, 1, 1])
  })

  it('flips the mask through the inversion', () => {
    // coh.b = 1: h0 = 1.5 - 0.5 = 1. Layer 1: hs = 0.5, c = 1, off + m = 0.5, ref = h0 = 1:
    // x = sat(0.25 - 0.5 + 1.5 - sat(inv * (1 - 2) + 1)). inv = 1: sat(-1) = 0, x = 1;
    // inv = 0: sat(1) = 1, x = 0.25. Layers 2, 3 (ref = 1, hs = 0, m = 0.5) stay inv = 1 in both
    // calls: x = sat(0 - 0.5 + 1.5 - sat(-1)) = 1, contrast(0, 1) = 1.
    const b = base({ coh: [0.5, 1, 1] })
    const layers: [CohLayer, CohLayer, CohLayer] = [layer({ control: 1, hauteur: [0.5, 0, 0], inversion: 1 }), layer({ inversion: 1 }), layer({ inversion: 1 })]
    expect(levelHeightWeights('coh', b, layers)).toEqual([1, 1, 1])
    expect(levelHeightWeights('coh', b, layers.map((l, k) => (k === 0 ? { ...l, inversion: 0 } : l)) as [CohLayer, CohLayer, CohLayer])).toEqual([0.25, 1, 1])
  })

  it('blends the curvature, the occlusion and the previous layer', () => {
    // coh = (1, 0, 1): curv = 1, occ0 = sat(-2 + 1) = 0, h0 = 1.
    // Layer 1: ref = 0.3 + 1 = 1.3, then 1.3 + 0.5 * (1.3 * 0 - 1.3) = 0.65;
    // x = sat(0.25 - 0.5 + sat(0.75) * 3 - sat(0.65)) = sat(1.35) = 1; w1 = contrast(0.5, 1) = sat(6 - 2.5) = 1.
    // Layer 2: ref = h0 = 1; x = sat(0 - 0.5 + sat(0.75) * 3 - sat(1)) = 0.75;
    // r2 = contrast(0.5, 0.75) = sat(4.5 - 2.5) = 1, w2 = 1.
    // Layer 3: base = r2 * ((1 * (0.5 - 0.5) + 0.5) - 1) * 0.5 + 1 = 0.75; ref = 0.75 + 0.25 * 1 = 1;
    // occ3 = w2 * (sat((0.5 - 1) * 1 + 1) - 0) + 0 = 0.5; ref = 1 + 0.5 * (1 * 0.5 - 1) = 0.75;
    // x = sat(0 - 0.5 + sat(0.5) * 3 - sat(0.75)) = 0.25; w3 = contrast(0, 0.25) = 0.25.
    const b = base({ coh: [1, 0, 1] })
    expect(levelHeightWeights('coh', b, [
      layer({ control: 0.75, decalage: 0.25, courbure: 0.3, occlusion: 0.5, hauteur: [1, 0.5, 0] }),
      layer({ mask: 0.75, control: 0.5, hauteur: [1, 0.5, 0.5] }),
      layer({ courbure: 0.25, occlusion: 0.5, hauteur: [1, 0, 0] }),
    ])).toEqual([1, 1, 0.25])
  })
})

describe('levelHeightWeights, variant "macro" (program f0399499, shader 7e1afa31)', () => {
  it('gives 0.5 to every layer at the neutral point', () => {
    // curv = 0, occ0 = 1, d0 = 0, H0 = 0.5; c = 0, ref = 0.5, refO = 0.5;
    // x = sat(-0.5 + sat(0.5) * 3 - 0.5) = 0.5, contrast(0, 0.5) = 0.5. The om terms stay 0 (om = 0).
    expect(levelHeightWeights('macro', base(), [layer(), layer(), layer()])).toEqual([0.5, 0.5, 0.5])
  })

  it('saturates at 1 on a high mask channel', () => {
    // m = 1: x = sat(-0.5 + sat(1) * 3 - 0.5) = sat(2) = 1, contrast(0, 1) = 1, for all three layers.
    expect(levelHeightWeights('macro', base(), [layer({ mask: 1 }), layer({ mask: 1 }), layer({ mask: 1 })])).toEqual([1, 1, 1])
  })

  it('applies the macro occlusion (om) to the first layer', () => {
    // Layer 1: c = 0.25, H1 = 0.75, ref = refO = 0.5; x = sat(-0.25 + 1.5 - 0.5) = 0.75; r1 = w1 = 0.75.
    // n1 = sat((0.5 - 1) + 1) = 0.5; A = -0.375, B = 0.75; t38 = 0.90625, t39 = 0.625, t41 = 0.6875;
    // t42 = 0.0703125, t43 = 0.517578125. Layer 2 (neutral): ref = refO = 0.5 (prev = 0, occI = 0),
    // x = 0.5, w2 = 0.5. Layer 3: ref = refO = 0.5 (prev = 0), x = 0.5, w3 = 0.5.
    expect(levelHeightWeights('macro', base(), [
      layer({ control: 0.75, hauteur: [1, 0, 0.5], occludeMacro: 1 }),
      layer(),
      layer(),
    ])).toEqual([0.75, 0.5, 0.5])
  })

  it('takes the curvature and the previous layer into the reference', () => {
    // coh = (0.25, 1, 0.5): curv = -0.5. Layer 1 (curvI = 0.5): ref = refO = 0.5 - 0.25 = 0.25;
    // x = sat(-0.5 + 1.5 - 0.25) = 0.75, w1 = 0.75. Layer 2 (prev = 1): overlay(t41, t43) = overlay(0.5, 0.5)
    // = 0.5, so ref = 0.5 + 0 = 0.5; x = 0.5, w2 = 0.5. Layer 3: ref = refO = 0.5, x = 0.5, w3 = 0.5.
    expect(levelHeightWeights('macro', base({ coh: [0.25, 1, 0.5] }), [
      layer({ courbure: 0.5 }),
      layer({ precedente: 1 }),
      layer(),
    ])).toEqual([0.75, 0.5, 0.5])
  })
})

describe('levelHeightWeights, opacity', () => {
  it('gives weight 0 to a layer with opacity 0', () => {
    // Layer 2 is neutral except op = 0: w2 = 0 * contrast(...) = 0 in both variants.
    const layers = [layer(), layer({ opacity: 0 }), layer()] as [CohLayer, CohLayer, CohLayer]
    expect(levelHeightWeights('coh', base(), layers)[1]).toBe(0)
    expect(levelHeightWeights('macro', base(), layers)[1]).toBe(0)
  })
})

describe('the macro base layer (program 72991dc4)', () => {
  it('is program f0399499 when the base has no height (hb 0.5, occB 1), and moves with hb otherwise', () => {
    // precedente 1 (as Recharge's pillar and wall layers have): the base height reaches layer 2.
    const layers = [layer({ mask: 0.6, control: 0.7, precedente: 1, hauteur: [1, 0.2, 1] }), layer({ mask: 0.3, precedente: 1 }), layer({ mask: 0.2, precedente: 1 })] as [CohLayer, CohLayer, CohLayer]
    const plain = levelHeightWeights('macro', base(), layers)
    expect(levelHeightWeights('macro', { ...base(), hb: 0.5, occB: 1 }, layers)).toEqual(plain)
    expect(levelHeightWeights('macro', { ...base(), hb: 0.9 }, layers)).not.toEqual(plain)
  })
})

describe('LEVEL_HEIGHT_GLSL', () => {
  it('mirrors the reference: the same names, the same two variants, the rank channels A, R, G', () => {
    expect(LEVEL_HEIGHT_GLSL).toContain('void levelHeightWeights(int variant, vec3 coh, vec4 m,')
    expect(LEVEL_HEIGHT_GLSL).toContain('7ac74a0a')
    expect(LEVEL_HEIGHT_GLSL).toContain('f0399499')
    // The macro's working values keep the trace's names.
    expect(LEVEL_HEIGHT_GLSL).toContain('72991dc4')
    for (const name of ['occ0', 'refO', 't38', 't39', 't41', 't47', 't43', 't51', 't52', 't53', 't54', 't55', 'hb', 'occB']) {
      expect(LEVEL_HEIGHT_GLSL).toContain(name)
    }
    // Ranks 1, 2, 3 read the exported mask channels A, R, G.
    expect(LEVEL_HEIGHT_GLSL).toContain('m.a) * 3.0')
    expect(LEVEL_HEIGHT_GLSL).toContain('m.r) * 3.0')
    expect(LEVEL_HEIGHT_GLSL).toContain('m.g) * 3.0')
  })
})
