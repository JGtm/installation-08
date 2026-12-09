// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** Tests glass material selection and stencil decals. */
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { isDecalPrint } from './decalBatch3d'
import { glowStateAt, type GlowAnimSpec } from './glowAnimation3d'
import { isMergedMaterial, MERGED_CUT_TEST } from './layeredArrays3d'
import { CUT_DEPTH_CACHE_KEY, layeredCutDepth, layeredMaterial, type LayeredInfo } from './layeredMaterial'
import { CLIP_TEXEL } from './layeredPlan3d'
import { applyCoverage, applyDecalMask, castsSunShadow, DECAL_TINT, decalPrintMaterial, decalStencilMaterial, layeredGlassDensityNote, loadLayerModel, glassTintOf, packNormals, seeThroughBlending, seeThroughGlowMaterial, seeThroughLayers } from './mapModel'
import { meterGlowOf } from './emitterMeter3d'
import { GAME_LEVEL_KEY, signFloorOf } from './signMask3d'

/** A 2u-wide horizontal square at three.js height `y = 1`. */
const SQUARE = [-1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1]
const INDICES = [0, 2, 1, 0, 3, 2]

/** The layered description of a dark glass (linear RGB), as in the map's GLB. */
const DARK_LAYERS: LayeredInfo = {
  couches: [
    { sorte: 'degrade', bas: [0.127, 0.127, 0.127], milieu: [0.095, 0.095, 0.095], haut: [0.091, 0.091, 0.091], opacite: 1 },
  ],
  masque: -1,
  jeuMasque: 0,
  jeuCouches: 0,
}

/** The expected tint: the average of the first layer's `bas`, `milieu` and `haut`. */
const EXPECTED_TINT = (0.127 + 0.095 + 0.091) / 3

/**
 * tinyGlb: a GLB reduced to one square per parent node: two dark glasses (same layers), one clear
 * glass (no layers), and three structure surfaces to test the stencil decal's placement — a
 * decal on the game's shader with no texture, a foreign shader, and a reference structure.
 */
function tinyGlb(glass: LayeredInfo = DARK_LAYERS): ArrayBuffer {
  const bin = new ArrayBuffer(60)
  new Float32Array(bin, 0, 12).set(SQUARE)
  new Uint16Array(bin, 48, 6).set(INDICES)
  const mesh = (material: number) => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material }] })
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 6, 7, 8] }],
    nodes: [
      { name: 'vitre_sombre_a', children: [3] },
      { name: 'vitre_sombre_b', children: [4] },
      { name: 'vitres', children: [5] },
      { mesh: 0 },
      { mesh: 1 },
      { mesh: 2 },
      { name: 'structure_plain', children: [9] },
      { name: 'decal_pochoir', children: [10] },
      { name: 'structure_autre', children: [11] },
      { mesh: 3 },
      { mesh: 4 },
      { mesh: 5 },
    ],
    meshes: [mesh(0), mesh(1), mesh(2), mesh(3), mesh(4), mesh(5)],
    materials: [
      { name: 'mat_sombre_a', extras: { vitre: true, couches: glass } },
      { name: 'mat_sombre_b', extras: { vitre: true, couches: glass } },
      { name: 'mat_vitre', extras: { vitre: true } },
      { name: 'mat_plain' },
      { name: 'mat_decal', extras: { shader: 3233303146 } },
      { name: 'mat_autre', extras: { shader: 0x1234 } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 12, target: 34963 },
    ],
    buffers: [{ byteLength: 60 }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  const binAt = 20 + jsonLength
  view.setUint32(binAt, bin.byteLength, true)
  view.setUint32(binAt + 4, 0x004e4942, true)
  out.set(new Uint8Array(bin), binAt + 8)
  return out.buffer
}

/**
 * glbOf: a GLB of one square per material, each under a parent node `n<rank>`; `uv` adds a
 * TEXCOORD_0, and `normals` (per material) a NORMAL, as the map build writes for a geometry group
 * that carries the game's own vertex normals (BuildFormat 82).
 */
