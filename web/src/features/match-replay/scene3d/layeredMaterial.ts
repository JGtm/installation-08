// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * layeredMaterial.ts — THE GLB'S LAYERED MATERIALS (`extras.couches`, written by
 * libs/himap/himap/glb_couches.go).
 *
 * Up to four layers; the macro mask (2nd coordinate set) lays layers 2, 3, 4 onto the first;
 * layers repeat on the `jeuCouches` set (3rd for a terrain shader, 1st for a diffuse one, which
 * has only one layer).
 * - A "couleur" layer: an sRGB map × tint. A "degrade" layer: its map's red channel picks
 *   between bottom (0), middle (0.5) and top (1). Tints are linear.
 * - Relief: each layer has its own tangent-space normal map (DirectX convention: +Y follows the
 *   v coordinate, toward the bottom of the image) and its own occlusion (the green channel of
 *   its control map), blended with the same weights as the color. The GLB carries no tangents:
 *   the tangent frame is derived from the screen-space derivatives of position and layer
 *   coordinates.
 * - Material: roughness (the control's blue channel) and metal (the red channel of a "couleur"
 *   layer's control, which is the metal source there), blended the same way, replace those of
 *   the base standard material.
 */
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

import { applyFoliage, foliageTintUniforms, foliageUniforms, type FoliageTranslucency } from './foliageTranslucency3d'
import { applyRoughDistance, roughDistanceUniforms, type ClumpRoughDistance } from './clumpRoughness3d'
import { isSignedNormal } from './ktx2Textures3d'
import { DIRECT_AO_HEAD, indirectOcclusion } from './indirectAo3d'
import { loadTextureOrSkip } from './missingTextures3d'

/** Number of layers read per material (further ones are ignored). */
export const MAX_LAYERS = 4

/**
 * The detail block's index among the packed layers (`LayeredInfo.detail`): packed after the
 * template layers, so the layer macros (`L_ROW`) and helpers read it as one more layer.
 */
export const DETAIL_LAYER = MAX_LAYERS

/** Layers packed per composition: the template layers and the detail block. */
export const PACKED_LAYERS = MAX_LAYERS + 1

/** Number of vec4 per layer in `uLayer`. */
export const LAYER_ROWS = 13

/**
 * The height blend's family, from the shader's material processing kind (`LayeredInfo.traitement`):
 * CompositeDefault blends its template layers by threshold and mask gates, Default by the level
 * blend (levelHeight3d), any other kind or none by the older form (LAYER_COMPOSE's heightWeight).
 */
export const HEIGHT_FAMILY_OTHER = 0
export const HEIGHT_FAMILY_DEFAULT = 1
export const HEIGHT_FAMILY_COMPOSITE = 2
/** A terrain's composite (shader 30b9beec, program 66a7b3c0): LAYER_COMPOSE's terrainWeight. */
export const HEIGHT_FAMILY_TERRAIN = 3

/** heightFamily: the packed family code of a processing kind (himap couches_traitement.go). */
export function heightFamily(traitement: string | undefined): number {
  if (traitement === 'CompositeDefault') return HEIGHT_FAMILY_COMPOSITE
  if (traitement === 'Default') return HEIGHT_FAMILY_DEFAULT
  return HEIGHT_FAMILY_OTHER
}

/**
 * ownProgram: the material keeps its own per-material program instead of merging into the merged
 * one (layeredMerge3d): a terrain, whose texture bombing and height blend read each layer's maps
 * at four taps. The per-material shader reads them through its own texture units and each packed
 * map once (layerPrepare); the merged shader's dynamic array reads made a 91 s program that lost
 * the WebGL context on Live Fire (2026-12-01).
 */
export function ownProgram(info: { couches: readonly LayerInfo[]; translucidite?: FoliageTranslucency; rugositeDistance?: ClumpRoughDistance }): boolean {
  // A clump's foliage translucency and its roughness over distance are drawn by the per-material
  // shader only (foliageTranslucency3d, clumpRoughness3d).
  return info.translucidite !== undefined || info.rugositeDistance !== undefined || info.couches.some((l) => bombRow(l.bombe)[0] > 0 || l.hauteurTerrain !== undefined)
}

/** familyOf: a material's family: a terrain's (its base layer carries hauteurTerrain), else its kind's. */
export function familyOf(info: { couches: readonly LayerInfo[]; traitement?: string }): number {
  return info.couches[0]?.hauteurTerrain ? HEIGHT_FAMILY_TERRAIN : heightFamily(info.traitement)
}

/** A layer as the GLB describes it (`extras.couches.couches[]`). */
export interface LayerInfo {
  sorte: 'couleur' | 'degrade'
  f0?: number
  texture?: number
  normale?: number
  controle?: number
  echelle?: [number, number]
  decalage?: [number, number]
  teinte?: [number, number, number]
  haut?: [number, number, number]
  milieu?: [number, number, number]
  bas?: [number, number, number]
  hauteur?: [number, number, number]
  /**
   * The layer's part in the coh height blend (levelHeight3d), written only when the shader
   * declared one of the fields (missing = 0).
   */
  hauteurNiveau?: {
    decalage?: number
    courbure?: number
    occlusion?: number
    inversion?: number
    precedente?: number
    occludeMacro?: number
  }
  matiere?: [number, number, number]
  /** The roughness is remapped by `matiere`, the metal stays the raw control channel (himap MetalBrut). */
  metalBrut?: boolean
  melange?: number
  opacite?: number
  echelleNormale?: [number, number]
  decalageNormale?: [number, number]
  intensiteNormale?: number
  melangeNormale?: number
  echelleControle?: [number, number]
  decalageControle?: [number, number]
  /**
   * The layer's roughness switch is off (layerN_enable_roughness, himap couches_speculaire.go,
   * infinite-library 4aacabf): it keeps the roughness of the layer below instead of mixing its
   * control's roughness.
   */
  sansRugosite?: boolean
  /** Same for the metal (layerN_enable_metallic). */
  sansMetal?: boolean
  /**
   * Template rank of the layer (0..3), present only when it differs from the layer's position: a
   * shader can skip a template layer (Live Fire's boulders declare layers 1, 2 and 4). The rank
   * picks the macro mask channel and the height blend index.
   */
  rang?: number
  /**
   * The normal / control map is the object's own (a Forge material's normal map and ASG), unwrapped
   * once on the mask's coordinates (`jeuMasque`), not repeated on the layer's.
   */
  normaleMacro?: boolean
  controleMacro?: boolean
  /**
   * The base layer's second control map (layer1_control_map_uv2, himap couches_hauteur.go,
   * infinite-library detail-layer-dxil.md section 6.1): sampled on the mask's coordinates with its
   * own transform and cross-faded with the layer's control on every channel. Its image has the
   * control's channel order (raw A, G, R as R, G, B) and the raw blue in alpha. Drawn by the merged
   * shader only.
   */
  controleUV2?: ControlUV2Info
  /**
   * The channel order (Channels) of the color map (`texture`) and the control map (`controle`)
   * when their image is the game's raw channels (himap imageBrutBC); missing: the image is
   * already in its order.
   */
  canauxTexture?: Channels
  /**
   * The UV set this layer's own samples read, where it differs from the material's `jeuCouches`
   * (himap Couche.JeuUV, the shader's pixel program); absent: `jeuCouches`. See layerUvSelectors.
   */
  jeu?: number
  canauxControle?: Channels
  /**
   * The layer's texture bombing (himap BombeCouche, a terrain palette entry): amplitude, contrast,
   * 1 when height-aware (its control's alpha is the packed map's raw blue). The terrain composite
   * program (shader 30b9beec, pixel program 66a7b3c0) reads each map at four hashed taps and
   * blends them (LAYER_COMPOSE's bombTaps / bombWeights).
   */
  bombe?: [number, number, number]
  /**
   * The layer's place in a terrain's height blend between layers (himap HauteurTerrain): the
   * packed map's height scale and the blend's width. Present on a terrain's layers only; layer 0
   * carrying it picks HEIGHT_FAMILY_TERRAIN (familyOf), whose blend LAYER_COMPOSE's terrainWeight
   * draws, the mask then holding each layer's own mask (layer 0's in alpha).
   */
  hauteurTerrain?: [number, number]
}

/** The base layer's second control map's GLB fields (`couches[0].controleUV2`). */
export interface ControlUV2Info {
  texture: number
  echelle?: [number, number]
  decalage?: [number, number]
  /** layer1_height_offset. */
  decalageHauteur?: number
  /** The layer is a gradient indexed by its own control map: the index is cross-faded too. */
  indice?: boolean
  /** The image's channel order when it is the game's raw channels (Channels). */
  canaux?: Channels
}

/**
 * A raw image's channel order (himap glb_couches.go canauxDeRole), the order the export used to
 * bake into the image, applied where it is sampled (`channels` in LAYER_COMPOSE) to a raw texel
 * (R, G, B, A): 0 the image is already in order; 1 (A, G, R, 1) a control; 2 (A, G, R, B) a control
 * whose height is its raw blue; 3 (R, G, B, 1) a control indexed by its red; 4 (G, 1, R, 1) one
 * indexed by its green; 5 (1 - A, 1, R, B) a clump's (himap couches_touffe.go: the gradient index
 * from the top at alpha 0, no albedo occlusion, the roughness red, the thickness blue in .a).
 */
export type Channels = 0 | 1 | 2 | 3 | 4 | 5

/** The highest Channels value (the slots and the per-material code pack it in 3 bits). */
export const CHANNELS_MAX = 5

/** A material's composition (`extras.couches`). */
export interface LayeredInfo {
  couches: LayerInfo[]
  masque: number
  jeuMasque: number
  jeuCouches: number
  /** The cutout's alpha is the mask's alpha, on its coordinates (a Forge style decal). */
  decoupeMasque?: boolean
  /**
   * The layers' coordinates follow the placed object's stretch (himap Couches.EtirementObjet, every
   * Forge style material): uv = (uv - 0.5) * s + 0.5 (stretchLayers). The masks are not stretched.
   */
  etirementObjet?: boolean
  /**
   * A Forge style material's own normal map (himap Couches.NormaleBase), on the mask's set: added
   * once in xy over the layers' normal chain (forgeNormal). Read only with `etirementObjet`.
   */
  normaleBase?: number
  /**
   * The shader's detail block (himap couches_noms.go detailParNoms, ported from The Library): one
   * gradient layer, not weighted by the mask, overlaid over the template layers' result on the
   * whole surface: its color by overlay, its normal stacked, its roughness only when `matiere` is
   * given; occlusion and metal stay the template layers'.
   */
  detail?: LayerInfo
  /**
   * The base layer's coh height source (the game's level shaders: program 7ac74a0a variant
   * "coh", program f0399499 variant "macro", levelHeight3d). The coh sample is a per-material
   * constant (`coh`, the mean of the coh image; every one of these shaders falls back to the
   * same 1x1 shader-default bitmap), on UV set 0. The merged shader blends the template layers
   * with it (levelHeight3d); the per-material shader does not (no texture unit left).
   */
  hauteurNiveau?: {
    variante: 'coh' | 'macro'
    /** The coh sample: [curvature, occlusion, height], 0..1. */
    coh: [number, number, number]
    /**
     * The material's own coh texture (linear RGB), when it binds one: the merged shader samples it
     * per pixel in place of `coh` (infinite-library coh-binding.md), with `echelle` / `decalage`.
     */
    texture?: number
    jeu: number
    decalage?: [number, number]
    echelle?: [number, number]
    /** The base height scale. */
    hauteur?: number
    /** The base normal intensity. */
    intensiteNormale?: number
  }
  /**
   * The wetness layer (himap couches_mouillure.go, infinite-library wetness-dxil.md, the DXIL of
   * ad1c73c1): its mask's red is the water height, its puddle normal the ripples. Drawn by the
   * merged shader only (`wetness3d`).
   */
  mouille?: WetInfo
  /**
   * The shader's material processing kind ("Default", "CompositeDefault", "VirtualTextureDefault";
   * himap couches_traitement.go), absent when none was read. Picks the height blend (heightFamily).
   */
  traitement?: string
  /**
   * A clump shader's foliage translucency (himap couches_translucidite.go, foliageTranslucency3d):
   * drawn by the per-material shader only (`ownProgram`), absent on every other material.
   */
  translucidite?: FoliageTranslucency
  /**
   * A clump shader's far roughness and the distances it blends over (himap couches_touffe.go,
   * clumpRoughness3d): drawn by the per-material shader only (`ownProgram`).
   */
  rugositeDistance?: ClumpRoughDistance
  /**
   * The macro control map (himap couches_macrocontrole.go): the last step of the surface's
   * roughness, occlusion and metal after the layers' blend (applyMacroControl), on mesh UV0. Drawn
   * by the merged shader only (no texture unit left in the per-material one).
   */
  macroControle?: MacroControlInfo
}

/** The macro control map's GLB fields (`couches.macroControle`). */
export interface MacroControlInfo {
  texture: number
  echelle?: [number, number]
  decalage?: [number, number]
  /** macro_roughness_intensity, macro_occlusion_intensity, macro_metallic_intensity. */
  rugosite: number
  occlusion: number
  metal: number
  /** The image's channel order when it is the game's raw channels (Channels; 1: raw A, G, R). */
  canaux?: Channels
}

/** The wetness layer's GLB fields (`couches.mouille`). */
export interface WetInfo {
  masque: number
  masqueEchelle?: [number, number]
  masqueDecalage?: [number, number]
  decalage: number
  precedente: number
  contraste: number
  teinte?: [number, number, number]
  flaqueDecalage: number
  flaqueContraste: number
  normale?: number
  normaleEchelle?: [number, number]
  normaleDecalage?: [number, number]
  normaleUV?: number
  defilement?: [number, number]
  intensiteNormale?: number
  /** The water's own height map (wetness_rohg_map, its blue), on the layers' coordinates. */
  rohg?: number
  rohgEchelle?: [number, number]
  rohgDecalage?: [number, number]
  /** wetness_heightScale: the height is 0.5 + this x (rohg blue - 0.5). */
  echelleHauteur?: number
}

/**
 * forgeChainXY: the Forge style rows' normal chain in xy, as LAYER_COMPOSE's forgeStack and
 * forgeNormal compute it (db8cbebb pixel program 6020912e L1362, L1676-1708, L2592-2605): the
 * base layer's xy times its weight, each next layer added (`additive`, slot_k_normal_blend) or
 * lerped toward by its weight, then the material's own normal's xy added once. The reference the
 * shader is tested against; the viewer does not call it.
 */
export function forgeChainXY(
  layers: readonly { xy: readonly [number, number]; w: number; additive: boolean }[],
  base: readonly [number, number] = [0, 0],
): [number, number] {
  let x = 0
  let y = 0
  layers.forEach((l, k) => {
    const w = Math.min(Math.max(l.w, 0), 1)
    if (k === 0) [x, y] = [l.xy[0] * w, l.xy[1] * w]
    else if (l.additive) [x, y] = [x + w * l.xy[0], y + w * l.xy[1]]
    else [x, y] = [x + (l.xy[0] - x) * w, y + (l.xy[1] - y) * w]
  })
  return [x + base[0], y + base[1]]
}

/** usesMaskSet : the composition reads the mask's coordinates (a mask, or a map laid on them). */
export function usesMaskSet(info: LayeredInfo): boolean {
  // The wetness mask lies on the mask's coordinates too (TEXCOORD0.zw, wetness-dxil.md), and so
  // does the base layer's second control map (detail-layer-dxil.md section 6.1).
  return (
    info.masque >= 0 ||
    info.mouille !== undefined ||
    info.couches[0]?.controleUV2 !== undefined ||
    info.couches.some((l) => l.normaleMacro || l.controleMacro) ||
    layerUvSelectors(info).includes(2)
  )
}

/**
 * layerUvSelectors: each layer's coordinate source in the shaders (L_UVSET): 0 the layers' set
 * (`jeuCouches`), 1 mesh UV0 (a layer whose own `jeu` is 0), 2 the mask's set (a layer whose own
 * `jeu` is the mask's). A layer's `jeu` is written only where it differs from `jeuCouches`
 * (himap Couche.JeuUV): Live Fire's hazard strips (shader 9a933a15) read layer 2 on set 0.
 */
export function layerUvSelectors(info: LayeredInfo): number[] {
  return info.couches.map((l) => (l.jeu === undefined || l.jeu === info.jeuCouches ? 0 : l.jeu === 0 ? 1 : l.jeu === info.jeuMasque ? 2 : 0))
}

/** The layers' attributes and varyings, shared by the per-material shader and the merged shader. */
export const LAYER_VERTEX_HEAD = /* glsl */ `
attribute vec2 cMacro;
attribute vec2 cUv;
attribute vec2 cCoh;
varying vec2 vMacro;
varying vec2 vCouche;
varying vec2 vCoh;
varying vec3 vStretchObject;
varying vec3 vStretchView;`

/**
 * LAYER_STRETCH_VERTEX: after three.js's project_vertex, the position in the object's own space
 * (before the batch, instance and model matrices) and in view space, for stretchLayers. The view
 * matrix is rigid, so view-space lengths are world lengths.
 */
export const LAYER_STRETCH_VERTEX = [
  '#include <project_vertex>',
  '#include <project_vertex>\nvStretchObject = transformed;\nvStretchView = mvPosition.xyz;',
] as const

const UNIFORMS_HEAD = /* glsl */ `
uniform sampler2D uMask;
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform sampler2D uTex2;
uniform sampler2D uTex3;
uniform sampler2D uNrm0;
uniform sampler2D uNrm1;
uniform sampler2D uNrm2;
uniform sampler2D uNrm3;
uniform sampler2D uCtl0;
uniform sampler2D uCtl1;
uniform sampler2D uCtl2;
uniform sampler2D uCtl3;
uniform float uHasMask;
uniform float uMaskCut;
// 1: the layers' coordinates follow the object's stretch (LayeredInfo.etirementObjet).
uniform float uStretch;
// 1: the base normal map on uCtl3 (FORGE_BASE) is the game's signed BC5 (isSignedNormal).
uniform float uBaseSigned;
uniform int uCount;
// The layers' constants, LAYER_ROWS vec4 per layer (see packLayers).
#define LAYER_ROWS ${LAYER_ROWS}
uniform vec4 uLayer[${PACKED_LAYERS} * LAYER_ROWS];
#define L_ROW(k, i) uLayer[(k) * LAYER_ROWS + (i)]`

/**
 * A layer's fields, read by `L_ROW(k, i)` (row i of layer k), which each shader defines up
 * front: a uniform array here, a parameter texture for the merged shader. `KEEP_ROUGH(k)` and
 * `KEEP_METAL(k)` do the same for the roughness / metal switches; each shader defines them
 * before including this (the per-material path from its `uKeepRough` / `uKeepMetal` uniform
 * arrays, the merged path from the composition's own row texels). 1: the layer keeps the one
 * below (a negative component in its control); the detail layer has no switches. Then the sample
 * decoding and layer composition, shared by both.
 */
export const LAYER_COMPOSE = /* glsl */ `
#define L_XFORM(k) layerXf(k, 0)
#define L_NXFORM(k) layerXf(k, 1)
#define L_CXFORM(k) layerXf(k, 2)
#define L_TINT(k) L_ROW(k, 3).rgb
#define L_KIND(k) L_ROW(k, 3).a
#define L_TOP(k) L_ROW(k, 4).rgb
#define L_BLEND(k) L_ROW(k, 4).a
#define L_MID(k) L_ROW(k, 5).rgb
#define L_OPACITY(k) L_ROW(k, 5).a
#define L_BOT(k) L_ROW(k, 6).rgb
#define L_NINT(k) L_ROW(k, 6).a
#define L_HAS_NRM(k) L_ROW(k, 7).x
#define L_NBLEND(k) L_ROW(k, 7).y
#define L_HAS_CTL(k) L_ROW(k, 7).z
#define L_RANK(k) L_ROW(k, 7).w
#define L_HEIGHT(k) L_ROW(k, 8)
#define L_MAT(k) L_ROW(k, 9)
#define L_F0(k) L_ROW(k, 10)
// The layer's coh height blend fields (levelHeight3d; missing = 0).
#define L_OFF(k) L_ROW(k, 11).x
#define L_CURVI(k) L_ROW(k, 11).y
#define L_OCCI(k) L_ROW(k, 11).z
#define L_INV(k) L_ROW(k, 11).w
#define L_PREV(k) L_ROW(k, 12).x
#define L_OM(k) L_ROW(k, 12).y
// The layer's texture bombing (bombRow): amplitude (0: none), contrast (negative: not height-aware).
#define L_BOMB(k) L_ROW(k, 10).zw
varying vec2 vMacro;
varying vec2 vCouche;
// Mesh UV0 (cCoh, prepareLayerUVs): the coh texture's set, and a layer's own set 0 (L_UVSET 1).
varying vec2 vCoh;
varying vec3 vStretchObject;
varying vec3 vStretchView;

// Weight of layer k in the macro mask: the channel of its template rank. The export stores the
// game's G, B, A in R, G, B, and its R in A (glb_couches.go canauxMacro / imageMacroHauteur). A
// CompositeDefault (or other) material's layers 2, 3, 4 read the game's G, B, A: the exported R, G,
// B. A Default one's read the game's R, G, B (726131b2 pixel 23b6bdff L888-950, 4a4ee76a, ddfa4fe6,
// 7e1afa31): the exported A, R, G, which BuildFormat 141 exports for every Default material. The
// family is layer 0's row 12.z (L_FAMILY below, not yet defined here).
float maskWeight(vec4 m, int k) {
  float r = L_RANK(k);
  bool byDefault = abs(L_ROW(0, 12).z - ${HEIGHT_FAMILY_DEFAULT.toFixed(1)}) < 0.5;
  return byDefault ? (r < 1.5 ? m.a : (r < 2.5 ? m.r : m.g)) : (r < 1.5 ? m.r : (r < 2.5 ? m.g : m.b));
}

// A raw image's texel in the channel order the export used to bake (Channels: 0 as it is).
vec4 channels(vec4 s, int mode) {
  return mode == 1 ? vec4(s.a, s.g, s.r, 1.0)
    : mode == 2 ? vec4(s.a, s.g, s.r, s.b)
    : mode == 3 ? vec4(s.rgb, 1.0)
    : mode == 4 ? vec4(s.g, 1.0, s.r, 1.0)
    : mode == 5 ? vec4(1.0 - s.a, 1.0, s.r, s.b)
    : s;
}

// THE OBJECT'S STRETCH (Forge style shaders 7705398e / db8cbebb, forge_uv_mod_method 0, CONFIRMED
// in pixel program 41fe438c lines 1010-1203 and vertex program c62dd74f): a slot's maps read
// uv = (UV0 - 0.5) * s + 0.5 before the slot's transform, s = (|M T|, |M B|), the world length of
// the vertex's unit object-space tangent and bitangent under the object's world matrix M. The GLB
// has no tangents: T and B are dP/du and dP/dv, so |M T| = |dPworld/du| / |dPobject/du|, taken
// from the screen derivatives of both positions (the determinant cancels in the ratio). The masks
// (vMacro, UV1) are not stretched. stretchLayers sets gCouche and gStretch before any layer read;
// the derivatives are taken outside the branch.
vec2 gCouche;
vec2 gStretch;
// The layers' own set after the stretch, and each set's screen derivatives (layerUse).
vec2 gCoucheBase;
vec2 gDx;
vec2 gDy;
vec2 gSetDx0;
vec2 gSetDy0;
vec2 gSetDx1;
vec2 gSetDy1;
vec2 gSetDx2;
vec2 gSetDy2;
void stretchLayers(bool on) {
  vec2 d1 = dFdx(vCouche);
  vec2 d2 = dFdy(vCouche);
  vec3 w1 = dFdx(vStretchView);
  vec3 w2 = dFdy(vStretchView);
  vec3 o1 = dFdx(vStretchObject);
  vec3 o2 = dFdy(vStretchObject);
  gStretch = vec2(1.0);
  gCouche = vCouche;
  if (on) {
    float ou = length(o1 * d2.y - o2 * d1.y);
    float ov = length(o2 * d1.x - o1 * d2.x);
    if (ou > 0.0) gStretch.x = length(w1 * d2.y - w2 * d1.y) / ou;
    if (ov > 0.0) gStretch.y = length(w2 * d1.x - w1 * d2.x) / ov;
    gCouche = (vCouche - 0.5) * gStretch + 0.5;
  }
  gCoucheBase = gCouche;
  gSetDx0 = dFdx(vCouche) * gStretch;
  gSetDy0 = dFdy(vCouche) * gStretch;
  gSetDx1 = dFdx(vCoh);
  gSetDy1 = dFdy(vCoh);
  gSetDx2 = dFdx(vMacro);
  gSetDy2 = dFdy(vMacro);
  gDx = gSetDx0;
  gDy = gSetDy0;
}

// EACH LAYER ON ITS OWN UV SET (himap Couche.JeuUV, the Library's per-layer census): a shader may
// sample its layers on different sets (9a933a15: layer 1 on TEXCOORD2, layer 2 on TEXCOORD0.xy).
// Row 12.w bits 8-9 (packLayers' uvSets, layerUvSelectors): 0 the layers' set (vCouche, stretched),
// 1 mesh UV0 (vCoh), 2 the mask's set (vMacro). Every transform read (L_XFORM, L_NXFORM, L_CXFORM)
// goes through layerXf, which points gCouche (at) and gDx / gDy (the merged shader's gradients) at
// layer k's set before the sample that takes the transform as its argument.
#define L_UVSET(k) ((int(L_ROW(k, 12).w + 0.5) >> 8) & 3)
void layerUse(int k) {
  int s = L_UVSET(k);
  gCouche = s == 1 ? vCoh : (s == 2 ? vMacro : gCoucheBase);
  gDx = s == 1 ? gSetDx1 : (s == 2 ? gSetDx2 : gSetDx0);
  gDy = s == 1 ? gSetDy1 : (s == 2 ? gSetDy2 : gSetDy0);
}
vec4 layerXf(int k, int i) {
  layerUse(k);
  return L_ROW(k, i);
}

vec2 at(vec4 x) { return gCouche * x.xy + x.zw; }
// A map flagged 2 (has-normal / has-control row) lies on the mask's coordinates.
vec2 atOn(vec4 x, float on) { return (on > 1.5 ? vMacro : gCouche) * x.xy + x.zw; }

// TEXTURE BOMBING (a terrain palette entry's, LayerInfo.bombe; the terrain composite, shader
// 30b9beec pixel program 66a7b3c0 lines 905-1084, CONFIRMED in the DXIL): a map is read at four
// taps, its coordinate's cell (ceil) and the next ones along v, u and both, each shifted by a hash
// of its cell times the amplitude (the shift moves whole tiles, so the taps agree where cells
// meet), and blended by frac(uv)^contrast (bombWeights). The packed (control), color and normal
// maps share the weights, the packed map's; each map hashes its own cells.
// The shift of a cell: two LCG steps on the bits of cell x 123, mapped to [-1, 1), times amp.
vec2 bombJitter(vec2 cell, float amp) {
  uvec2 b = floatBitsToUint(cell * 123.0);
  uvec2 h = uvec2(b.y ^ b.x, b.y + b.x) * 1664525u + 1013904223u;
  return (vec2(h) * 4.656612873077393e-10 - 1.0) * amp;
}
// The four taps of uv (the game's order: the cell, the next along v, along u, along both).
void bombTaps(vec2 uv, float amp, out vec2 t0, out vec2 t1, out vec2 t2, out vec2 t3) {
  vec2 c = ceil(uv);
  vec2 n = ceil(uv + 1.0);
  t0 = uv + bombJitter(c, amp);
  t1 = vec2(uv.x, uv.y + 1.0) + bombJitter(vec2(c.x, n.y), amp);
  t2 = vec2(uv.x + 1.0, uv.y) + bombJitter(vec2(n.x, c.y), amp);
  t3 = uv + 1.0 + bombJitter(n, amp);
}
// The taps' blend weights (tap 1 over tap 0, then tap 2, then tap 3), from the packed map's uv and
// the taps' heights h (its raw blue, read only when height-aware): w = frac(uv)^contrast along v,
// u and both; height-aware, a tap shows where saturate((its height - the blend's) / 2 + 2w - 0.5) x
// saturate(50 w), so it overlaps where it stands higher.
vec3 bombWeights(vec2 uv, vec2 bomb, vec4 h) {
  vec2 f = pow(fract(uv), vec2(abs(bomb.y)));
  float fxy = f.x * f.y;
  bool tall = bomb.y > 0.0;
  float t1 = tall ? clamp((h.y - h.x) * 0.5 + f.y * 2.0 - 0.5, 0.0, 1.0) * clamp(f.y * 50.0, 0.0, 1.0) : f.y;
  float hA = mix(h.x, h.y, t1);
  float t2 = tall ? clamp((h.z - hA) * 0.5 + f.x * 2.0 - 0.5, 0.0, 1.0) * clamp(f.x * 50.0, 0.0, 1.0) : f.x;
  float hB = mix(hA, h.z, t2);
  float t3 = tall ? clamp((h.w - hB) * 0.5 + fxy * 2.0 - 0.5, 0.0, 1.0) * clamp(fxy * 50.0, 0.0, 1.0) : fxy;
  return vec3(t1, t2, t3);
}
vec4 bombMix(vec4 s0, vec4 s1, vec4 s2, vec4 s3, vec3 t) { return mix(mix(mix(s0, s1, t.x), s2, t.y), s3, t.z); }
// The layer whose maps are read bombed (set by the per-material shader's layerPrepare, -1: none) and\n// its weights.
int gBombK = -1;
vec3 gBombT = vec3(0.0);

// A layer's color from its map's sample. A gradient runs from the bottom
// color (0) through the middle (0.5) to the top (1), as Ekur's ColorMixer node does.
// One return, no early exit: Direct3D's compiler under ANGLE reads the early-return form as a
// "potentially uninitialized variable" (warning X4000, on every layered program).
vec3 colorOf(vec4 s, int k) {
  float g = s.r;
  vec3 low = mix(L_MID(k), L_BOT(k), clamp(1.0 - g * 2.0, 0.0, 1.0));
  vec3 ramp = mix(low, L_TOP(k), clamp(g * 2.0 - 1.0, 0.0, 1.0));
  return L_KIND(k) < 0.5 ? s.rgb * L_TINT(k) : ramp;
}

// A layer's tangent-space normal from the red and green of its normal map.
vec3 normalOf(vec2 rg, int k) {
  vec2 xy = rg * 2.0 - 1.0;
  float z = sqrt(max(0.0, 1.0 - dot(xy, xy)));
  return normalize(vec3(xy * L_NINT(k), z));
}

// A layer's control: occlusion, roughness, metal (the image's red channel for a "couleur" layer,
// whose original alpha it is; a gradient layer has no metal). With the layer's roughness or metal
// switch off (KEEP_ROUGH / KEEP_METAL: layerN_enable_roughness / _metallic, infinite-library
// 4aacabf), the roughness or the metal stays the one below. L_MAT(k).w: 0 raw channels, 1 the
// layer's roughness remap and constant metal, 2 the remap with the raw metal (metalBrut).
#define ROUGH_DEFAULT 0.6
vec3 controlOf(vec3 c, int k) {
  vec4 p = L_MAT(k);
  vec3 o = vec3(c.g, p.w > 0.5 ? mix(p.y, p.x, c.b) : c.b, p.w > 0.5 && p.w < 1.5 ? p.z : (L_KIND(k) < 0.5 ? c.r : 0.0));
  return vec3(o.x, KEEP_ROUGH(k) > 0.5 ? -1.0 : o.y, KEEP_METAL(k) > 0.5 ? -1.0 : o.z);
}

vec3 overlay(vec3 a, vec3 b) {
  return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
}

// Normal mode 1: the layer's relief adds to the one below it (a "whiteout" blend).
vec3 stackNormal(vec3 n, vec3 m, float w, int k) {
  vec3 target = L_NBLEND(k) > 0.5 ? normalize(vec3(n.xy + m.xy, n.z * m.z)) : m;
  return normalize(mix(n, target, w));
}

// ctl: occlusion, roughness, metal.
struct Surface { vec3 color; vec3 normal; vec3 ctl; float f0; };

// THE MACRO CONTROL MAP (LayeredInfo.macroControle; layered level shaders e0ef557f and 437649f6,
// pixel listing 693bf529 L1585-1620, CONFIRMED in the DXIL), after the layers' blend: its overlay
// branches on the MACRO value m, ov = m <= 0.5 ? 2 b m : 1 - 2 (1 - b)(1 - m), and each intensity
// lerps from the blended value toward it:
//   roughness = lerp(r, ov(r, macro R), macro_roughness_intensity)   (L1589-1602)
//   occlusion = ao * lerp(1, macro G, macro_occlusion_intensity)      (L1604-1607)
//   metal     = lerp(m, ov(m, macro A), macro_metallic_intensity)     (L1608-1620)
// mc is the sample in the export's control order (imageControle: raw A, G, R as .r, .g, .b), k the
// three intensities. The occlusion factor multiplies the material AO for the INDIRECT light only
// (gMacroAo, taken into gAoIndirect by LAYER_INJECTIONS; Recharge audit, decoder CONFIRMED): the
// sun's and the lamps' AO weights read the layers' own occlusion (MATERIAL_AO, surf.ctl.x) without it.
float gMacroAo = 1.0;
float macroOverlay(float b, float m) {
  return m <= 0.5 ? 2.0 * b * m : 1.0 - 2.0 * (1.0 - b) * (1.0 - m);
}
void applyMacroControl(inout Surface s, vec4 mc, vec3 k) {
  float r = s.ctl.y;
  float mt = s.ctl.z;
  s.ctl.y = mix(r, macroOverlay(r, mc.b), k.x);
  gMacroAo = mix(1.0, mc.g, k.y);
  s.ctl.z = mix(mt, macroOverlay(mt, mc.r), k.z);
}

void stack(inout Surface s, vec3 c, vec3 n, vec3 ctl, float mw, int k) {
  float w = clamp(mw, 0.0, 1.0);
  s.color = mix(s.color, L_BLEND(k) > 0.5 ? overlay(s.color, c) : c, w);
  s.normal = stackNormal(s.normal, n, w, k);
  // A negative component keeps the value below (the layer's roughness / metal switch is off).
  s.ctl = vec3(ctl.x < 0.0 ? s.ctl.x : mix(s.ctl.x, ctl.x, w), ctl.y < 0.0 ? s.ctl.y : mix(s.ctl.y, ctl.y, w), ctl.z < 0.0 ? s.ctl.z : mix(s.ctl.z, ctl.z, w));
  if (L_F0(k).y > 0.5) s.f0 = mix(s.f0, L_F0(k).x, w);
}

// THE FORGE STYLE LAYERS' WEIGHTS AND RELIEF (db8cbebb pixel program 6020912e, CONFIRMED in the
// listing; the rows of LayeredInfo.etirementObjet, gForge):
// - a slot's weight takes its gradient map's green: w0 = opacity x G0 (L1362), wk = Gk x its mask
//   channel x opacity (L1676-1677), on the color (the base's color is w0 x its color, L1366-1368)
//   and on the normal; layerColor leaves the sample's green in gColorG;
// - the normal chain, in xy: acc = w0 n0.xy, then acc + wk nk.xy where slot_k_normal_blend is set
//   (L_NBLEND: the zones), lerp(acc, nk.xy, wk) where not (the grime, lerping toward flat: its
//   ASG-gradient target is not drawn) (L1699-1708, L2441-2444);
// - the material's own normal map (UV1, gForgeBase) is added once in xy, z rebuilt as
//   sqrt(saturate(1 - |xy|^2)) and the result normalized in the frame (L2448-2456, L2592-2619);
//   forgeNormal re-expresses the base normal from its UV1 frame in the layers' UV0 frame first.
// Not drawn: the ASG's grime-height gradient term (%1804 / %1809).
bool gForge = false;
float gColorG = 1.0;
vec2 gForgeXY = vec2(0.0);
vec3 gForgeBase = vec3(0.0, 0.0, 1.0);
bool gForgeHasBase = false;
void forgeStack(vec3 n, float w, int k) {
  gForgeXY = L_NBLEND(k) > 0.5 ? gForgeXY + w * n.xy : mix(gForgeXY, n.xy, w);
}
// A base normal sample (the 0..1 encoding of the maps) as a tangent-space normal, z rebuilt.
vec3 forgeBaseOf(vec2 rg) {
  vec2 xy = rg * 2.0 - 1.0;
  return vec3(xy, sqrt(clamp(1.0 - dot(xy, xy), 0.0, 1.0)));
}
// The orthonormal tangent and bitangent of uv about n (the cotangent frame of perturb, in its
// directions, made orthonormal to n).
void forgeFrame(vec3 n, vec3 p, vec2 uv, out vec3 T, out vec3 B) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
  vec3 t = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 b = dp2perp * duv1.y + dp1perp * duv2.y;
  t -= n * dot(n, t);
  b -= n * dot(n, b);
  T = dot(t, t) > 1e-24 ? normalize(t) : vec3(0.0);
  B = dot(b, b) > 1e-24 ? normalize(b) : vec3(0.0);
}
vec3 forgeNormal(vec3 n, vec3 p) {
  vec3 T0, B0, T1, B1;
  forgeFrame(n, p, gCouche, T0, B0);
  forgeFrame(n, p, vMacro, T1, B1);
  vec2 xy = gForgeXY;
  if (gForgeHasBase) {
    vec3 wb = gForgeBase.x * T1 + gForgeBase.y * B1 + gForgeBase.z * n;
    xy += vec2(dot(wb, T0), dot(wb, B0));
  }
  vec3 r = xy.x * T0 + xy.y * B0 + sqrt(clamp(1.0 - dot(xy, xy), 0.0, 1.0)) * n;
  return dot(r, r) > 1e-12 ? normalize(r) : n;
}

// The detail block (LayeredInfo.detail), packed as layer DETAIL_LAYER: present when its opacity is
// set (a missing one is packed with zeros).
#define DETAIL_LAYER ${DETAIL_LAYER}
bool hasDetail() { return L_OPACITY(DETAIL_LAYER) > 0.5; }

// Overlays the detail over the whole surface: color by overlay, normal stacked (its normal mode),
// roughness only when the block declares its own (matiere); occlusion and metal unchanged.
void applyDetail(inout Surface s, vec4 colorSample, vec2 normalRG, vec3 controlRGB) {
  int k = DETAIL_LAYER;
  s.color = overlay(s.color, colorOf(colorSample, k));
  if (L_HAS_NRM(k) > 0.5) s.normal = stackNormal(s.normal, normalOf(normalRG, k), 1.0, k);
  if (L_HAS_CTL(k) > 0.5 && L_MAT(k).w > 0.5) s.ctl.y = controlOf(controlRGB, k).y;
}

// The shader's material processing kind (LayeredInfo.traitement, packed on layer 0's row 12.z by
// packLayers): HEIGHT_FAMILY_OTHER, _DEFAULT, _COMPOSITE (heightFamily) or _TERRAIN (familyOf).
#define L_FAMILY L_ROW(0, 12).z
bool compositeFamily() { return abs(L_FAMILY - ${HEIGHT_FAMILY_COMPOSITE.toFixed(1)}) < 0.5; }
bool terrainFamily() { return L_FAMILY > ${HEIGHT_FAMILY_TERRAIN - 0.5}; }

// THE TERRAIN COMPOSITE'S BLEND BETWEEN LAYERS (shader 30b9beec, pixel program 66a7b3c0, its layer
// loop: lines ~700-1105 and 1764-1803, CONFIRMED in the DXIL): the layers run in palette order,
// each where its mask (a bilinear sample, mask channel of its rank; the base's in the export's
// alpha) is above 0, with a running height H that starts at -10; the layer's height is its mask
// plus its packed map's raw blue (bombed: the same four-tap sample as its maps) times its scale,
//   h = mask - 0.5 + (blue - 0.5) x scale
//   t = saturate((h - H) x 0.5 / width + 0.5) x saturate(mask x 50),  H = lerp(H, h, t)
// and every surface channel lerps toward the layer by t. The game divides by the width as is; the
// floor only keeps a zero width finite (a hard step either way). Returns t.
#define L_TSCALE(k) L_HEIGHT(k).x
#define L_TWIDTH(k) L_HEIGHT(k).y
float terrainWeight(inout float H, float mask, float blue, int k) {
  float h = mask - 0.5 + (blue - 0.5) * L_TSCALE(k);
  float t = clamp((h - H) * 0.5 / max(L_TWIDTH(k), 1e-6) + 0.5, 0.0, 1.0) * clamp(mask * 50.0, 0.0, 1.0);
  H += t * (h - H);
  return t;
}

// Height blend. Two forms, by processing kind (infinite-library composite-dxil.md, "Follow-up: the
// height-blend threshold form and the layer-1 mask gate", CONFIRMED in the DXIL):
// - CompositeDefault (pixel programs 3b309bf4 and 269c9333): every layer's block runs only where
//   its own macro mask channel is above 0 (fcmp ogt, 269c9333 lines 919, 1033, 1332, 1631: the base
//   on the game's red, the export's .a; layers 2, 3, 4 on the game's G, B, A, the export's R, G, B),
//   and a template layer only where next > min(rank, h + 0.5 R) - R (lines 1057-1063, the cap the
//   layer's rank: 1, 2, 3 at lines 1060, 1359, 1658). Outside, the base's running height is -1
//   (line 1032's phi default) and a layer adds nothing and leaves it (lines 1330-1331). Inside, the
//   weight is saturate((next - threshold) / R), inverted by the layer's flag, times its opacity,
//   and h += accumulation * (max(h, next) - h) (lines 1164-1173).
// - Default (5b53188f, 72991dc4) has no threshold and no gate: a continuous contrast remap on the
//   base layer's coh height, levelHeight3d's level blend, which the merged shader draws for every
//   row with a coh source. A Default row without one, and any other kind, keep the older
//   min(rank, h - 0.5 R) form below (Ekur's layer_blending / heightblend reference, matching neither
//   traced shader; INFERRED: no traced Default shader lacks the coh source).
// - Default WITHOUT a coh source (shader 4a4ee76a, pixel program f8cc6982 lines 1302-1401,
//   CONFIRMED in the DXIL; infinite-library livefire-ground-audit.md 3b): defaultWeight below, the
//   same equation as the coh blend with the base layer's own height in place of the coh's. Its
//   mask is the game's red for layer 2, green for layer 3, blue for layer 4 (the export's A, R, G:
//   the mask is exported rotated with the height blend on, levelHeight3d), and a layer weighs 0
//   where its mask is 0. The older soft form gave every such layer weight there (Live Fire's deck
//   5de03165: metal 0.80 where the game draws its metal base alone, 2026-12-05).
// One return per function (see colorOf).
bool defaultFamily() { return abs(L_FAMILY - ${HEIGHT_FAMILY_DEFAULT.toFixed(1)}) < 0.5; }
// The base layer's part (f8cc6982 lines 1309-1323): its height, layer1_heightScale x
// layer1_heightAccumulation x (control height - 0.5) + 0.5, and its occlusion, sat((control green - 1)
// x layer1_normal_intensity + 1). \`c\`: the base's control sample (height in .a, green in .g).
vec2 defaultBase(vec4 c) {
  return vec2(L_HEIGHT(0).x * L_HEIGHT(0).z * (c.a - 0.5) + 0.5, clamp((c.g - 1.0) * L_NINT(0) + 1.0, 0.0, 1.0));
}
// Layer k's weight, on the running height and occlusion \`run\` (it starts at defaultBase):
// a = heightScale x (height - 0.5); H = 0.5 + previous_height_influence x (run height - 0.5);
// Hprev = sat(H + occlusion_height_influence x (H x run occlusion - H));
// x = sat(a - 0.5 + 3 sat(height_offset + mask) - Hprev - invert x 2a);
// t = sat((1 + 10 r) x - 5 r), r = heightBlendRange; w = opacity x t (4a4ee76a lines 1304-1401).
// Then the running height moves toward the layer's (a + 0.5) by t x t x heightAccumulation and the
// running occlusion toward the layer's sat((green - 1) x normal intensity + 1) by w (shader
// 3e65bef5, pixel 5a2835fa lines 1240-1500: layers 2, 3, 4, CONFIRMED in the DXIL).
float defaultWeight(inout vec2 run, vec4 c, vec4 m, int k) {
  float mask = maskWeight(m, k);
  float a = L_HEIGHT(k).x * (c.a - 0.5);
  float hh = 0.5 + L_PREV(k) * (run.x - 0.5);
  float hp = clamp(hh + L_OCCI(k) * (hh * run.y - hh), 0.0, 1.0);
  float x = clamp(a - 0.5 + 3.0 * clamp(L_OFF(k) + mask, 0.0, 1.0) - hp - 2.0 * a * L_INV(k), 0.0, 1.0);
  float r = L_HEIGHT(k).y;
  float t = clamp((1.0 + 10.0 * r) * x - 5.0 * r, 0.0, 1.0);
  float w = L_OPACITY(k) * t;
  run.x += t * t * L_HEIGHT(k).z * (a + 0.5 - run.x);
  run.y = mix(run.y, clamp((c.g - 1.0) * L_NINT(k) + 1.0, 0.0, 1.0), w);
  return w;
}
float startHeight(float c, float mask) {
  return compositeFamily() && !(mask > 0.0) ? -1.0 : clamp(L_HEIGHT(0).x * (c + mask - 1.0), 0.0, 4.0);
}
float heightWeight(inout float h, float c, float mask, int k) {
  vec4 p = L_HEIGHT(k);
  float rank = L_RANK(k);
  float next = clamp(p.x * (c + mask - 1.0) + rank * mask, 0.0, 4.0);
  bool composite = compositeFamily();
  float threshold = composite ? min(rank, h + 0.5 * p.y) - p.y : min(rank, h - 0.5 * p.y);
  bool shown = !composite || (mask > 0.0 && next > threshold);
  // The game divides by R as is; the floor only keeps a zero range finite (a shown composite layer
  // has next > threshold, so it is fully in, as the game's saturate(+inf) gives).
  float x = clamp((next - threshold) / max(p.y, 0.0001), 0.0, 1.0);
  float w = shown ? (L_OPACITY(k) < 0.0 ? 1.0 - x : x) * L_OPACITY(k) : 0.0;
  if (shown) h += p.z * (max(h, next) - h);
  return w;
}
// CompositeDefault: where the base layer's mask channel (the export's .a) is not above 0, its block
// does not run and its color is 0 (269c9333 lines 919-920; the phi defaults of its color, lines
// 1025-1027). Only with the height blend on: the mask's alpha holds the game's red only then (himap
// imageMacroHauteur). The block's other outputs (occlusion, roughness, normal) are not gated here:
// their mapping onto this Surface is not traced (INFERRED).
vec3 baseColorGate(vec3 c, float mask, bool useHeight) {
  return useHeight && compositeFamily() && !(mask > 0.0) ? vec3(0.0) : c;
}
// Tangent frame from derivatives (Schuler, "Normal Mapping Without Precomputed Tangents"); a
// surface whose coordinates do not vary keeps its normal.
vec3 perturb(vec3 n, vec3 p, vec2 uv, vec3 t) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float len2 = max(dot(T, T), dot(B, B));
  if (len2 < 1e-24) return n;
  float inv = inversesqrt(len2);
  vec3 r = mat3(T * inv, B * inv, n) * t;
  return dot(r, r) > 1e-12 ? normalize(r) : n;
}`

// The per-material shader's sampling: one texture unit per map.
const PER_MATERIAL_SAMPLING = /* glsl */ `
// The fourth layer's control unit: a Forge style material with its own normal map (FORGE_BASE)
// binds that map there, and its layers' controls, all the one ASG, read the third unit.
#ifdef FORGE_BASE
#define CTL3 uCtl2
#else
#define CTL3 uCtl3
#endif
// Layer k's map code (packLayers' row 12.w, perMaterialCode): bit 0, its normal map is the game's
// signed BC5 (-1..1), read back in the 0..1 convention of the encoded maps (ktx2Textures3d
// isSignedNormal; the merged shader does it per array, layeredArrays3d fragmentHead); bits 1-3 and
// 4-6, the Channels of its color and control maps (the merged shader reads them from the slots).
#define L_CODE(k) int(L_ROW(k, 12).w + 0.5)
#define L_NRM_SIGNED(k) (L_CODE(k) & 1)
#define L_COL_CHANNELS(k) ((L_CODE(k) >> 1) & 7)
#define L_CTL_CHANNELS(k) ((L_CODE(k) >> 4) & 7)
// Bit 7: the color map is the control map itself, same transform and channel order (a terrain's
// gradient layer: its packed map), so the color reads the control sample (layerPrepare).
#define L_COLOR_IS_CTL(k) (((L_CODE(k) >> 7) & 1) == 1)

// Layer k's map on the layer's coordinates through transform xf: bombed (bombTaps, gBombT) when k
// is the layer layerPrepare set, a plain sample otherwise. The taps take the unshifted coordinate's
// derivatives, as the game's SampleLevel at CalculateLOD of it.
vec4 layerTap(sampler2D t, vec4 xf, int k) {
  vec2 uv = at(xf);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 s = vec4(0.0);
  if (k == gBombK) {
    vec2 t0, t1, t2, t3;
    bombTaps(uv, L_BOMB(k).x, t0, t1, t2, t3);
    s = bombMix(textureGrad(t, t0, dx, dy), textureGrad(t, t1, dx, dy), textureGrad(t, t2, dx, dy), textureGrad(t, t3, dx, dy), gBombT);
  } else {
    s = texture2D(t, uv);
  }
  return s;
}

// LAYER K'S CONTROL, READ ONCE. layerPrepare reads the control (packed) map of layer k on the
// layer's coordinates before its other maps: with texture bombing, its four taps give the bombing
// weights (their alpha, the raw blue, when height-aware) and their blend; without, one sample.
// gCtl keeps it (in its channel order) for the control, the terrain's height blend (layerBlue)
// and a color map that is the control map (L_COLOR_IS_CTL), so a terrain layer reads its packed
// map 4 times, not 16. gCtlK / gBombK -1: no control on the layer's coordinates / no bombing.
vec4 gCtl = vec4(0.0);
int gCtlK = -1;
void layerPrepare(sampler2D ctl, int k) {
  gBombK = -1;
  gCtlK = -1;
  vec2 uv = at(L_CXFORM(k));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (L_HAS_CTL(k) > 0.5 && L_HAS_CTL(k) < 1.5) {
    int ch = L_CTL_CHANNELS(k);
    if (L_BOMB(k).x > 0.0) {
      vec2 t0, t1, t2, t3;
      bombTaps(uv, L_BOMB(k).x, t0, t1, t2, t3);
      vec4 c0 = channels(textureGrad(ctl, t0, dx, dy), ch);
      vec4 c1 = channels(textureGrad(ctl, t1, dx, dy), ch);
      vec4 c2 = channels(textureGrad(ctl, t2, dx, dy), ch);
      vec4 c3 = channels(textureGrad(ctl, t3, dx, dy), ch);
      gBombT = bombWeights(uv, L_BOMB(k), L_BOMB(k).y > 0.0 ? vec4(c0.a, c1.a, c2.a, c3.a) : vec4(0.0));
      gBombK = k;
      gCtl = bombMix(c0, c1, c2, c3, gBombT);
    } else {
      gCtl = channels(textureGrad(ctl, uv, dx, dy), ch);
    }
    gCtlK = k;
  }
}

vec3 layerColor(sampler2D t, int k) {
  vec4 s = gCtl;
  if (!(k == gCtlK && L_COLOR_IS_CTL(k))) s = channels(layerTap(t, L_XFORM(k), k), L_COL_CHANNELS(k));
  gColorG = s.g;
  return colorOf(s, k);
}

vec3 layerNormal(sampler2D t, int k) {
  if (L_HAS_NRM(k) < 0.5) return vec3(0.0, 0.0, 1.0);
  vec2 rg = (L_HAS_NRM(k) > 1.5 ? texture2D(t, atOn(L_NXFORM(k), L_HAS_NRM(k))) : layerTap(t, L_NXFORM(k), k)).rg;
  return normalOf(L_NRM_SIGNED(k) == 1 ? rg * 0.5 + 0.5 : rg, k);
}

vec3 layerControl(sampler2D t, int k) {
  if (L_HAS_CTL(k) < 0.5) return vec3(1.0, ROUGH_DEFAULT, 0.0);
  vec4 c = gCtl;
  if (k != gCtlK) c = channels(texture2D(t, atOn(L_CXFORM(k), L_HAS_CTL(k))), L_CTL_CHANNELS(k));
  return controlOf(c.rgb, k);
}

// Layer k's packed map's raw blue (its control's .a, imageControleHauteur) as layerPrepare read it,
// for a terrain's height blend (terrainWeight); 0.5 (no relief) without a control on its coordinates.
float layerBlue(int k) {
  return k == gCtlK ? gCtl.a : 0.5;
}
// Layer k's control sample on the layer's coordinates, in its channel order (the height reads).
vec4 layerControlAt(sampler2D t, int k) {
  return channels(texture2D(t, at(L_CXFORM(k))), L_CTL_CHANNELS(k));
}

// Layer k stacked over s (stack), with a Forge style row's gradient-green weight and normal chain
// (forgeStack).
void stackT(inout Surface s, sampler2D tex, sampler2D nrm, sampler2D ctl, float w, int k) {
  vec3 c = layerColor(tex, k);
  float g = gForge ? gColorG : 1.0;
  vec3 n = layerNormal(nrm, k);
  stack(s, c, n, layerControl(ctl, k), w * g, k);
  if (gForge) forgeStack(n, clamp(w * g, 0.0, 1.0), k);
}

Surface layered() {
  gForge = uStretch > 0.5;
  stretchLayers(gForge);
  vec4 m = uHasMask > 0.5 ? texture2D(uMask, vMacro) : vec4(0.0);
  bool useHeight = uHasMask > 0.5 && L_HEIGHT(0).w > 0.5 && L_HAS_CTL(0) > 0.5;
  float h = useHeight ? startHeight(layerControlAt(uCtl0, 0).a, m.a) : 0.0;
  layerPrepare(uCtl0, 0);
  vec3 c0 = layerColor(uTex0, 0);
  float g0 = gForge ? gColorG : 1.0;
  vec3 n0 = layerNormal(uNrm0, 0);
  Surface s = Surface(baseColorGate(c0 * g0, m.a, useHeight), n0, layerControl(uCtl0, 0), L_F0(0).y > 0.5 ? L_F0(0).x : 0.04);
  gForgeXY = n0.xy * g0;
  gForgeHasBase = false;
#ifdef FORGE_BASE
  // The material's own normal map rides the fourth control unit (FORGE_BASE: the layers' controls
  // are all the one ASG, read from uCtl2 for the fourth layer, CTL3).
  vec2 brg = texture2D(uCtl3, vMacro).rg;
  gForgeBase = forgeBaseOf(uBaseSigned > 0.5 ? brg * 0.5 + 0.5 : brg);
  gForgeHasBase = true;
#endif
  // A terrain (terrainWeight): the base layer's own mask and height start the running height.
  bool terrain = uHasMask > 0.5 && terrainFamily();
  float th = -10.0;
  if (terrain) terrainWeight(th, m.a, layerBlue(0), 0);
  // The Default family's weights (defaultWeight) need the base layer's height and occlusion.
  bool byDefault = useHeight && !terrain && defaultFamily();
  vec2 run = byDefault ? defaultBase(layerControlAt(uCtl0, 0)) : vec2(0.5, 1.0);
  if (uCount > 1) { layerPrepare(uCtl1, 1); float mw = maskWeight(m, 1); float w = terrain ? terrainWeight(th, mw, layerBlue(1), 1) : useHeight && L_HEIGHT(1).w > 0.5 && L_HAS_CTL(1) > 0.5 ? (byDefault ? defaultWeight(run, layerControlAt(uCtl1, 1), m, 1) : heightWeight(h, layerControlAt(uCtl1, 1).a, mw, 1)) : mw * L_OPACITY(1); stackT(s, uTex1, uNrm1, uCtl1, w, 1); }
  if (uCount > 2) { layerPrepare(uCtl2, 2); float mw = maskWeight(m, 2); float w = terrain ? terrainWeight(th, mw, layerBlue(2), 2) : useHeight && L_HEIGHT(2).w > 0.5 && L_HAS_CTL(2) > 0.5 ? (byDefault ? defaultWeight(run, layerControlAt(uCtl2, 2), m, 2) : heightWeight(h, layerControlAt(uCtl2, 2).a, mw, 2)) : mw * L_OPACITY(2); stackT(s, uTex2, uNrm2, uCtl2, w, 2); }
#ifndef LAYERED_THREE_LAYERS
  if (uCount > 3) { layerPrepare(CTL3, 3); float mw = maskWeight(m, 3); float w = terrain ? terrainWeight(th, mw, layerBlue(3), 3) : useHeight && L_HEIGHT(3).w > 0.5 && L_HAS_CTL(3) > 0.5 ? (byDefault ? defaultWeight(run, layerControlAt(CTL3, 3), m, 3) : heightWeight(h, layerControlAt(CTL3, 3).a, mw, 3)) : mw * L_OPACITY(3); stackT(s, uTex3, uNrm3, CTL3, w, 3); }
#endif
  gBombK = -1;
  // No detail block here: these 13 maps already fill the texture units the lights leave (16 minus
  // reflection, sun shadow, baked light); the merged shader (layeredArrays3d) draws it, and the base
  // layer's second control map (LayerInfo.controleUV2) and the macro control map (macroControle,
  // applyMacroControl) are skipped here for the same reason. A skinned
  // mesh takes one more unit (its bone texture), so its program drops the fourth layer
  // (LAYERED_THREE_LAYERS, layeredMaterial's onBeforeCompile): 17 units fail to bind on a
  // 16-unit GPU, and the sun's shadow map is the one left unbound.
  return s;
}`

// The per-material shader reads the switches from uniform arrays (read-only there, so legal);
// the merged shader defines KEEP_* from the row's own texels (layeredArrays3d's fragmentHead).
// The two KEEP_* defines are the per-material path's: LAYER_COMPOSE only uses them, and the
// merged path defines them itself before including LAYER_COMPOSE.
const PER_MATERIAL_KEEP = /* glsl */ `
uniform float uKeepRough[${MAX_LAYERS}];
uniform float uKeepMetal[${MAX_LAYERS}];
#define KEEP_ROUGH(k) (k < ${MAX_LAYERS} ? uKeepRough[k] : 0.0)
#define KEEP_METAL(k) (k < ${MAX_LAYERS} ? uKeepMetal[k] : 0.0)`

/** The per-material shader's declarations and sampling (its onBeforeCompile's first insertion). */
export const FRAGMENT_HEAD = UNIFORMS_HEAD + PER_MATERIAL_KEEP + LAYER_COMPOSE + PER_MATERIAL_SAMPLING

/**
 * LAYER_CUT_ALPHA: the per-material shader's cutout alpha (under USE_ALPHATEST): the composed
 * style mask's alpha (`decoupeMasque`) or the first layer's color map's. The merged shader swaps
 * it for its row's own (layeredArrays3d's MERGED_CUT_ALPHA).
 */
export const LAYER_CUT_ALPHA = 'diffuseColor.a = uMaskCut > 0.5 ? texture2D(uMask, vMacro).a : texture2D(uTex0, at(L_XFORM(0))).a;'

/**
 * LAYER_INJECTIONS: the replacements, in three.js's standard shader, that place the layers'
 * surface (`layered()`) in place of the color, roughness, metal and normal.
 */
export const LAYER_INJECTIONS: readonly (readonly [string, string])[] = [
  // The layers' occlusion (control map G, `surf.ctl.x`) is the game's material AO, never an albedo
  // factor: with the screen-space occlusion it makes the pixel's ao (`gAoMin`), which scales the
  // indirect light whole (`indirectAo3d` AO_APPLY, or before the lights end without the baked
  // graft, below) and the direct lights by their pvAoParams weights (DIRECT_AO_HEAD).
  ['#include <map_fragment>', `#include <map_fragment>\nSurface surf = layered();\ndiffuseColor.rgb = surf.color;\n#define MATERIAL_AO surf.ctl.x\n#ifdef USE_ALPHATEST\n${LAYER_CUT_ALPHA}\n#endif`],
  ['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = surf.ctl.y;'],
  ['#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = surf.ctl.z;'],
  // A Forge style row's relief is its own chain (forgeNormal), the other rows' the layers' stack;
  // both are taken outside the branch (their derivatives).
  ['#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec3 forgeN = forgeNormal(normal, -vViewPosition);\nvec3 layerN = perturb(normal, -vViewPosition, L_HAS_NRM(0) > 1.5 ? vMacro : vCouche, surf.normal);\nnormal = gForge ? forgeN : layerN;'],
  ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = mix(vec3(clamp(surf.f0, 0.0, 1.0)), diffuseColor.rgb, metalnessFactor);'],
  // The material's share of the pixel's ao (`gAoMin`, indirectAo3d DIRECT_AO_HEAD) before the
  // lights begin: the sun and the lamps take their AO weights from it.
  ['#include <lights_pars_begin>', `#include <lights_pars_begin>${DIRECT_AO_HEAD}`],
  // The indirect light's share (`gAoIndirect`) also takes the macro control map's occlusion
  // (gMacroAo, applyMacroControl), which the direct lights do not.
  ['#include <lights_fragment_begin>', '#ifdef MATERIAL_AO\ngAoMin = min(gAoMin, MATERIAL_AO);\ngAoIndirect = min(gAoIndirect, MATERIAL_AO * gMacroAo);\n#endif\n#include <lights_fragment_begin>'],
  ['#include <lights_fragment_end>', `#if defined( RE_IndirectDiffuse ) && !defined( INDIRECT_AO_APPLIED )\n${indirectOcclusion('gAoIndirect')}\n#endif\n#include <lights_fragment_end>`],
]

/** Names of GLTFLoader's coordinate sets (TEXCOORD_n). */
export const UV_NAMES: readonly string[] = ['uv', 'uv1', 'uv2']

/**
 * prepareLayerUVs exposes the macro mask's set and the layers' set (`jeuMasque`,
 * `jeuCouches`) under names of the shader's own, to avoid crossing three.js's attributes.
 * With no mask, the mask's set is not read (it may be missing). A map laid on the mask's set reads
 * the layer's set on a geometry without it (Ekur keeps the active map when UV1 is missing).
 */
export function prepareLayerUVs(geometry: THREE.BufferGeometry, info: LayeredInfo): boolean {
  const layer = geometry.getAttribute(UV_NAMES[info.jeuCouches] ?? '')
  const own = usesMaskSet(info) ? geometry.getAttribute(UV_NAMES[info.jeuMasque] ?? '') : undefined
  const macro = info.masque >= 0 ? own : (own ?? layer)
  if (!macro || !layer) return false
  geometry.setAttribute('cMacro', macro)
  geometry.setAttribute('cUv', layer)
  // The coh texture's set, mesh UV0 (the merged shader's vCoh); the same buffer as `uv`, so
  // nothing is copied, and the mask's set where a geometry has no UV0.
  geometry.setAttribute('cCoh', geometry.getAttribute(UV_NAMES[0]) ?? macro)
  return true
}

/**
 * glTF texture index -> three.js texture: null for an absent map (negative index), and null for a
 * map that failed to load (recorded with `where`, `missingTextures3d`), which the material then
 * draws without, as it does an absent one.
 */
async function loadTexture(parser: GLTFParser, index: number | undefined, colorSpace: THREE.ColorSpace, where: string) {
  if (index === undefined || index < 0) return null
  const t = await loadTextureOrSkip(parser, index, where)
  if (t) t.colorSpace = colorSpace
  return t
}

const xform = (scale?: [number, number], offset?: [number, number]) => [scale?.[0] ?? 1, scale?.[1] ?? 1, offset?.[0] ?? 0, offset?.[1] ?? 0]

const rgb = (c?: [number, number, number]) => c ?? [0, 0, 0]

/**
 * bombRow: a layer's texture bombing on its row 10.zw (L_BOMB): the amplitude (0: no bombing) and
 * the contrast, negative when the blend is not height-aware. A bombing whose amplitude or contrast
 * is not positive is none.
 */
export function bombRow(b?: [number, number, number]): [number, number] {
  if (!b || !(b[0] > 0) || !(b[1] > 0)) return [0, 0]
  return [b[0], b[2] > 0.5 ? b[1] : -b[1]]
}

/**
 * perMaterialCode: layer k's map code on its row 12.w for the per-material shader (L_CODE): bit 0
 * its normal map is signed, bits 1-3 its color map's Channels, bits 4-6 its control map's, bit 7
 * its color map is its control map (colorIsControl: the shader reuses the control's sample).
 */
export function perMaterialCode(signedNormal: boolean, color: Channels = 0, control: Channels = 0, colorIsControl = false): number {
  return (signedNormal ? 1 : 0) | (color << 1) | (control << 4) | (colorIsControl ? 128 : 0)
}

const sameXform = (a?: [number, number], b?: [number, number]) => (a?.[0] ?? 1) === (b?.[0] ?? 1) && (a?.[1] ?? 1) === (b?.[1] ?? 1)

/**
 * colorIsControl: the layer's color map is its control map, read through the same transform and
 * channel order (a terrain's gradient layer, whose color is its packed map), so one sample serves
 * both.
 */
export function colorIsControl(l: LayerInfo): boolean {
  return l.texture !== undefined && l.texture >= 0 && l.texture === l.controle && (l.canauxTexture ?? 0) === (l.canauxControle ?? 0) &&
    sameXform(l.echelle, l.echelleControle) && sameXform(l.decalage ?? [0, 0], l.decalageControle ?? [0, 0]) && !l.controleMacro
}
/**
 * packLayers files the layers' constants into the single `uLayer` array (and the roughness /
 * metal switches into the `keepRough` / `keepMetal` arrays): per layer k, LAYER_ROWS vec4
 * starting at k * LAYER_ROWS:
 * - 0: color's echelle.xy, decalage.xy; 1: same for the normal; 2: same for the control;
 * - 3: teinte.rgb, sorte (0 couleur, 1 degrade); 4: haut.rgb, melange;
 * - 5: milieu.rgb, opacite; 6: bas.rgb, normal intensity;
 * - 7: has a normal, normal mode, has a control, template rank (`rang`, defaulting to k); a
 *   normal or control laid on the mask's coordinates (`normaleMacro`, `controleMacro`) counts 2;
 * - 8: hauteur (a terrain layer: hauteurTerrain's scale and width in .xy, .w 0); 9: matiere; 10: F0 and its presence flag, the texture bombing's amplitude (0: none)
 *   and contrast, negative when the bombing is not height-aware (`bombe`, L_BOMB);
 * - 11: the coh blend's decalage, courbure, occlusion, inversion;
 * - 12: the coh blend's precedente, occludeMacro, the height blend's family (`family`,
 *   heightFamily: layer 0 only, 0 on the others), the layer's map code (`codes[k]`,
 *   `perMaterialCode`: the per-material shader's L_CODE; the merged path leaves it 0, its arrays
 *   and slots say the same).
 * A missing layer gets neutral transforms (1, 1, 0, 0) and zero everywhere else.
 * `hasNormal[k]` / `hasControl[k]`: layer k's map is loaded. The detail block (`detail`, its maps
 * loaded per `detailHasNormal` / `detailHasControl`) is packed at DETAIL_LAYER like a layer; with
 * none, that block is the missing-layer filler (opacity 0: `hasDetail()` is false).
 */
export function packLayers(
  layers: readonly LayerInfo[],
  hasNormal: readonly boolean[],
  hasControl: readonly boolean[],
  detail?: LayerInfo,
  detailHasNormal = false,
  detailHasControl = false,
  family = HEIGHT_FAMILY_OTHER,
  codes: readonly number[] = [],
  uvSets: readonly number[] = [],
): { uLayer: Float32Array; keepRough: Float32Array; keepMetal: Float32Array } {
  const out = new Float32Array(PACKED_LAYERS * LAYER_ROWS * 4)
  const keepRough = new Float32Array(PACKED_LAYERS)
  const keepMetal = new Float32Array(PACKED_LAYERS)
  for (let k = 0; k < PACKED_LAYERS; k++) {
    const isDetail = k === DETAIL_LAYER
    const l: LayerInfo | undefined = isDetail ? (detail && { ...detail, rang: DETAIL_LAYER }) : layers[k]
    const withNormal = isDetail ? detailHasNormal : hasNormal[k]
    const withControl = isDetail ? detailHasControl : hasControl[k]
    const o = k * LAYER_ROWS * 4
    if (!l) {
      out.set([...xform(), ...xform(), ...xform()], o)
      continue
    }
    keepRough[k] = l.sansRugosite ? 1 : 0
    keepMetal[k] = l.sansMetal ? 1 : 0
    out.set([
      ...xform(l.echelle, l.decalage),
      ...xform(l.echelleNormale, l.decalageNormale),
      ...xform(l.echelleControle, l.decalageControle),
      ...rgb(l.teinte), l.sorte === 'couleur' ? 0 : 1,
      ...rgb(l.haut), l.melange ?? 0,
      ...rgb(l.milieu), l.opacite ?? 0,
      ...rgb(l.bas), l.intensiteNormale ?? 1,
      withNormal ? (l.normaleMacro ? 2 : 1) : 0, l.melangeNormale ?? 0, withControl ? (l.controleMacro ? 2 : 1) : 0, l.rang ?? k,
      ...(l.hauteur ?? (l.hauteurTerrain ? [l.hauteurTerrain[0], l.hauteurTerrain[1], 0] : [0, 0, 0])), l.hauteur ? 1 : 0,
      ...(l.matiere ?? [0, 0, 0]), l.matiere ? (l.metalBrut ? 2 : 1) : 0,
      l.f0 ?? 0, l.f0 === undefined ? 0 : 1, ...bombRow(l.bombe),
      l.hauteurNiveau?.decalage ?? 0, l.hauteurNiveau?.courbure ?? 0, l.hauteurNiveau?.occlusion ?? 0, l.hauteurNiveau?.inversion ?? 0,
      l.hauteurNiveau?.precedente ?? 0, l.hauteurNiveau?.occludeMacro ?? 0, k === 0 ? family : 0, isDetail ? 0 : (codes[k] ?? 0) + 256 * (uvSets[k] ?? 0),
    ], o)
  }
  return { uLayer: out, keepRough, keepMetal }
}

/**
 * loadLayerTextures loads each layer's color, normal and control maps and the mask. A function of
 * its own so that `layeredMaterial`, whose closures stay on the material (`onBeforeCompile`,
 * `customProgramCacheKey`), never names the decoder in a closure: V8 keeps every variable an inner
 * closure uses in one context shared by all of a function's closures, so every layered material
 * held the GLB's decoder and its 500 MB binary chunk for the whole session (Aquarius, 2026-11-18
 * heap snapshot).
 */
function loadLayerTextures(layers: readonly LayerInfo[], info: LayeredInfo, parser: GLTFParser, name: string) {
  const color = (l: LayerInfo) => (l.sorte === 'couleur' ? THREE.SRGBColorSpace : THREE.NoColorSpace)
  const where = `layered material ${name || '(unnamed)'}`
  const load = (p: GLTFParser, index: number | undefined, colorSpace: THREE.ColorSpace) => loadTexture(p, index, colorSpace, where)
  return Promise.all([
    Promise.all(layers.map((l) => load(parser, l.texture, color(l)))),
    Promise.all(layers.map((l) => load(parser, l.normale, THREE.NoColorSpace))),
    Promise.all(layers.map((l) => load(parser, l.controle, THREE.NoColorSpace))),
    load(parser, info.masque, THREE.NoColorSpace),
    // The detail block's maps (a gradient layer: its color map is an index, not sRGB).
    Promise.all([info.detail?.texture, info.detail?.normale, info.detail?.controle].map((t) => load(parser, t, THREE.NoColorSpace))),
    // The base layer's own coh texture (linear data), read by the merged shader only.
    load(parser, info.hauteurNiveau?.texture, THREE.NoColorSpace),
    // The wetness mask, puddle normal and water height map (linear data), read by the merged
    // shader only.
    Promise.all([info.mouille?.masque, info.mouille?.normale, info.mouille?.rohg].map((t) => load(parser, t, THREE.NoColorSpace))),
    // The base layer's second control map (linear data), read by the merged shader only.
    load(parser, layers[0]?.controleUV2?.texture, THREE.NoColorSpace),
    // A Forge style material's own normal map (normaleBase, linear data), on the mask's set.
    load(parser, info.etirementObjet ? info.normaleBase : undefined, THREE.NoColorSpace),
    // A Forge foliage bush's world tint map (FOLIAGE_TINT, sRGB color), only on a one-layer
    // material: it rides the free second layer unit.
    load(parser, layers.length === 1 ? info.translucidite?.teinte?.carte : undefined, THREE.SRGBColorSpace),
    // The macro control map (linear data), read by the merged shader only.
    load(parser, info.macroControle?.texture, THREE.NoColorSpace),
  ])
}

/**
 * layeredMaterial clones `base` (same lighting, same fog) and replaces its color, normal,
 * roughness and metal with the layer composition from `info`.
 */
export async function layeredMaterial(
  base: THREE.MeshStandardMaterial,
  info: LayeredInfo,
  parser: GLTFParser,
): Promise<THREE.MeshStandardMaterial> {
  const layers = info.couches.slice(0, MAX_LAYERS)
  const [maps, normals, controls, mask, [detailMap, detailNormal, detailControl], coh, [wetMask, wetNormal, wetHeight], controlUV2, baseNormal, tintMap, macroControl] = await loadLayerTextures(layers, info, parser, base.name)
  // A detail block draws only with its gradient map.
  const detail = detailMap ? info.detail : undefined

  const uniforms: Record<string, THREE.IUniform> = {
    uMask: { value: mask },
    uHasMask: { value: mask ? 1 : 0 },
    uMaskCut: { value: mask && info.decoupeMasque ? 1 : 0 },
    uStretch: { value: info.etirementObjet ? 1 : 0 },
    uBaseSigned: { value: baseNormal && isSignedNormal(baseNormal) ? 1 : 0 },
    uCount: { value: layers.length },
    // A single, already-flat array: three.js sends it as-is on every material change (a uniform
    // array has no cache, every array costs a send).
    // The detail block is not packed: this shader does not draw it (see layered()). The switch
    // arrays hold the template layers (MAX_LAYERS, the detail block has no switches).
    ...(() => {
      const packed = packLayers(layers, normals.map((t) => t !== null), controls.map((t) => t !== null), undefined, false, false, familyOf(info), layers.map((l, k) => perMaterialCode(isSignedNormal(normals[k]), maps[k] ? l.canauxTexture : 0, controls[k] ? l.canauxControle : 0, maps[k] !== null && controls[k] !== null && colorIsControl(l))), layerUvSelectors(info))
      return {
        uLayer: { value: packed.uLayer },
        uKeepRough: { value: packed.keepRough.subarray(0, MAX_LAYERS) },
        uKeepMetal: { value: packed.keepMetal.subarray(0, MAX_LAYERS) },
      }
    })(),
  }
  for (let k = 0; k < MAX_LAYERS; k++) {
    uniforms[`uTex${k}`] = { value: maps[k] ?? null }
    uniforms[`uNrm${k}`] = { value: normals[k] ?? null }
    uniforms[`uCtl${k}`] = { value: controls[k] ?? null }
  }
  // FORGE_BASE: the material's own normal map takes the fourth control unit (CTL3).
  if (baseNormal) uniforms.uCtl3 = { value: baseNormal }
  // A clump's foliage translucency (FOLIAGE_TRANSLUCENCY): its own program, made with the material
  // at load, so the warm-up compiles it like any other layered program.
  const foliage = info.translucidite
  if (foliage) Object.assign(uniforms, foliageUniforms(foliage))
  // A Forge foliage bush's world tint chain (FOLIAGE_TINT): its map in the free second layer unit.
  const tint = foliage?.teinte && tintMap ? foliage.teinte : undefined
  // A Forge foliage bush's transmission (FOLIAGE_WEIGHT): its amount reads the geometry's per-vertex
  // weight _poids (himap poids_feuillage.go), in its own program made here at load.
  const weight = foliage?.transmission !== undefined
  if (tint) {
    Object.assign(uniforms, foliageTintUniforms(tint))
    uniforms.uTex1 = { value: tintMap }
  }
  // A clump's roughness over distance (ROUGH_DISTANCE), the same way.
  const roughDistance = info.rugositeDistance
  if (roughDistance) Object.assign(uniforms, roughDistanceUniforms(roughDistance))

  const m = base.clone()
  m.color.set(1, 1, 1)
  // The layers' textures live in uniforms, outside the fields three.js disposes: the material
  // names them for whoever releases it (mapModel).
  m.userData.textures = [...maps, ...normals, ...controls, mask, detailMap, detailNormal, detailControl, coh, wetMask, wetNormal, wetHeight, controlUV2, baseNormal, tintMap, macroControl].filter((t): t is THREE.Texture => t !== null)
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${LAYER_VERTEX_HEAD}`)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMacro = cMacro;\nvCouche = cUv;\nvCoh = cCoh;')
      .replace(...LAYER_STRETCH_VERTEX)
    shader.fragmentShader = LAYER_INJECTIONS.reduce(
      (s, [from, to]) => s.replace(from, to),
      shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`),
    )
    // A skinned mesh's program also binds its bone texture: past the GPU's 16 units with all four
    // layers, so its program reads three (see layered()). three.js compiles skinned and unskinned
    // programs apart (skinning is in its program key), so the static meshes keep four.
    if (shader.skinning) shader.fragmentShader = `#define LAYERED_THREE_LAYERS\n${shader.fragmentShader}`
    if (baseNormal) shader.fragmentShader = `#define FORGE_BASE\n${shader.fragmentShader}`
    if (foliage) applyFoliage(shader, tint !== undefined, weight)
    if (roughDistance) applyRoughDistance(shader)
  }
  m.customProgramCacheKey = () => `couches-v18${baseNormal ? '-fb' : ''}${foliage ? '-tr' : ''}${tint ? '-tt' : ''}${weight ? '-tw' : ''}${roughDistance ? '-rd' : ''}`
  compositions.set(m, { info, layers, maps, normals, controls, mask, detail, detailMap, detailNormal, detailControl, coh, wetMask, wetNormal, wetHeight, controlUV2, baseNormal, macroControl })
  return m
}

