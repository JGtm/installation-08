// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * signMask3d.ts — THE HOLOGRAPHIC SIGN SHADER'S BORDER MASK (game shader 6eb5a1b6: Streets' BUENA
 * LED wall, six coplanar additive layers of it).
 *
 * The decoder's DXIL read of its forward program (shbc 06434015; infinite-library
 * docs/research/buena-wall.md section 2) gives the light it adds:
 *
 *   raw = color_tint x border_edge_map.r x scan x intensity
 *         x max(taps, min_value, border_edge_intensity x border_edge_map.g) x min(1, opacity)
 *
 * The build (himap emissif.go `bordureEnseigne`) folds intensity and min(1, opacity) into the
 * material's force and publishes the mask as `extras.emissionBordure`: the bitmap (its channels
 * exact), its coordinate set (UV1) and transform, its color space, min_value and
 * border_edge_intensity. Here the mask becomes the glow's `aoMap`, which three's basic shader
 * multiplies its color by in red, on its own coordinates and transform; the floor goes in after
 * the picture's sample (`SIGN_FLOOR_FRAGMENT`). A glow carrying it draws at the game's color x
 * force (`applySignMask`), off the stand-in. Not read: the scanline term (1 on BUENA: the default
 * scanline texture's green times remap white plus remap black) and the parallax echo taps (the view
 * takes the picture's one tap).
 *
 * The bitmap's curve byte 5 means the game samples it through an sRGB view (himap effet_arme.go
 * `bitmapOffCourbe`, `Texture.SRGB`): the mask texture is decoded per texel (three's SRGBColorSpace),
 * never as a converted mean. INFERRED: that this bitmap is bound through such a view in this
 * program (not verified on its bound DXGI view).
 */
import * as THREE from 'three'

import { setMeterGlow } from './emitterMeter3d'
import { emissionLevel } from './lighting'

/** A sign's border mask as the build writes it (`extras.emissionBordure`). */
export interface SignMask {
  /** The glTF texture index. */
  texture: number
  /** The coordinate set (glTF TEXCOORD_n). */
  texCoord: number
  scale: [number, number]
  offset: [number, number]
  srgb: boolean
  /** min_value: the floor of the picture's taps. */
  minValue: number
  /** border_edge_intensity: the floor's border term, times the mask's green. */
  borderIntensity: number
}

/** The user-data key of a glow drawn at the game's level (no stand-in): the animator reads it. */
export const GAME_LEVEL_KEY = 'glowGameLevel'

/** The user-data key of a masked glow's floor terms (a batched draw reads them off its first member). */
export const SIGN_FLOOR_KEY = 'signFloor'

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(finite)

/** readSignMask reads `extras.emissionBordure`; null when absent or malformed. */
export function readSignMask(extras: { emissionBordure?: unknown } | undefined): SignMask | null {
  const b = extras?.emissionBordure as Record<string, unknown> | undefined
  if (!b || typeof b !== 'object') return null
  const { texture, texCoord, scale, offset, srgb, minValue, borderIntensity } = b
  if (!finite(texture) || !Number.isSafeInteger(texture) || texture < 0) return null
  if (!finite(texCoord) || !Number.isSafeInteger(texCoord) || texCoord < 0 || texCoord > 3) return null
  if (!pair(scale) || !pair(offset)) return null
  return {
    texture, texCoord, scale: [scale[0], scale[1]], offset: [offset[0], offset[1]], srgb: srgb === true,
    minValue: finite(minValue) ? minValue : 0, borderIntensity: finite(borderIntensity) ? borderIntensity : 0,
  }
}

/** The floor terms a masked glow carries in its user data. */
export interface SignFloor {
  minValue: number
  borderIntensity: number
}

/** signFloorOf: a masked glow's floor terms, null for any other material. */
export function signFloorOf(m: THREE.Material): SignFloor | null {
  const f = (m.userData as Record<string, unknown> | undefined)?.[SIGN_FLOOR_KEY] as Partial<SignFloor> | undefined
  return f && finite(f.minValue) && finite(f.borderIntensity) ? { minValue: f.minValue, borderIntensity: f.borderIntensity } : null
}

/**
 * maskTexture: the mask as the glow samples it, a copy of the decoded texture (which the decoder may
 * share between materials) on the mask's coordinate set and transform, in its color space.
 */
export function maskTexture(decoded: THREE.Texture, mask: SignMask): THREE.Texture {
  const t = decoded.clone()
  t.channel = mask.texCoord
  t.repeat.set(mask.scale[0], mask.scale[1])
  t.offset.set(mask.offset[0], mask.offset[1])
  t.colorSpace = mask.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  t.needsUpdate = true
  return t
}

/**
 * The floor of the picture's taps (after three's map_fragment): max(taps, min_value,
 * border_edge_intensity x mask.g), applied through the color: diffuse is non-negative, so
 * max(diffuse x tap, diffuse x floor) is diffuse x max(tap, floor). `SIGN_DIFFUSE` is the glow's
 * color: the `diffuse` uniform, or a batched draw's row (glowBatch3d defines it first).
 */
export const SIGN_FLOOR_HEAD = /* glsl */ `
uniform float uSignMinValue;
uniform float uSignBorderIntensity;`
export const SIGN_FLOOR_FRAGMENT = /* glsl */ `
#ifdef USE_AOMAP
#ifndef SIGN_DIFFUSE
#define SIGN_DIFFUSE diffuse
#endif
	diffuseColor.rgb = max( diffuseColor.rgb, SIGN_DIFFUSE * max( uSignMinValue, uSignBorderIntensity * texture2D( aoMap, vAoMapUv ).g ) );
#endif`

/** injectSignFloor adds the floor to a basic shader; false (unchanged) without three's map line. */
export function injectSignFloor(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, floor: SignFloor): boolean {
  if (!shader.fragmentShader.includes('#include <common>') || !shader.fragmentShader.includes('#include <map_fragment>')) return false
  shader.uniforms.uSignMinValue = { value: floor.minValue }
  shader.uniforms.uSignBorderIntensity = { value: floor.borderIntensity }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${SIGN_FLOOR_HEAD}`)
    .replace('#include <map_fragment>', `#include <map_fragment>${SIGN_FLOOR_FRAGMENT}`)
  return true
}

/**
 * applySignMask puts the border mask `texture` (from `maskTexture`) on a see-through glow of game
 * material `source` and draws it at the game's color x force (`emissionLevel`, no stand-in, no
 * picture normalization); its meter factor is then 1 (`emitterMeter3d`).
 */
export function applySignMask(m: THREE.MeshBasicMaterial, source: THREE.MeshStandardMaterial, texture: THREE.Texture, mask: SignMask): void {
  m.aoMap = texture
  m.aoMapIntensity = 1
  m.color.copy(source.emissive).multiplyScalar(emissionLevel(source.emissiveIntensity))
  m.userData[GAME_LEVEL_KEY] = true
  setMeterGlow(m, 1)
  const floor: SignFloor = { minValue: mask.minValue, borderIntensity: mask.borderIntensity }
  m.userData[SIGN_FLOOR_KEY] = floor
  const previous = m.onBeforeCompile
  const previousKey = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    if (!injectSignFloor(shader, floor)) console.warn('3D replay: a sign\'s floor was not injected')
  }
  m.customProgramCacheKey = () => `${previousKey()}|sign-floor-v1`
  m.needsUpdate = true
}

/**
 * signMaskKey: what two masked glows must share to be drawn by one batched draw (the mask's image,
 * coordinate set and transform, its strength, the floor terms); '' for a glow without a mask.
 */
export function signMaskKey(m: THREE.MeshBasicMaterial): string {
  const t = m.aoMap
  if (!t) return ''
  if (t.matrixAutoUpdate) t.updateMatrix()
  const f = signFloorOf(m)
  return [t.source.uuid, t.channel, t.colorSpace, t.matrix.elements.join(','), m.aoMapIntensity, f?.minValue ?? '', f?.borderIntensity ?? ''].join(';')
}