function glbOf(materials: object[], uv = false, normals?: boolean[]): ArrayBuffer {
  const hasNormals = normals?.some(Boolean) ?? false
  const uvBytes = uv ? 32 : 0
  const bin = new ArrayBuffer(60 + uvBytes + (hasNormals ? 48 : 0))
  new Float32Array(bin, 0, 12).set(SQUARE)
  new Uint16Array(bin, 48, 6).set(INDICES)
  if (uv) new Float32Array(bin, 60, 8).set([0, 0, 1, 0, 1, 1, 0, 1])
  if (hasNormals) new Float32Array(bin, 60 + uvBytes, 12).set([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  const n = materials.length
  const attributesOf = (i: number): Record<string, number> => {
    const a: Record<string, number> = { POSITION: 0 }
    if (uv) a.TEXCOORD_0 = 2
    if (normals?.[i]) a.NORMAL = uv ? 3 : 2
    return a
  }
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_emissive_strength'],
    scene: 0,
    scenes: [{ nodes: materials.map((_, i) => i) }],
    nodes: [
      ...materials.map((_, i) => ({ name: `n${i}`, children: [n + i] })),
      ...materials.map((_, i) => ({ mesh: i })),
    ],
    meshes: materials.map((_, i) => ({ primitives: [{ attributes: attributesOf(i), indices: 1, material: i }] })),
    materials,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
      ...(uv ? [{ bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' }] : []),
      ...(hasNormals ? [{ bufferView: uv ? 3 : 2, componentType: 5126, count: 4, type: 'VEC3' }] : []),
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 12, target: 34963 },
      ...(uv ? [{ buffer: 0, byteOffset: 60, byteLength: 32, target: 34962 }] : []),
      ...(hasNormals ? [{ buffer: 0, byteOffset: 60 + uvBytes, byteLength: 48, target: 34962 }] : []),
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  const binAt = 20 + jsonLength
  view.setUint32(binAt, bin.byteLength, true)
  view.setUint32(binAt + 4, 0x004e4942, true)
  out.set(new Uint8Array(bin), binAt + 8)
  return out.buffer
}

function meshUnder(root: THREE.Object3D, node: string): THREE.Mesh {
  const found = root.getObjectByName(node)?.children[0]
  if (!(found instanceof THREE.Mesh)) throw new Error(`no mesh under ${node}`)
  return found
}

describe('glassTintOf', () => {
  it('averages the first layer\'s colors (bas, milieu, haut)', () => {
    const tint = glassTintOf(DARK_LAYERS)
    expect(tint).toEqual([EXPECTED_TINT, EXPECTED_TINT, EXPECTED_TINT])
  })

  it('includes only the colors present', () => {
    const info: LayeredInfo = { couches: [{ sorte: 'couleur', bas: [0.1, 0.2, 0.3], opacite: 1 }], masque: -1, jeuMasque: 0, jeuCouches: 0 }
    expect(glassTintOf(info)).toEqual([0.1, 0.2, 0.3])
  })

  it('returns null with no layer and no color', () => {
    expect(glassTintOf({ couches: [], masque: -1, jeuMasque: 0, jeuCouches: 0 })).toBeNull()
    expect(glassTintOf({ couches: [{ sorte: 'couleur' }], masque: -1, jeuMasque: 0, jeuCouches: 0 })).toBeNull()
  })
})

describe('layered glass', () => {
  const glass = (layers: LayeredInfo['couches']): LayeredInfo => ({ couches: layers, masque: -1, jeuMasque: 1, jeuCouches: layers.length })
  const gradient = (value: number) => ({ sorte: 'degrade' as const, bas: [value, value, value] as [number, number, number], milieu: [value, value, value] as [number, number, number], haut: [value, value, value] as [number, number, number], opacite: 1 })

  it.each([
    ['black single layer', glass([gradient(0)])],
    ['dark gray two layers', glass([gradient(0.105), gradient(0.06)])],
  ])('uses the shared clear glass for %s', async (_name, info) => {
    const layer = await loadLayerModel(tinyGlb(info), null)
    const material = meshUnder(layer.root, 'vitre_sombre_a').material as THREE.MeshStandardMaterial
    expect(material).toBe(meshUnder(layer.root, 'vitres').material)
    expect(material.color.getHex()).toBe(0x9fd4ff)
    expect(material.transparent).toBe(true)
    expect(material.opacity).toBe(0.18)
    expect(material.depthWrite).toBe(false)
    expect(material.side).toBe(THREE.DoubleSide)
    layer.dispose()
  })

  it('retains and shares multiply blending for a readable tint', async () => {
    const layer = await loadLayerModel(tinyGlb(glass([gradient(0.5)])), null)
    const material = meshUnder(layer.root, 'vitre_sombre_a').material as THREE.MeshBasicMaterial
    expect(material).toBe(meshUnder(layer.root, 'vitre_sombre_b').material)
    expect(material).not.toBe(meshUnder(layer.root, 'vitres').material)
    expect(material).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(material.blending).toBe(THREE.MultiplyBlending)
    expect(material.color.r).toBeCloseTo(0.5)
    expect(material.transparent).toBe(true)
    expect(material.depthWrite).toBe(false)
    expect(material.side).toBe(THREE.DoubleSide)
    layer.dispose()
  })
})

describe('self-lit surfaces', () => {
  const strength = (value: number) => ({ KHR_materials_emissive_strength: { emissiveStrength: value } })
  // Streets' NMPD sign: a dim blue tint at a high force (0.114 x 59).
  const sign = { name: 'sign', alphaMode: 'BLEND', emissiveFactor: [0.008, 0.024, 0.114], extensions: strength(59), extras: { melange: 1, emissionImage: true } }
  const freeSign = { name: 'free', alphaMode: 'BLEND', emissiveFactor: [0.685, 0.767, 1], extensions: strength(2), extras: { melange: 6, emissionImage: true } }
  const litGlass = { name: 'glass', alphaMode: 'BLEND', emissiveFactor: [1, 1, 1], extensions: strength(4), extras: { melange: 3, vitre: true } }
  const screen = { name: 'screen', emissiveFactor: [0.15, 0.15, 0.15], extensions: strength(60), extras: { emissionImage: true } }
  const neon = { name: 'neon', emissiveFactor: [0.745, 0.018, 0.745], extensions: strength(120), extras: {} }

  it('draws a see-through sign as its added picture at the game\'s color x force', async () => {
    const layer = await loadLayerModel(glbOf([sign]), null)
    const m = meshUnder(layer.root, 'n0').material as THREE.MeshBasicMaterial
    expect(m).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(m.blending).toBe(THREE.AdditiveBlending)
    expect(m.transparent).toBe(true)
    expect(m.depthWrite).toBe(false)
    expect(m.fog).toBe(false)
    expect(m.side).toBe(THREE.DoubleSide)
    expect(m.color.b).toBeCloseTo(0.114 * 59)
    expect(m.color.r).toBeCloseTo(0.008 * 59)
    layer.dispose()
  })

  it('keeps the brighter of picture and background for the maximum blend', async () => {
    const layer = await loadLayerModel(glbOf([freeSign]), null)
    const m = meshUnder(layer.root, 'n0').material as THREE.MeshBasicMaterial
    expect(m.blending).toBe(THREE.CustomBlending)
    expect(m.blendEquation).toBe(THREE.MaxEquation)
    expect(m.color.b).toBeCloseTo(2)
    layer.dispose()
  })

  it('draws an alpha-blended unlit holo overlay with NormalBlending and decoded opacity', async () => {
    const holo = {
      name: 'holo', alphaMode: 'BLEND',
      pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 0.8], roughnessFactor: 1, metallicFactor: 0 },
      emissiveFactor: [0.06, 0.42, 1], extensions: strength(2.4),
      extras: { melange: 3, emissionImage: true, unlit: true },
    }
    const layer = await loadLayerModel(glbOf([holo]), null)
    const m = meshUnder(layer.root, 'n0').material as THREE.MeshBasicMaterial
    expect(m).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(m.blending).toBe(THREE.NormalBlending)
    expect(m.transparent).toBe(true)
    expect(m.opacity).toBeCloseTo(0.8)
    expect(m.depthWrite).toBe(false)
    expect(m.fog).toBe(false)
    expect(m.side).toBe(THREE.DoubleSide)
    expect(m.color.b).toBeCloseTo(2.4)
    layer.dispose()
  })

  it('keeps lit glass and a multiplying emitter on the glass family', async () => {
    const multiplying = { ...litGlass, name: 'multiply', extras: { melange: 4 } }
    const layer = await loadLayerModel(glbOf([litGlass, multiplying]), null)
    for (const node of ['n0', 'n1']) {
      const m = meshUnder(layer.root, node).material as THREE.MeshStandardMaterial
      expect(m).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect(m.transparent).toBe(true)
      expect(m.emissiveIntensity).toBeCloseTo(4)
    }
    layer.dispose()
  })

  it('keeps a screen family opaque at its blend weight, whatever its mix byte or glass flag', async () => {
    // A battery screen: the game's screen family (170fd0e8, the opaque G-buffer shader) on
    // materials whose mix byte and glass flag say see-through. They draw as opaque lit copies,
    // not as see-through glows.
    const blend = { name: 'blend', alphaMode: 'BLEND', emissiveFactor: [0.2195, 0.6514, 1], extensions: strength(100), extras: { melange: 1, emissionImage: true, screenFamily: { montant: 0.9 } } }
    const pane = { ...blend, name: 'pane', extras: { ...blend.extras, vitre: true } }
    const layer = await loadLayerModel(glbOf([blend, pane]), null)
    for (const node of ['n0', 'n1']) {
      const m = meshUnder(layer.root, node).material as THREE.MeshStandardMaterial
      expect(m).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect(m.transparent).toBe(false)
      expect(m.opacity).toBe(1)
      expect(m.depthWrite).toBe(true)
      expect((m.userData as Record<string, unknown>).screenFamily).toMatchObject({ amount: 0.9 })
    }
    layer.dispose()
  })

  it('draws a screen family picture at the game\'s color x force, still or animated, off the stand-in', async () => {
    // Recharge's workbench screens (mat_ce6349de, 170fd0e8): tint (0.2195, 0.6514, 1) x 100, which
    // 01f8ba5a multiplies the picture by unscaled. On the stand-in they drew at 1.4 (71x under).
    const workbench = { name: 'workbench', emissiveFactor: [0.2195, 0.6514, 1], extensions: strength(100), extras: { emissionImage: true, screenFamily: { montant: 1 } } }
    const pulse = { cible: 'force', periode: 1, fonction: { type: 3, min: 1, max: 0.5, periodiques: [{ onde: 10, frequence: 0.2, phase: 0, min: 0, max: 1 }] } }
    const animated = { ...workbench, name: 'animated', extras: { ...workbench.extras, id: 7, emissionAnim: [pulse] } }
    const layer = await loadLayerModel(glbOf([workbench, animated, screen]), null)
    const w = meshUnder(layer.root, 'n0').material as THREE.MeshStandardMaterial
    expect(w.emissive.r).toBeCloseTo(0.2195)
    expect(w.emissive.b).toBeCloseTo(1)
    expect(w.emissiveIntensity).toBeCloseTo(100)
    expect(w.userData[GAME_LEVEL_KEY]).toBe(true)
    expect(meterGlowOf(w)).toBe(1)
    const a = meshUnder(layer.root, 'n1').material as THREE.MeshStandardMaterial
    layer.glowAnimation.update(3)
    const factor = glowStateAt([pulse as GlowAnimSpec], [1, 1, 0, 0], 3, 7).force
    expect(a.emissiveIntensity).toBeCloseTo(100 * factor)
    expect(a.emissive.r).toBeCloseTo(0.2195)
    expect(meterGlowOf(a)).toBe(1)
    // A picture without the family draws at its color x force too.
    const s = meshUnder(layer.root, 'n2').material as THREE.MeshStandardMaterial
    expect(s.emissiveIntensity).toBeCloseTo(60)
    layer.dispose()
  })

  it('draws an opaque screen and a neon mask at the game\'s color x force', async () => {
    const layer = await loadLayerModel(glbOf([screen, neon]), null)
    const s = meshUnder(layer.root, 'n0').material as THREE.MeshStandardMaterial
    expect(s.emissive.r).toBeCloseTo(0.15)
    expect(s.emissiveIntensity).toBeCloseTo(60)
    const n = meshUnder(layer.root, 'n1').material as THREE.MeshStandardMaterial
    expect(n.emissive.r).toBeCloseTo(0.745)
    expect(n.emissive.g).toBeCloseTo(0.018)
    expect(n.emissiveIntensity).toBeCloseTo(120)
    layer.dispose()
  })

  it('animates the lights the build says the game animates, on match time, and draws the others still', async () => {
    // Streets' magenta neon 54a851a9: its amount wanders 0.2 Hz (a factor between 1.76 and 0.59).
    const pulse = { cible: 'force', periode: 1, fonction: { type: 3, min: 1.759288, max: 0.5858429, periodiques: [{ onde: 10, frequence: 0.2, phase: 0, min: 0, max: 1 }] } }
    const animated = { ...neon, name: 'pulse', extras: { id: 0x54a851a9, emissionAnim: [pulse] } }
    const layer = await loadLayerModel(glbOf([animated, neon, { ...sign, extras: { ...sign.extras, emissionAnim: [pulse] } }]), null)
    expect(layer.glowAnimation.size).toBe(2)
    const n = meshUnder(layer.root, 'n0').material as THREE.MeshStandardMaterial
    const still = meshUnder(layer.root, 'n1').material as THREE.MeshStandardMaterial
    expect(n).not.toBe(still)
    layer.glowAnimation.update(7.5)
    const factor = glowStateAt([pulse as GlowAnimSpec], [1, 1, 0, 0], 7.5, 0x54a851a9).force
    expect(n.emissiveIntensity).toBeCloseTo(120 * factor)
    expect(still.emissiveIntensity).toBeCloseTo(120)
    // Off: the still light of today, exactly.
    layer.glowAnimation.setEnabled(false)
    expect(n.emissiveIntensity).toBe(still.emissiveIntensity)
    layer.dispose()
  })

  it('has nothing to animate in a GLB without the animation extras', async () => {
    const layer = await loadLayerModel(glbOf([sign, freeSign, screen, neon]), null)
    expect(layer.glowAnimation.size).toBe(0)
    layer.dispose()
  })
})

describe('the sheet decal print', () => {
  it('draws the baked print and its normal map blended, flat-shaded, depth-offset, one per game material', () => {
    const source = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), normalMap: new THREE.Texture() })
    const cache = new Map<string, THREE.MeshStandardMaterial>()
    const m = decalPrintMaterial(source, true, cache)
    expect(m.map).toBe(source.map)
    expect(m.normalMap).toBe(source.normalMap)
    expect(m.transparent).toBe(true)
    expect(m.depthWrite).toBe(false)
    expect(m.flatShading).toBe(true)
    expect(m.polygonOffset).toBe(true)
    expect(m.polygonOffsetFactor).toBe(-1)
    // The decal batch's mark (`decalBatch3d`): what it merges is known by it, never guessed.
    expect(isDecalPrint(m)).toBe(true)
    expect(isDecalPrint(decalStencilMaterial(new THREE.Texture(), new Map()))).toBe(false)
    expect(decalPrintMaterial(source, true, cache)).toBe(m)
    expect(decalPrintMaterial(new THREE.MeshStandardMaterial({ map: source.map }), true, cache)).not.toBe(m)
    // A print on a surface that carries normals is shaded from them; the faceted one stays for the others.
    const smooth = decalPrintMaterial(source, false, cache)
    expect(smooth).not.toBe(m)
    expect(smooth.flatShading).toBe(false)
    expect(smooth.map).toBe(source.map)
    expect(decalPrintMaterial(source, false, cache)).toBe(smooth)
  })

  it('takes a masked decal\'s coverage mask as its alpha map, on the raw uv set, linear, never merged', () => {
    const source = new THREE.MeshStandardMaterial({ map: new THREE.Texture() })
    const print = decalPrintMaterial(source, true, new Map())
    const mask = new THREE.Texture()
    mask.colorSpace = THREE.SRGBColorSpace
    mask.repeat.set(3, 3)
    applyDecalMask(print, mask, 2)
    const alpha = print.alphaMap!
    expect(alpha).not.toBe(mask)
    expect(alpha.source).toBe(mask.source)
    expect(alpha.channel).toBe(2)
    expect(alpha.colorSpace).toBe(THREE.NoColorSpace)
    expect(alpha.repeat.x).toBe(1)
    expect(alpha.offset.x).toBe(0)
  })
})