/** The cutout layered materials' shadow depth materials (`layeredCutDepth`), one per material. */
const cutDepths = new WeakMap<THREE.Material, THREE.MeshDepthMaterial>()

/** The cut depth program's cache key, bumped when its injection changes. */
export const CUT_DEPTH_CACHE_KEY = 'couches-cut-depth-v1'

/**
 * layeredCutDepth gives a cutout layered material (`alphaTest` set: glTF MASK, himap's
 * `extras.decoupe`) the shadow depth material that cuts the same holes: three.js's own depth
 * material alpha-tests only a material's `map`, and a layered material keeps its maps in
 * uniforms, so its holes cast solid shadows. The game's depth-only program carries the clip
 * (Library poster-clip-dxil.md: Streets' torn posters, shader 4c8f46d6), so the depth draw reads
 * the alpha the main draw reads: the first layer's color map on the layers' coordinates, or the
 * composed style mask on the mask's (`decoupeMasque`). It stays an opaque depth write; the
 * threshold is the material's `alphaTest`, which three.js copies onto the depth material on every
 * shadow draw. One per material, released with it. null for a material without a cut or an
 * unread cut map.
 */
export function layeredCutDepth(m: THREE.Material): THREE.MeshDepthMaterial | null {
  if (!(m.alphaTest > 0)) return null
  const known = cutDepths.get(m)
  if (known) return known
  const c = compositions.get(m)
  if (!c) return null
  const onMask = c.mask !== null && c.info.decoupeMasque === true
  const texture = onMask ? c.mask : (c.maps[0] ?? null)
  if (!texture) return null
  const l = c.layers[0]
  const uniforms: Record<string, THREE.IUniform> = {
    uCutTex: { value: texture },
    uCutXform: { value: new THREE.Vector4(...(onMask ? xform() : xform(l?.echelle, l?.decalage))) },
    uCutOnMask: { value: onMask ? 1 : 0 },
  }
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  depth.alphaTest = m.alphaTest
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${LAYER_VERTEX_HEAD}`)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMacro = cMacro;\nvCouche = cUv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uCutTex;\nuniform vec4 uCutXform;\nuniform float uCutOnMask;\nvarying vec2 vMacro;\nvarying vec2 vCouche;')
      .replace('#include <alphatest_fragment>', '#ifdef USE_ALPHATEST\ndiffuseColor.a = texture2D(uCutTex, (uCutOnMask > 0.5 ? vMacro : vCouche) * uCutXform.xy + uCutXform.zw).a;\n#endif\n#include <alphatest_fragment>')
  }
  depth.customProgramCacheKey = () => CUT_DEPTH_CACHE_KEY
  m.addEventListener('dispose', () => depth.dispose())
  cutDepths.set(m, depth)
  return depth
}

/** A layered material's composition: its layers and the loaded map for each slot. */
export interface LayeredComposition {
  info: LayeredInfo
  /** The layers read (at most MAX_LAYERS). */
  layers: readonly LayerInfo[]
  maps: readonly (THREE.Texture | null)[]
  normals: readonly (THREE.Texture | null)[]
  controls: readonly (THREE.Texture | null)[]
  mask: THREE.Texture | null
  /** The detail block drawn (`LayeredInfo.detail`, undefined when absent or its map is missing). */
  detail?: LayerInfo
  detailMap: THREE.Texture | null
  detailNormal: THREE.Texture | null
  detailControl: THREE.Texture | null
  /** The base layer's own coh texture (`hauteurNiveau.texture`), null when the material binds none. */
  coh: THREE.Texture | null
  /** The wetness mask (`mouille.masque`), null without a wetness layer. */
  wetMask: THREE.Texture | null
  /** The wetness puddle normal (`mouille.normale`), null without one. */
  wetNormal: THREE.Texture | null
  /** The wetness's own height map (`mouille.rohg`), null without one; merged shader only. */
  wetHeight?: THREE.Texture | null
  /** The base layer's second control map (`couches[0].controleUV2`), null without one. */
  controlUV2: THREE.Texture | null
  /** A Forge style material's own normal map (`normaleBase`), null without one. */
  baseNormal: THREE.Texture | null
  /** The macro control map (`macroControle`), null without one; drawn by the merged shader only. */
  macroControl?: THREE.Texture | null
}

const compositions = new WeakMap<THREE.Material, LayeredComposition>()

/**
 * layeredComposition returns the composition of a material made by `layeredMaterial` (undefined
 * for any other material): the map's material merge (`layeredMerge3d`) reads it back.
 */
export function layeredComposition(material: THREE.Material): LayeredComposition | undefined {
  return compositions.get(material)
}
