// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * armorMerged3d.ts — THE PAINT SHADER OF MANY PIECES IN ONE DRAW: the painted material of
 * `armorMaterial3d`, its per-piece inputs read per vertex instead of per material.
 *
 * Each vertex carries its piece's row (`armorRow`) in a paint table (`paintTable3d`): the paint
 * vectors, the has-map flags, the globals, the offset, the normal scale and the layer of each of
 * the piece's maps. The three raw masks and the normal map are read from texture arrays
 * (`textureArrayStore3d`) at the row's layers; the session's gradients array is the same.
 *
 * THE SAME MATH. The fragment head is DERIVED from the painted material's own
 * (`ARMOR_FRAGMENT_HEAD`) by replacing each uniform read with its table read and each 2D sample
 * with its array sample at the same coordinates, so the zones, the stacking, the scratches, the
 * grime and the occlusion are the painted material's code; the injections into three's chunks are
 * its own. The normal map, when the draw's pieces have one, is three's tangent-space chunk
 * (`normal_fragment_maps`, r170) with the array sample and the row's normal scale. A triangle's
 * three vertices carry the same row, so the row is constant across each triangle and across each
 * 2x2 pixel quad three's derivatives are taken on: the implicit-derivative samples pick the same
 * level as the piece's own draw.
 *
 * Its three-side state is the first piece's material's (`cloneMaterial`), which the merge only
 * accepts when every piece's material matches it (`weaponMerge3d.materialSignature`); the
 * roughness and metalness maps are dropped (the paint overwrites both factors right after their
 * reads). The normal map slot holds a stand-in texture carrying the pieces' map transform and
 * channel, so three declares the same normal-map varyings and transform; it is never sampled.
 * One constant program key; the caller grafts the same light patches as on the pieces, in the
 * same order (`materialGrafts3d.replayGrafts`, from the pieces' own key).
 */
import * as THREE from 'three'

import { ARMOR_FRAGMENT_HEAD, ARMOR_UV_ATTRIBUTE, ARMOR_VERTEX_HEAD, PAINT_SLOTS, VEC4_PER_SLOT } from './armorMaterial3d'
import { cloneMaterial } from './cloneMaterial3d'
import { GLOBAL_TEXEL, HAS_TEXEL, LAYER_TEXEL, OFFSET_TEXEL } from './paintTable3d'

/** The per-vertex row attribute. */
export const ROW_ATTRIBUTE = 'armorRow'
/** The merged program's key (before the caller's grafts). */
export const MERGED_PROGRAM_KEY = 'armure-revetement-fusion-v2'
/** The `userData` flag of a merged material. */
export const MERGED_FLAG = 'armorMerged'

const VERTEX_HEAD = /* glsl */ `${ARMOR_VERTEX_HEAD}
attribute float ${ROW_ATTRIBUTE};
varying float vArmorRow;`

/** replaceOnce: `from` replaced by `to` in `s`; throws when `from` is missing (the source changed). */
function replaceOnce(s: string, from: string, to: string): string {
  if (!s.includes(from)) throw new Error(`armorMerged3d: the paint shader no longer holds ${JSON.stringify(from)}`)
  return s.replace(from, to)
}

/**
 * deriveFragmentHead: the merged fragment head from the painted material's `head`. Throws when the
 * head no longer has the shape this derivation expects.
 */
export function deriveFragmentHead(head: string): string {
  let s = head
  const paintCount = PAINT_SLOTS * VEC4_PER_SLOT
  for (const map of ['uArmorAsg', 'uArmorMask0', 'uArmorMask1']) {
    s = replaceOnce(s, `uniform sampler2D ${map};`, `uniform highp sampler2DArray ${map};`)
  }
  s = replaceOnce(s, 'uniform vec4 uArmorHas;\n', '')
  s = replaceOnce(s, `uniform vec4 uPaint[${paintCount}];\n`, '')
  s = replaceOnce(s, 'uniform vec4 uPaintGlobal;\n', '')
  s = replaceOnce(s, 'uniform vec2 uPaintOffset;\n', '')
  s = replaceOnce(s, 'varying vec2 vArmorUv;\n', `varying vec2 vArmorUv;
uniform highp sampler2D uArmorTable;
uniform highp sampler2DArray uArmorNormals;
varying float vArmorRow;
// The piece's row in the paint table (paintTable3d), constant across each triangle.
#define ARMOR_TEXEL(i) texelFetch(uArmorTable, ivec2(i, int(vArmorRow + 0.5)), 0)
`)
  const layerOf = ['x', 'y', 'z']
  ;['uArmorAsg', 'uArmorMask0', 'uArmorMask1'].forEach((map, k) => {
    s = replaceOnce(s, `texture2D(${map}, vArmorUv)`, `texture(${map}, vec3(vArmorUv, ARMOR_TEXEL(${LAYER_TEXEL}).${layerOf[k]}))`)
  })
  s = s.replace(/uPaint\[([^\]]+)\]/g, 'ARMOR_TEXEL($1)')
  s = s.replace(/\buArmorHas\b/g, `ARMOR_TEXEL(${HAS_TEXEL})`)
  s = s.replace(/\buPaintGlobal\b/g, `ARMOR_TEXEL(${GLOBAL_TEXEL})`)
  s = s.replace(/\buPaintOffset\b/g, `ARMOR_TEXEL(${OFFSET_TEXEL}).xy`)
  for (const left of ['uPaint', 'uArmorHas', 'uPaintGlobal', 'uPaintOffset', 'texture2D(']) {
    if (s.includes(left)) throw new Error(`armorMerged3d: ${left} left in the merged head`)
  }
  return s
}