// GLTFLoader hands an embedded image to its loader as a blob URL, which jsdom does not make.
const realCreate = URL.createObjectURL
const realRevoke = URL.revokeObjectURL
beforeEach(() => {
  URL.createObjectURL = () => 'blob:it3d-test'
  URL.revokeObjectURL = () => {}
})
afterEach(() => {
  URL.createObjectURL = realCreate
  URL.revokeObjectURL = realRevoke
})

/** A transcoded KTX2 texture as KTX2Loader hands it (one 4x4 BC7 level). */
function compressedTexture(): THREE.CompressedTexture {
  const t = new THREE.CompressedTexture([{ data: new Uint8Array(16).fill(7), width: 4, height: 4 }], 4, 4, THREE.RGBA_BPTC_Format)
  t.minFilter = THREE.LinearFilter
  t.generateMipmaps = false
  return t
}

/** A KTX2Loader stand-in: every image it is asked for is a transcoded `compressedTexture()`. */
function fakeKtx2(): KTX2Loader {
  return {
    load(_url: string, onLoad: (t: THREE.CompressedTexture) => void) {
      onLoad(compressedTexture())
    },
    parse(_bytes: ArrayBuffer, onLoad: (t: THREE.CompressedTexture) => void) {
      onLoad(compressedTexture())
    },
  } as unknown as KTX2Loader
}

