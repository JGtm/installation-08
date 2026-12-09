// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * levelHeight3d.ts — THE LAYER BLEND ON THE BASE LAYER'S "COH" HEIGHT.
 *
 * A material whose base layer takes its height from a "coh" texture (Recharge's level shaders,
 * Whirlpool's pillars and walls) blends layers 2, 3, 4 with the game's own equations, traced
 * from the compiled programs: variant "coh" (program 7ac74a0a, shader 3ee58c8d) and variant
 * "macro" (program f0399499, shader 7e1afa31). `levelHeightWeights` is the pure reference;
 * `LEVEL_HEIGHT_GLSL` is the same math as the function the merged map shader calls
 * (layeredArrays3d's layered()). The per-material shader does not do the blend: its thirteen
 * maps fill the texture units the lights leave (see layeredMaterial's layered()).
 *
 * The coh sample is a per-material constant (Go exports the mean of the coh image in
 * `couches.hauteurNiveau.coh`: every one of these shaders falls back to the same 1x1 shader-
 * default bitmap), linear, R = curvature, G = occlusion, B = height. The macro mask is
 * exported with the game's channels rotated (exported R = game G, G = game B, B = game A,
 * A = game R), so the template layers of ranks 1, 2, 3 read the exported channels A, R, G. A
 * layer's control map is exported with .r = the game's control alpha, .g = its green and .a =
 * its blue. Variant "macro" takes each layer's height from the control's raw ALPHA (exported
 * .r; Library macro-blend-inputs.md, CONFIRMED in the DXIL of 13dbef74 / 72991dc4); variant
 * "coh" still reads exported .a (raw blue), not re-traced.
 */

export type CohVariant = 'coh' | 'macro'

/** The base layer's coh source (`couches.hauteurNiveau`) and the sample at the pixel. */
export interface CohBase {
  /** The coh sample: [curvature, occlusion, height]. */
  coh: [number, number, number]
  /** The base height scale (`hauteurNiveau.hauteur`). */
  h0s: number
  /** The base normal intensity (`hauteurNiveau.intensiteNormale`). */
  ni0: number
  /**
   * Variant "macro" only: the base layer's own height, layer1_heightAccumulation x (ctl raw alpha - 0.5) x
   * layer1_heightScale + 0.5 (program 72991dc4); 0.5 for a base without height settings (f0399499).
   */
  hb?: number
  /** Variant "macro" only: the base layer's occlusion, sat((ctl.g - 1) x its normal intensity + 1); 1 without height settings. */
  occB?: number
}

/** A template layer's part in the blend (rank k + 1: layer k + 1). */
export interface CohLayer {
  /** The layer's macro mask channel (the exported A, R, G for ranks 1, 2, 3). */
  mask: number
  /** The control's height: raw alpha (exported .r) in variant "macro", exported .a in "coh". */
  control: number
  /** The control's .g. */
  green: number
  /** `hauteur`: [heightScale, heightBlendRange, heightAccumulation]. */
  hauteur: [number, number, number]
  /** `hauteurNiveau` fields, missing = 0. */
  decalage?: number
  courbure?: number
  occlusion?: number
  inversion?: number
  precedente?: number
  occludeMacro?: number
  /** The layer's opacity (L_OPACITY). */
  opacity: number
  /** The layer's normal intensity (L_NINT). */
  normalIntensity: number
}

const sat = (x: number): number => Math.min(1, Math.max(0, x))
const contrast = (rg: number, x: number): number => sat((rg * 10 + 1) * x - rg * 5)
const overlay = (a: number, b: number): number => (a <= 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b))

/**
 * defaultLayerWeights: the weights of the template layers of a Default family material WITHOUT a
 * coh source, in order (shader 4a4ee76a, pixel program f8cc6982 lines 1302-1401; shader 3e65bef5,
 * pixel 5a2835fa lines 1240-1500, three layers; CONFIRMED in the DXIL), the reference of
 * layeredMaterial's GLSL `defaultWeight`. The running height starts at the base's, layer1_heightScale
 * x layer1_heightAccumulation x (base control height - 0.5) + 0.5, the running occlusion at the
 * base's, sat((base control green - 1) x layer1_normal_intensity + 1). `mask` is each layer's game
 * mask channel (red for layer 2). A layer weighs 0 wherever its mask is 0.
 */
export function defaultLayerWeights(baseHeight: number, baseOcclusion: number, layers: readonly CohLayer[]): number[] {
  let run = baseHeight
  let occ = baseOcclusion
  return layers.map((l) => {
    const a = l.hauteur[0] * (l.control - 0.5)
    const h = 0.5 + (l.precedente ?? 0) * (run - 0.5)
    const hp = sat(h + (l.occlusion ?? 0) * (h * occ - h))
    const x = sat(a - 0.5 + 3 * sat((l.decalage ?? 0) + l.mask) - hp - 2 * a * (l.inversion ?? 0))
    const t = contrast(l.hauteur[1], x)
    const w = l.opacity * t
    run += t * t * l.hauteur[2] * (a + 0.5 - run)
    occ += w * (sat((l.green - 1) * l.normalIntensity + 1) - occ)
    return w
  })
}

/**
 * levelHeightWeights: the weights w1, w2, w3 of the template layers of ranks 1, 2, 3 in the
 * game's level height blend, the equations of the two programs transcribed exactly (see the
 * header). The names mirror `LEVEL_HEIGHT_GLSL` so a reader can check one against the other.
 */
export function levelHeightWeights(variant: CohVariant, base: CohBase, [l1, l2, l3]: readonly [CohLayer, CohLayer, CohLayer]): [number, number, number] {
  const { coh, h0s, ni0 } = base
  const f = (l: CohLayer) => ({
    off: l.decalage ?? 0,
    curvI: l.courbure ?? 0,
    occI: l.occlusion ?? 0,
    inv: l.inversion ?? 0,
    prev: l.precedente ?? 0,
    om: l.occludeMacro ?? 0,
    hs: l.hauteur[0],
    rg: l.hauteur[1],
    acc: l.hauteur[2],
    op: l.opacity,
    ni: l.normalIntensity,
    m: l.mask,
    c: l.control,
    g: l.green,
  })
  const a = f(l1)
  const b = f(l2)
  const c = f(l3)
  const curv = coh[0] * 2 - 1
  const occ0 = sat((coh[1] - 1) * ni0 + 1)
  if (variant === 'coh') {
    // Program 7ac74a0a, shader 3ee58c8d.
    const h0 = h0s * (coh[2] - 0.5) + 0.5
    let ref = a.curvI * curv + h0
    ref = ref + a.occI * (ref * occ0 - ref)
    const x1 = sat(a.hs * (a.c - 0.5) - 0.5 + sat(a.off + a.m) * 3 - sat(a.inv * (1 - 2 * ref) + ref))
    const w1 = a.op * contrast(a.rg, x1)
    ref = b.curvI * curv + h0
    ref = ref + b.occI * (ref * occ0 - ref)
    const x2 = sat(b.hs * (b.c - 0.5) - 0.5 + sat(b.off + b.m) * 3 - sat(b.inv * (1 - 2 * ref) + ref))
    const r2 = contrast(b.rg, x2)
    const w2 = b.op * r2
    let bas = r2 * ((b.hs * (b.c - 0.5) + 0.5) - h0) * b.acc + h0
    bas = bas + c.curvI * curv
    const occ3 = w2 * (sat((b.g - 1) * b.ni + 1) - occ0) + occ0
    bas = bas + c.occI * (bas * occ3 - bas)
    const x3 = sat(c.hs * (c.c - 0.5) - 0.5 + sat(c.off + c.m) * 3 - sat(c.inv * (1 - 2 * bas) + bas))
    return [w1, w2, c.op * contrast(c.rg, x3)]
  }
  // Variant "macro": programs 72991dc4 (shader 13dbef74) and f0399499 (shader 7e1afa31, the same
  // with hb = 0.5 and occB = 1).
  const hb = base.hb ?? 0.5
  const occB = base.occB ?? 1
  const d0 = h0s * (coh[2] - 0.5)
  const H0 = d0 + 0.5
  const c1 = a.hs * (a.c - 0.5)
  const H1 = c1 + 0.5
  let ref = (overlay(H0, hb) - 0.5) * a.prev + 0.5 + a.curvI * curv
  const refO = sat(a.occI * (occB * occ0 * ref - ref) + ref)
  const x1 = sat((c1 - 0.5) + sat(a.off + a.m) * 3 - refO + a.inv * (-2 * c1))
  const r1 = contrast(a.rg, x1)
  const w1 = a.op * r1
  const n1 = sat((a.g - 1) * a.ni + 1)
  const B = a.om * w1
  const t43w = w1 * (n1 - occB) + occB
  const t38 = B * (1 - t43w) + t43w
  const t39 = B * (n1 - occ0) + occ0
  const t41 = B * (H1 - H0) + H0
  const t47 = r1 * (H1 - hb) * r1 * a.acc + hb
  const t43 = (0.5 - t47) * B + t47
  const c2 = b.hs * (b.c - 0.5)
  const H2 = c2 + 0.5
  ref = b.curvI * curv + 0.5 + (overlay(t41, t43) - 0.5) * b.prev
  const refO2 = sat((t38 * t39 * ref - ref) * b.occI + ref)
  const x2 = sat((c2 - 0.5) + sat(b.off + b.m) * 3 - refO2 + b.inv * (-2 * c2))
  const r2 = contrast(b.rg, x2)
  const w2 = b.op * r2
  const B2 = b.om * w2
  const n2 = sat((b.g - 1) * b.ni + 1)
  const t51 = w2 * (n2 - t38) + t38
  const t52 = B2 * (1 - t51) + t51
  const t53 = B2 * (H2 - t41) + t41
  const t54 = r2 * (H2 - t43) * r2 * b.acc + t43
  const t55 = (0.5 - t54) * B2 + t54
  const e = c.c - 0.5
  ref = c.curvI * curv + 0.5 + (overlay(t53, t55) - 0.5) * c.prev
  const refO3 = sat((((B2 * (n2 - t39)) + t39) * t52 * ref - ref) * c.occI + ref)
  const x3 = sat((c.hs * e - 0.5) + sat(c.off + c.m) * 3 - refO3 - c.hs * 2 * e * c.inv)
  return [w1, w2, c.op * contrast(c.rg, x3)]
}

/**
 * LEVEL_HEIGHT_GLSL: the same math as a GLSL function, for the merged shader. The base's
 * constants come from the row's COH_BASE_TEXEL (`h0s`, `ni0`); the coh sample and its variant
 * are the row's COH_TEXEL (`rgb`, the variant in `.a`: 0 none, 1 "coh", 2 "macro"). Each
 * layer's from its own rows (LAYER_COMPOSE's L_HEIGHT, L_OPACITY, L_NINT and the coh rows
 * L_OFF, L_CURVI, L_OCCI, L_INV, L_PREV, L_OM). The mask channels of ranks 1, 2, 3 are the
 * exported A, R, G.
 */
export const LEVEL_HEIGHT_GLSL = /* glsl */ `
// sat / contrast / overlay of the level height blend (levelHeight3d's references).
float lhSat(float x) { return clamp(x, 0.0, 1.0); }
float lhContrast(float rg, float x) { return lhSat((rg * 10.0 + 1.0) * x - rg * 5.0); }
float lhOverlay(float a, float b) { return a <= 0.5 ? 2.0 * a * b : 1.0 - 2.0 * (1.0 - a) * (1.0 - b); }

// The base layer's coh constants (the row's COH_* texels).
#define COH_H0S P_TEXEL(COH_BASE_TEXEL).x
#define COH_NI0 P_TEXEL(COH_BASE_TEXEL).y

// The template stack's running height after the level blend (set by the "macro" variant below;
// the neutral 0.5 otherwise, INFERRED for the "coh" variant, whose fold is not traced).
float lhRunning = 0.5;
void levelHeightWeights(int variant, vec3 coh, vec4 m, float hb, float occB, float c1, float g1, float c2, float g2, float c3, float g3, out float w1, out float w2, out float w3) {
  lhRunning = 0.5;
  float curv = coh.r * 2.0 - 1.0;
  float occ0 = lhSat((coh.g - 1.0) * COH_NI0 + 1.0);
  if (variant == 1) {
    // Variant "coh" (COH_TEXEL.a = 1; 2 is "macro"): program 7ac74a0a, shader 3ee58c8d.
    float h0 = COH_H0S * (coh.b - 0.5) + 0.5;
    float ref = L_CURVI(1) * curv + h0;
    ref = ref + L_OCCI(1) * (ref * occ0 - ref);
    float x = lhSat(L_HEIGHT(1).x * (c1 - 0.5) - 0.5 + lhSat(L_OFF(1) + m.a) * 3.0 - lhSat(L_INV(1) * (1.0 - 2.0 * ref) + ref));
    w1 = L_OPACITY(1) * lhContrast(L_HEIGHT(1).y, x);
    ref = L_CURVI(2) * curv + h0;
    ref = ref + L_OCCI(2) * (ref * occ0 - ref);
    x = lhSat(L_HEIGHT(2).x * (c2 - 0.5) - 0.5 + lhSat(L_OFF(2) + m.r) * 3.0 - lhSat(L_INV(2) * (1.0 - 2.0 * ref) + ref));
    float r2 = lhContrast(L_HEIGHT(2).y, x);
    w2 = L_OPACITY(2) * r2;
    float bas = r2 * ((L_HEIGHT(2).x * (c2 - 0.5) + 0.5) - h0) * L_HEIGHT(2).z + h0;
    bas = bas + L_CURVI(3) * curv;
    float occ3 = w2 * (lhSat((g2 - 1.0) * L_NINT(2) + 1.0) - occ0) + occ0;
    bas = bas + L_OCCI(3) * (bas * occ3 - bas);
    x = lhSat(L_HEIGHT(3).x * (c3 - 0.5) - 0.5 + lhSat(L_OFF(3) + m.g) * 3.0 - lhSat(L_INV(3) * (1.0 - 2.0 * bas) + bas));
    w3 = L_OPACITY(3) * lhContrast(L_HEIGHT(3).y, x);
    return;
  }
  // Variant "macro": programs 72991dc4 (shader 13dbef74) and f0399499 (shader 7e1afa31, the same
  // with the base layer's height hb = 0.5 and occlusion occB = 1).
  float d0 = COH_H0S * (coh.b - 0.5);
  float H0 = d0 + 0.5;
  float c = L_HEIGHT(1).x * (c1 - 0.5);
  float H1 = c + 0.5;
  float ref = (lhOverlay(H0, hb) - 0.5) * L_PREV(1) + 0.5 + L_CURVI(1) * curv;
  float refO = lhSat(L_OCCI(1) * (occB * occ0 * ref - ref) + ref);
  float x = lhSat((c - 0.5) + lhSat(L_OFF(1) + m.a) * 3.0 - refO + L_INV(1) * (-2.0 * c));
  float r1 = lhContrast(L_HEIGHT(1).y, x);
  w1 = L_OPACITY(1) * r1;
  float n1 = lhSat((g1 - 1.0) * L_NINT(1) + 1.0);
  float B = L_OM(1) * w1;
  float t43w = w1 * (n1 - occB) + occB;
  float t38 = B * (1.0 - t43w) + t43w;
  float t39 = B * (n1 - occ0) + occ0;
  float t41 = B * (H1 - H0) + H0;
  float t47 = r1 * (H1 - hb) * r1 * L_HEIGHT(1).z + hb;
  float t43 = (0.5 - t47) * B + t47;
  c = L_HEIGHT(2).x * (c2 - 0.5);
  float H2 = c + 0.5;
  ref = L_CURVI(2) * curv + 0.5 + (lhOverlay(t41, t43) - 0.5) * L_PREV(2);
  refO = lhSat((t38 * t39 * ref - ref) * L_OCCI(2) + ref);
  x = lhSat((c - 0.5) + lhSat(L_OFF(2) + m.r) * 3.0 - refO + L_INV(2) * (-2.0 * c));
  float r2 = lhContrast(L_HEIGHT(2).y, x);
  w2 = L_OPACITY(2) * r2;
  float B2 = L_OM(2) * w2;
  float n2 = lhSat((g2 - 1.0) * L_NINT(2) + 1.0);
  float t51 = w2 * (n2 - t38) + t38;
  float t52 = B2 * (1.0 - t51) + t51;
  float t53 = B2 * (H2 - t41) + t41;
  float t54 = r2 * (H2 - t43) * r2 * L_HEIGHT(2).z + t43;
  float t55 = (0.5 - t54) * B2 + t54;
  float e = c3 - 0.5;
  ref = L_CURVI(3) * curv + 0.5 + (lhOverlay(t53, t55) - 0.5) * L_PREV(3);
  refO = lhSat((((B2 * (n2 - t39)) + t39) * t52 * ref - ref) * L_OCCI(3) + ref);
  x = lhSat((L_HEIGHT(3).x * e - 0.5) + lhSat(L_OFF(3) + m.g) * 3.0 - refO - L_HEIGHT(3).x * 2.0 * e * L_INV(3));
  float r3 = lhContrast(L_HEIGHT(3).y, x);
  w3 = L_OPACITY(3) * r3;
  // The stack's running height after layer 3, the wetness layer's prevLayerBlend (wetness-dxil.md
  // follow-up, %1131 = %1066 + %1058 * (0.5 - %1066), CONFIRMED as the fold every layer applies;
  // layer 3's terms here follow layers 1 and 2's, t47/t43 and t54/t55: INFERRED by that pattern).
  // An absent layer packs zeros, so the total stays the last present layer's.
  float t58 = r3 * ((L_HEIGHT(3).x * e + 0.5) - t55) * r3 * L_HEIGHT(3).z + t55;
  lhRunning = (0.5 - t58) * (L_OM(3) * w3) + t58;
}`