let cachedHead: string | null | undefined

/** The merged fragment head, derived once; null when the derivation failed (reported once). */
export function mergedFragmentHead(): string | null {
  if (cachedHead !== undefined) return cachedHead
  try {
    cachedHead = deriveFragmentHead(ARMOR_FRAGMENT_HEAD)
  } catch (error) {
    console.warn('3D replay: the merged paint shader cannot be derived, pieces keep their own draws', error)
    cachedHead = null
  }
  return cachedHead
}

/** three's tangent-space normal map (r170 `normal_fragment_maps`), sampled from the row's layer and
 *  read as the painted material reads it (`signedNormals3d.tangentNormal`, in the derived head). */
const NORMAL_MAPS = /* glsl */ `
#if defined( USE_NORMALMAP_TANGENTSPACE )
	vec3 mapN = tangentNormal( texture( uArmorNormals, vec3( vNormalMapUv, ARMOR_TEXEL(${LAYER_TEXEL}).w ) ).xyz );
	mapN.xy *= ARMOR_TEXEL(${OFFSET_TEXEL}).zw;
	normal = normalize( tbn * mapN );
#endif
`

/** The painted material's injections into three's chunks (`armorMaterial3d.armorMaterial`), as they are. */
const FRAGMENT_INJECTIONS: readonly (readonly [string, string])[] = [
  ['#include <map_fragment>', '#include <map_fragment>\nArmorZone armor = armorPaint();\ndiffuseColor.rgb = armor.col;'],
  ['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(armor.rough, 0.04, 1.0);'],
  ['#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = clamp(armor.metal, 0.0, 1.0);'],
  ['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += armor.col * armor.emis;'],
]

/** What a merged material reads. */
export interface MergedArmorInput {
  /** Each map slot's array (the store's shared uniform), null when no piece of the draw has one. */
  arrays: { asg: THREE.IUniform | null; mask0: THREE.IUniform | null; mask1: THREE.IUniform | null; normal: THREE.IUniform | null }
  /** The draw's paint table. */
  table: THREE.Texture
  /** The session's shared gradient uniform (`GradientAtlas.uniform`), as the pieces share it. */
  gradients: THREE.IUniform<THREE.Texture>
  /** The pieces' normal map (any one: they share its transform and channel), null without one. */
  normalMap: THREE.Texture | null
  /** Called with the renderer at the compile (the store's `flush`). */
  flush?: (renderer: THREE.WebGLRenderer) => void
}

/** normalStandIn: a texture carrying `map`'s transform and channel, never sampled. */
function normalStandIn(map: THREE.Texture): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
  t.offset.copy(map.offset)
  t.repeat.copy(map.repeat)
  t.center.copy(map.center)
  t.rotation = map.rotation
  t.matrixAutoUpdate = map.matrixAutoUpdate
  t.matrix.copy(map.matrix)
  t.channel = map.channel
  t.colorSpace = map.colorSpace
  return t
}

/**
 * mergedArmorMaterial: the merged draw's material, a copy of `base` (the first piece's painted
 * material) reading `input`; null when the merged shader cannot be derived. It owns its stand-in
 * normal texture (`userData.ownedTextures`), not the arrays nor the table.
 */
export function mergedArmorMaterial(base: THREE.MeshStandardMaterial, input: MergedArmorInput): THREE.MeshStandardMaterial | null {
  const head = mergedFragmentHead()
  if (head === null) return null
  const m = cloneMaterial(base)
  m.color.set(1, 1, 1)
  m.map = null
  m.roughnessMap = null
  m.metalnessMap = null
  const standIn = input.normalMap ? normalStandIn(input.normalMap) : null
  m.normalMap = standIn
  m.userData = { [MERGED_FLAG]: true, ownedTextures: standIn ? [standIn] : [] }
  const uniforms: Record<string, THREE.IUniform> = {
    uArmorAsg: input.arrays.asg ?? { value: null },
    uArmorMask0: input.arrays.mask0 ?? { value: null },
    uArmorMask1: input.arrays.mask1 ?? { value: null },
    uArmorNormals: input.arrays.normal ?? { value: null },
    uArmorGradients: input.gradients,
    uArmorTable: { value: input.table },
  }
  const flush = input.flush
  m.onBeforeCompile = (shader, renderer) => {
    if (flush && renderer instanceof THREE.WebGLRenderer) flush(renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvArmorUv = ${ARMOR_UV_ATTRIBUTE};\nvArmorRow = ${ROW_ATTRIBUTE};`)
    let fragment = shader.fragmentShader.replace('#include <common>', `#include <common>${head}`)
    for (const [from, to] of FRAGMENT_INJECTIONS) fragment = fragment.replace(from, to)
    shader.fragmentShader = fragment.replace('#include <normal_fragment_maps>', NORMAL_MAPS)
  }
  m.customProgramCacheKey = () => MERGED_PROGRAM_KEY
  m.needsUpdate = true
  return m
}

/** disposeMergedMaterial releases a merged material and the stand-in it owns. */
export function disposeMergedMaterial(m: THREE.Material): void {
  for (const t of (m.userData.ownedTextures as THREE.Texture[] | undefined) ?? []) t.dispose()
  m.dispose()
}