/**
 * decalCouchesGlb: one square under `graffiti` whose material is a layered decal (himap
 * decal.go decalCouches) exactly as glb.go's EcritGLB writes one: `extras.decal: true`,
 * `extras.couches` with a single colored layer, base color factor = the layer's tint x opacity,
 * base color texture its color map (KHR_texture_basisu, so a real decode is not needed in jsdom).
 */
function decalCouchesGlb(): ArrayBuffer {
  const couches: LayeredInfo = {
    couches: [{ sorte: 'couleur', texture: 0, teinte: [1, 0.2, 0.4], opacite: 0.75 }],
    masque: -1, jeuMasque: 0, jeuCouches: 0,
  }
  return oneSquareGlb('graffiti', {
    name: 'mat_71736410',
    pbrMetallicRoughness: { baseColorFactor: [1, 0.2, 0.4, 0.75], baseColorTexture: { index: 0 } },
    extras: { decal: true, shader: 0xd898a5bd, melange: 0, couches },
  })
}

/**
 * oneSquareGlb: one textured square under the node `name`, drawn with `material` (its base color
 * texture is texture 0, a KHR_texture_basisu image, so a real decode is not needed in jsdom).
 */
function oneSquareGlb(name: string, material: object): ArrayBuffer {
  const bin = new ArrayBuffer(48 + 32 + 12 + 4)
  new Float32Array(bin, 0, 12).set(SQUARE)
  new Float32Array(bin, 48, 8).set([0, 0, 1, 0, 1, 1, 0, 1])
  new Uint16Array(bin, 80, 6).set(INDICES)
  new Uint8Array(bin, 92, 4).set([0xab, 0x4b, 0x54, 0x58])
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_basisu'],
    extensionsRequired: ['KHR_texture_basisu'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, children: [1] }, { mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 } ] }],
    materials: [material],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
    images: [{ bufferView: 3, mimeType: 'image/ktx2' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 32, target: 34962 },
      { buffer: 0, byteOffset: 80, byteLength: 12, target: 34963 },
      { buffer: 0, byteOffset: 92, byteLength: 4 },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  const binAt = 20 + jsonLength
  view.setUint32(binAt, bin.byteLength, true)
  view.setUint32(binAt + 4, 0x004e4942, true)
  out.set(new Uint8Array(bin), binAt + 8)
  return out.buffer
}

/**
 * signGlb: one square under `buena` whose material is a holographic sign of shader 6eb5a1b6 as
 * glb.go writes one with its border mask (`extras.emissionBordure`, the mask a KTX2 texture so no
 * decode is needed): BUENA's tint (0.25, 0.22, 0) at force 1000. `uv1`: the square carries the
 * mask's coordinate set (TEXCOORD_1).
 */
function signGlb(uv1: boolean): ArrayBuffer {
  const bin = new ArrayBuffer(48 + 32 + 12 + 4)
  new Float32Array(bin, 0, 12).set(SQUARE)
  new Float32Array(bin, 48, 8).set([0, 0, 1, 0, 1, 1, 0, 1])
  new Uint16Array(bin, 80, 6).set(INDICES)
  new Uint8Array(bin, 92, 4).set([0xab, 0x4b, 0x54, 0x58])
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_basisu', 'KHR_materials_emissive_strength'],
    extensionsRequired: ['KHR_texture_basisu'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'buena', children: [1] }, { mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, ...(uv1 ? { TEXCOORD_1: 1 } : {}) }, indices: 2, material: 0 }] }],
    materials: [{
      // Not one of mapModel's BLACK_BASE_SIGNS (the BUENA stand-in list): this fixture exercises the live border-mask path.
      name: 'mat_7fa21c91', alphaMode: 'BLEND', emissiveFactor: [0.25, 0.22, 0],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1000 } },
      extras: {
        shader: 0x6eb5a1b6, melange: 1, emissionImage: true,
        emissionBordure: { texture: 0, texCoord: 1, scale: [0.25, 0.5], offset: [0, 0.5], srgb: true, minValue: 0.02, borderIntensity: 0.5 },
      },
    }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
    images: [{ bufferView: 3, mimeType: 'image/ktx2' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 32, target: 34962 },
      { buffer: 0, byteOffset: 80, byteLength: 12, target: 34963 },
      { buffer: 0, byteOffset: 92, byteLength: 4 },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  const binAt = 20 + jsonLength
  view.setUint32(binAt, bin.byteLength, true)
  view.setUint32(binAt + 4, 0x004e4942, true)
  out.set(new Uint8Array(bin), binAt + 8)
  return out.buffer
}

describe('a holographic sign with its border mask (signMask3d)', () => {
  it('carries the mask on its coordinate set and transform, sRGB, and draws at color x force, not capped', async () => {
    const layer = await loadLayerModel(signGlb(true), null, undefined, fakeKtx2())
    const m = meshUnder(layer.root, 'buena').material as THREE.MeshBasicMaterial
    expect(m).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(m.blending).toBe(THREE.AdditiveBlending)
    const mask = m.aoMap as THREE.Texture
    expect(mask).toBeInstanceOf(THREE.CompressedTexture)
    expect(mask.channel).toBe(1)
    expect(mask.repeat.toArray()).toEqual([0.25, 0.5])
    expect(mask.offset.toArray()).toEqual([0, 0.5])
    expect(mask.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(m.aoMapIntensity).toBe(1)
    // The game's tint x force (emissionLevel).
    expect(m.color.r).toBeCloseTo(0.25 * 1000, 3)
    expect(m.color.g).toBeCloseTo(0.22 * 1000, 3)
    expect(m.userData[GAME_LEVEL_KEY]).toBe(true)
    expect(meterGlowOf(m)).toBe(1)
    expect(signFloorOf(m)).toEqual({ minValue: 0.02, borderIntensity: 0.5 })
    layer.dispose()
  })

  it('draws at the game\'s tint x force, unmasked, without the mask\'s coordinate set', async () => {
    const layer = await loadLayerModel(signGlb(false), null, undefined, fakeKtx2())
    const m = meshUnder(layer.root, 'buena').material as THREE.MeshBasicMaterial
    expect(m.aoMap).toBeNull()
    expect(m.color.r).toBeCloseTo(0.25 * 1000, 3)
    expect(m.userData[GAME_LEVEL_KEY]).toBeUndefined()
    expect(meterGlowOf(m)).toBe(1)
    layer.dispose()
  })
})

describe('a layered decal (himap decalCouches)', () => {
  it('routes extras.decal to decalPrintMaterial, never the layered material path', async () => {
    const layer = await loadLayerModel(decalCouchesGlb(), null, undefined, fakeKtx2())
    const mesh = meshUnder(layer.root, 'graffiti')
    const m = mesh.material as THREE.MeshStandardMaterial
    // decalPrintMaterial's own signature: blended, no depth write, flat-shaded, pulled forward —
    // none of which the layered material path (layeredMaterial.ts) ever sets.
    expect(m.transparent).toBe(true)
    expect(m.depthWrite).toBe(false)
    expect(m.flatShading).toBe(true)
    expect(m.polygonOffset).toBe(true)
    expect(m.polygonOffsetFactor).toBe(-1)
    // Its map is kept (the baked color map), its color and opacity are the source material's
    // (the layer's tint and opacity, as glb.go's decalCouches path writes them).
    expect(m.map).toBeInstanceOf(THREE.CompressedTexture)
    expect(m.color.toArray()).toEqual([1, 0.2, 0.4])
    expect(m.opacity).toBeCloseTo(0.75)
    layer.dispose()
  })
})

/**
 * posterGlb: one square under `affiche` whose material is a cut layered poster as glb.go writes
 * Streets' torn posters (mat_df7b57de, shader 4c8f46d6, himap decoupe.go decoupeParNoms): glTF
 * MASK at ac_threshold 0.3, `extras.couches` with one color layer whose map carries the alpha,
 * `extras.decoupe` with the clip values.
 */
function posterGlb(): ArrayBuffer {
  const couches: LayeredInfo = {
    couches: [{ sorte: 'couleur', texture: 0, teinte: [1, 1, 1], opacite: 1, echelle: [2, 3], decalage: [0.25, 0.5] }],
    masque: -1, jeuMasque: 0, jeuCouches: 0,
  }
  return oneSquareGlb('affiche', {
    name: 'mat_df7b57de',
    alphaMode: 'MASK',
    alphaCutoff: 0.3,
    pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } },
    extras: { shader: 0x4c8f46d6, melange: 0, couches, decoupe: { bitmap: 0xefec0123, seuil: 0.3, puissance: 1, ajout: 0 } },
  })
}

/** compiled runs `material`'s shader hooks on three.js's own program for it and returns the sources. */
function compiled(material: THREE.Material, lib: { vertexShader: string; fragmentShader: string }) {
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer)
  return shader as unknown as { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }
}

describe('a cut layered poster (himap decoupeParNoms)', () => {
  it('merges with its clip: opaque, depth-writing, alpha-tested by its row, and its shadow cuts the same holes', async () => {
    const layer = await loadLayerModel(posterGlb(), null, undefined, fakeKtx2())
    const mesh = meshUnder(layer.root, 'affiche')
    const m = mesh.material as THREE.MeshStandardMaterial
    // The main draw: the merged layered material (the path that kept the poster's color before
    // the cut, 2026-11-30 live check), opaque and depth-writing, alpha-tested at MERGED_CUT_TEST
    // on the alpha its row shifts by ac_threshold (three.js's alphatest_fragment discards below).
    expect(isMergedMaterial(m)).toBe(true)
    expect([m.transparent, m.depthWrite, m.blending, m.alphaTest]).toEqual([false, true, THREE.NormalBlending, MERGED_CUT_TEST])
    const main = compiled(m, THREE.ShaderLib.physical)
    expect(main.fragmentShader).toContain('diffuseColor.rgb = surf.color;\n#define MATERIAL_AO surf.ctl.x\n#ifdef USE_ALPHATEST\ndiffuseColor.a = mergedCutAlpha();\n#endif')
    expect(main.fragmentShader.indexOf('diffuseColor.a = mergedCutAlpha();')).toBeLessThan(main.fragmentShader.indexOf('#include <alphatest_fragment>'))
    const params = (main.uniforms.uParams.value as THREE.DataTexture).image.data as unknown as Float32Array
    expect(params[CLIP_TEXEL * 4]).toBeCloseTo(0.3)
    expect(params[CLIP_TEXEL * 4 + 1]).toBe(0)
    // The shadow draw: the same row clip on its depth program, an opaque depth write.
    const depth = mesh.customDepthMaterial as THREE.MeshDepthMaterial
    expect(depth).toBeInstanceOf(THREE.MeshDepthMaterial)
    expect([depth.alphaTest, depth.transparent, depth.depthWrite]).toEqual([MERGED_CUT_TEST, false, true])
    const shadow = compiled(depth, THREE.ShaderLib.depth)
    const cut = shadow.fragmentShader.indexOf('diffuseColor.a = mergedCutAlpha();')
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(shadow.fragmentShader.indexOf('#include <alphatest_fragment>'))
    expect(shadow.uniforms.uParams.value).toBe(main.uniforms.uParams.value)
    // three.js's alpha test discards below the threshold in both programs.
    expect(THREE.ShaderChunk.alphatest_fragment).toContain('if ( diffuseColor.a < alphaTest ) discard;')
    layer.dispose()
  })

  it('without a merge, the layered material alpha-tests its first layer and its own shadow depth does too', async () => {
    const texture = new THREE.Texture()
    const parser = { getDependency: async () => texture } as unknown as GLTFParser
    const info: LayeredInfo = { couches: [{ sorte: 'couleur', texture: 0, echelle: [2, 3], decalage: [0.25, 0.5] }], masque: -1, jeuMasque: 0, jeuCouches: 0 }
    const m = await layeredMaterial(new THREE.MeshStandardMaterial(), info, parser)
    expect(layeredCutDepth(m)).toBeNull()
    m.alphaTest = 0.3
    const main = compiled(m, THREE.ShaderLib.physical)
    expect(main.fragmentShader).toContain('#ifdef USE_ALPHATEST\ndiffuseColor.a = uMaskCut > 0.5 ? texture2D(uMask, vMacro).a : texture2D(uTex0, at(L_XFORM(0))).a;')
    const depth = layeredCutDepth(m) as THREE.MeshDepthMaterial
    expect([depth.alphaTest, depth.transparent, depth.depthWrite]).toEqual([0.3, false, true])
    expect(depth.customProgramCacheKey()).toBe(CUT_DEPTH_CACHE_KEY)
    const shadow = compiled(depth, THREE.ShaderLib.depth)
    const cut = shadow.fragmentShader.indexOf('diffuseColor.a = texture2D(uCutTex, (uCutOnMask > 0.5 ? vMacro : vCouche) * uCutXform.xy + uCutXform.zw).a;')
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(shadow.fragmentShader.indexOf('#include <alphatest_fragment>'))
    expect(shadow.uniforms.uCutTex.value).toBe(texture)
    expect((shadow.uniforms.uCutXform.value as THREE.Vector4).toArray()).toEqual([2, 3, 0.25, 0.5])
    expect(layeredCutDepth(m)).toBe(depth)
  })

  it('gives the same layers without the cut no alpha test and no depth material of its own', async () => {
    const couches: LayeredInfo = { couches: [{ sorte: 'couleur', texture: 0, teinte: [1, 1, 1], opacite: 1 }], masque: -1, jeuMasque: 0, jeuCouches: 0 }
    const layer = await loadLayerModel(oneSquareGlb('affiche', {
      name: 'mat_00000001',
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } },
      extras: { shader: 0x4c8f46d6, melange: 0, couches },
    }), null, undefined, fakeKtx2())
    const mesh = meshUnder(layer.root, 'affiche')
    expect((mesh.material as THREE.Material).alphaTest).toBe(0)
    expect(layeredCutDepth(mesh.material as THREE.Material)).toBeNull()
    expect(mesh.customDepthMaterial).toBeUndefined()
    layer.dispose()
  })
})

describe('the stencil decal', () => {
  it('a tinted standard material whose alphaMap is the texture, with no map, translucent, depth-offset', () => {
    const texture = new THREE.Texture()
    const m = decalStencilMaterial(texture, new Map())
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(m.alphaMap).toBe(texture)
    expect(m.map).toBeNull()
    expect(m.transparent).toBe(true)
    expect(m.depthWrite).toBe(false)
    expect(m.color.getHex()).toBe(DECAL_TINT)
    expect(m.polygonOffset).toBe(true)
    expect(m.polygonOffsetFactor).toBe(-1)
    expect(m.polygonOffsetUnits).toBe(-1)
    expect(m.roughness).toBe(0.8)
    expect(m.metalness).toBe(0)
    expect(m.side).toBe(THREE.DoubleSide)
  })

  it('two surfaces sharing the texture share one material', () => {
    const texture = new THREE.Texture()
    const cache = new Map<string, THREE.MeshStandardMaterial>()
    expect(decalStencilMaterial(texture, cache)).toBe(decalStencilMaterial(texture, cache))
  })

  it('applies the linear color and shares by texture, color and opacity', () => {
    const texture = new THREE.Texture()
    const cache = new Map<string, THREE.MeshStandardMaterial>()
    const pochoir = { couleur: [0.2, 0.4, 0.8] as [number, number, number], opacite: 0.6 }
    const m = decalStencilMaterial(texture, cache, pochoir)
    expect(m.color.toArray()).toEqual(pochoir.couleur)
    expect(m.opacity).toBe(0.6)
    expect(decalStencilMaterial(texture, cache, pochoir)).toBe(m)
    expect(decalStencilMaterial(texture, cache, { ...pochoir, opacite: 1 })).not.toBe(m)
    expect(decalStencilMaterial(texture, cache, { ...pochoir, couleur: [1, 1, 1] })).not.toBe(m)
    expect(decalStencilMaterial(texture, cache)).not.toBe(m)
  })
  it('a decal with no texture and a foreign shader both keep the family material', async () => {
    const layer = await loadLayerModel(tinyGlb(), null)
    const plain = meshUnder(layer.root, 'structure_plain')
    const decal = meshUnder(layer.root, 'decal_pochoir')
    const autre = meshUnder(layer.root, 'structure_autre')
    // Neither the decal with no base texture nor the foreign shader switch to the decal material:
    // they share the structure's family material, with no mask map.
    expect(decal.material).toBe(plain.material)
    expect(autre.material).toBe(plain.material)
    const m = plain.material as THREE.MeshStandardMaterial
    expect(m.alphaMap).toBeNull()
    expect(m.map).toBeNull()
    layer.dispose()
  })
})

describe('dark pane stand-in', () => {
  it('draws the Recharge skylight pane dark and opaque but lets the sun through it', async () => {
    const pane = { name: 'mat_fffffffe', pbrMetallicRoughness: { baseColorFactor: [0.05, 0.05, 0.05, 1] }, extras: { melange: 0, teinte: [0.05, 0.05, 0.05], vitreSombre: 0x4faa9c4f } }
    const wall = { name: 'wall', extras: { melange: 0, teinte: [0.5, 0.5, 0.5] } }
    const layer = await loadLayerModel(glbOf([pane, wall]), null)
    const p = meshUnder(layer.root, 'n0')
    expect((p.material as THREE.MeshStandardMaterial).transparent).toBe(false)
    expect(p.castShadow).toBe(false)
    expect(p.receiveShadow).toBe(true)
    expect(meshUnder(layer.root, 'n1').castShadow).toBe(true)
    layer.dispose()
  })
})

describe('a coated hard surface (himap glb_surface.go)', () => {
  /** A coated material as glb_surface.go writes it: baked base color, metallic-roughness and normal at factors of 1. */
  const coatedMaterial = (extras: object = {}) => ({
    name: 'mat_3c154551',
    pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 }, metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: { index: 0 } },
    normalTexture: { index: 0 },
    extras: { connu: true, melange: 0, shader: 0xa12c98fe, surfaceDure: true, ...extras },
  })

  it('draws its baked coating, not the family tint', async () => {
    const layer = await loadLayerModel(oneSquareGlb('dummy', coatedMaterial()), null, undefined, fakeKtx2())
    const m = meshUnder(layer.root, 'dummy').material as THREE.MeshStandardMaterial
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(m.map).toBeInstanceOf(THREE.CompressedTexture)
    expect(m.color.toArray()).toEqual([1, 1, 1])
    expect(m.roughness).toBe(1)
    expect(m.metalness).toBe(1)
    expect(m.roughnessMap).toBeInstanceOf(THREE.CompressedTexture)
    expect(m.metalnessMap).toBe(m.roughnessMap)
    expect(m.normalMap).toBeInstanceOf(THREE.CompressedTexture)
    expect(m.side).toBe(THREE.FrontSide)
    layer.dispose()
  })

  it('a Forge-painted one keeps its decoded paint', async () => {
    const layer = await loadLayerModel(oneSquareGlb('dummy', coatedMaterial({ teinte: [0.2, 0.3, 0.4] })), null, undefined, fakeKtx2())
    const m = meshUnder(layer.root, 'dummy').material as THREE.MeshStandardMaterial
    expect(m.map).toBeNull()
    expect(m.color.toArray()).toEqual([0.2, 0.3, 0.4])
    layer.dispose()
  })
})

describe('shading from the game vertex normals (BuildFormat 82)', () => {
  it('draws a surface that carries normals smooth and one without them faceted, from the same game material', async () => {
    const plain = { name: 'plain', extras: { melange: 0 } }
    const tinted = { name: 'tinted', extras: { melange: 0, teinte: [0.5, 0.5, 0.5] } }
    const layer = await loadLayerModel(glbOf([plain, plain, tinted, tinted], false, [true, false, true, false]), null)
    const shading = (rank: number) => {
      const mesh = meshUnder(layer.root, `n${rank}`)
      return { flat: (mesh.material as THREE.MeshStandardMaterial).flatShading, normals: mesh.geometry.hasAttribute('normal') }
    }
    expect(shading(0)).toEqual({ flat: false, normals: true })
    expect(shading(1)).toEqual({ flat: true, normals: false })
    expect(shading(2)).toEqual({ flat: false, normals: true })
    expect(shading(3)).toEqual({ flat: true, normals: false })
    // The normals reach the GPU as 8-bit normalized integers (packNormals).
    const n = meshUnder(layer.root, 'n0').geometry.getAttribute('normal') as THREE.BufferAttribute
    expect(n.array).toBeInstanceOf(Int8Array)
    expect(n.normalized).toBe(true)
    layer.dispose()
  })

  it('packs float normals to 8 bits once per shared buffer', () => {
    const shared = new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0.6, 0, -0.8, -1, 0, 0]), 3)
    const a = new THREE.BufferGeometry()
    const b = new THREE.BufferGeometry()
    a.setAttribute('normal', shared)
    b.setAttribute('normal', shared)
    const root = new THREE.Group()
    root.add(new THREE.Mesh(a), new THREE.Mesh(b))
    packNormals(root)
    const na = a.getAttribute('normal') as THREE.BufferAttribute
    expect(b.getAttribute('normal')).toBe(na)
    expect(Array.from(na.array)).toEqual([0, 0, 127, 76, 0, -102, -127, 0, 0])
    expect(na.getZ(0)).toBe(1)
    expect(na.getX(1)).toBeCloseTo(0.6, 2)
  })
})

describe('applyCoverage', () => {
  // Recharge's long hall pane films cover 0.01 (exporter Materiau.Couverture): blended, the glass
  // and the mountains behind them show; a material without coverage stays as it was.
  it('blends a layered film at its coverage and leaves a full surface alone', () => {
    const film = new THREE.MeshStandardMaterial()
    applyCoverage(film, 0.01)
    expect([film.transparent, film.opacity, film.depthWrite]).toEqual([true, 0.01, false])
    const wall = new THREE.MeshStandardMaterial()
    applyCoverage(wall, undefined)
    applyCoverage(wall, 1)
    expect([wall.transparent, wall.opacity, wall.depthWrite]).toEqual([false, 1, true])
  })
})

describe('see-through surfaces with their layers (sweep-blend mismatches A and C)', () => {
  // Recharge's Whirlpool film 1c0890f9: blend mode 3, one gradient layer, not glass, its decoded
  // alpha covering 0.46. The game shows the pool's swirl through it; drawn opaque with its layers
  // it was a black disc, and drawn as the shared placeholder it lost its color.
  const gradient: LayeredInfo = {
    couches: [{ sorte: 'degrade', bas: [0, 0, 0], milieu: [0.0437, 0.0595, 0.0545], haut: [0.063, 0.0595, 0.0578], opacite: 1 }],
    masque: -1,
    jeuMasque: 0,
    jeuCouches: 0,
  }
  const film = { name: 'mat_1c0890f9', alphaMode: 'BLEND', extras: { melange: 3, shader: 0x2abae03b, couches: gradient, couverture: 0.46 } }
  const additive = { name: 'mat_784d112c', alphaMode: 'BLEND', extras: { melange: 1, couches: gradient } }
  const glass = { name: 'mat_669f626c', alphaMode: 'BLEND', extras: { melange: 3, vitre: true, couches: gradient } }
  const asphalt = { name: 'mat_2bc7850d', extras: { melange: 0, shader: 0x2abae03b, couches: gradient } }
  const multiply = { name: 'mat_59c4d239', alphaMode: 'BLEND', extras: { melange: 4, couches: gradient } }

  it('draws a film blended with its layers at its decoded coverage', async () => {
    const layer = await loadLayerModel(glbOf([film, additive, glass, asphalt, multiply], true), null)
    const seeThrough = meshUnder(layer.root, 'n2').material as THREE.MeshStandardMaterial
    const m = meshUnder(layer.root, 'n0').material as THREE.MeshStandardMaterial
    // Its own layered material (the layer shader is injected), not the shared glass.
    expect(m).not.toBe(seeThrough)
    expect(m.onBeforeCompile).not.toBe(seeThrough.onBeforeCompile)
    expect(m.color.getHex()).toBe(0xffffff)
    expect([m.transparent, m.opacity, m.depthWrite, m.side, m.blending]).toEqual([true, 0.46, false, THREE.DoubleSide, THREE.NormalBlending])
    // Another see-through layered surface (additive, no light): its layers, added, at the
    // family's opacity, its alpha undecoded.
    const added = meshUnder(layer.root, 'n1').material as THREE.MeshStandardMaterial
    expect(added).not.toBe(seeThrough)
    expect([added.transparent, added.opacity, added.depthWrite, added.blending]).toEqual([true, seeThrough.opacity, false, THREE.AdditiveBlending])
    // Glass stays the shared glass; a multiply rank keeps it too; the asphalt (blend written 0)
    // stays solid.
    expect(seeThrough.color.getHex()).toBe(0x9fd4ff)
    expect(meshUnder(layer.root, 'n4').material).toBe(seeThrough)
    const solid = meshUnder(layer.root, 'n3').material as THREE.MeshStandardMaterial
    expect([solid.transparent, solid.depthWrite]).toEqual([false, true])
    layer.dispose()
  })

  it('takes the layers only off a see-through surface that is not glass, a decal, water or a multiply', () => {
    expect(seeThroughLayers('seeThrough', film.extras)).toBe(true)
    expect(seeThroughLayers('seeThrough', additive.extras)).toBe(true)
    expect(seeThroughLayers('seeThrough', glass.extras)).toBe(false)
    expect(seeThroughLayers('seeThrough', multiply.extras)).toBe(false)
    expect(seeThroughLayers('seeThrough', { melange: 3 })).toBe(false)
    expect(seeThroughLayers('seeThrough', { ...film.extras, decal: true })).toBe(false)
    expect(seeThroughLayers('seeThrough', { ...film.extras, eau: {} })).toBe(false)
    expect(seeThroughLayers('structure', asphalt.extras)).toBe(false)
  })
})

describe('seeThroughBlending (sweep-blend mismatch B)', () => {
  it('blends by the game blend mode: added, the brighter, or normally over what is behind', () => {
    const blend = (melange: number | undefined, otherwise: THREE.Blending) => {
      const m = new THREE.MeshBasicMaterial()
      seeThroughBlending(m, melange, otherwise)
      return m.blending === THREE.CustomBlending ? `max:${m.blendEquation === THREE.MaxEquation}` : m.blending
    }
    expect(blend(1, THREE.NormalBlending)).toBe(THREE.AdditiveBlending)
    expect(blend(9, THREE.NormalBlending)).toBe(THREE.AdditiveBlending)
    expect(blend(6, THREE.NormalBlending)).toBe('max:true')
    expect(blend(3, THREE.AdditiveBlending)).toBe(THREE.NormalBlending)
    expect(blend(5, THREE.AdditiveBlending)).toBe(THREE.NormalBlending)
    expect(blend(8, THREE.AdditiveBlending)).toBe(THREE.AdditiveBlending)
    expect(blend(8, THREE.NormalBlending)).toBe(THREE.NormalBlending)
  })

  it('draws an alpha-blended emitter over what is behind, an additive one added', () => {
    const source = new THREE.MeshStandardMaterial({ emissive: 0xffffff, emissiveIntensity: 2, emissiveMap: new THREE.Texture() })
    expect(seeThroughGlowMaterial(source, { melange: 3 }).blending).toBe(THREE.NormalBlending)
    expect(seeThroughGlowMaterial(source, { melange: 5 }).blending).toBe(THREE.NormalBlending)
    expect(seeThroughGlowMaterial(source, { melange: 9 }).blending).toBe(THREE.AdditiveBlending)
    expect(seeThroughGlowMaterial(source, { melange: 1 }).blending).toBe(THREE.AdditiveBlending)
    expect(seeThroughGlowMaterial(source, { melange: 6 }).blendEquation).toBe(THREE.MaxEquation)
  })
})
describe('layeredGlassDensityNote', () => {
  // The layered glass d6e5b80a: density 0 draws exactly; a nonzero density is named once.
  it('names only a nonzero alpha density', () => {
    expect(layeredGlassDensityNote({ verreCouches: { alphaScale: 1, alphaBias: 0, alphaDensity: 0 } })).toBeNull()
    expect(layeredGlassDensityNote({})).toBeNull()
    expect(layeredGlassDensityNote({ id: 0x2a1757f1, verreCouches: { alphaScale: 1, alphaBias: 0, alphaDensity: 0.5 } })).toContain('3D replay: layered glass 2a1757f1')
  })
})
describe('castsSunShadow', () => {
  // Blended in the game (blend mode 3), Recharge's long hall glass and pane films cast no sun
  // shadow: the films (drawn with their layers, known by `couverture`) let the sun onto the floor.
  it('keeps walls casting and lets glass and films through', () => {
    expect(castsSunShadow('structure', {})).toBe(true)
    expect(castsSunShadow('structure', { couverture: 0.01 })).toBe(false)
    expect(castsSunShadow('seeThrough', { vitre: true })).toBe(false)
    expect(castsSunShadow('structure', { decal: true })).toBe(false)
  })
})
