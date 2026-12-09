// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * screenFamily3d.ts — THE GAME'S SCREEN FAMILY (shader 170fd0e8, DXIL 01f8ba5a) ON THE MAP'S LIT
 * SURFACES: its picture over its lit surface, at the game's blend weight, with its scanline term.
 *
 * The decoder's DXIL read of its forward program (infinite-library
 * battery-screen/01f8ba5a_pixel) gives the light it draws:
 *
 *   E    = color_tint x emissive_map.rgb x control_map.b^2 x intensity x scan
 *   out  = lerp( lit x (1 - cb), lit + E, min(1, amount) )
 *   cb   = control_map.b
 *   cb   = control_map.b, sampled on (uv0 x scale + offset)  (01f8ba5a:650-656)
 *   scan = scanline_texture.g x remap_white + remap_black, sampled on
 *          (uv2 + vec2(panning x GameTime)) x scale + offset  (01f8ba5a:721-738)
 *
 * The build (himap `emissif.go`, `glb.go`) folds the tint and the intensity into the material's
 * emissive (three's `totalEmissiveRadiance`) and publishes the family as `extras.screenFamily`:
 * the blend weight `montant`, the scanline term's bitmap (its channels kept exact), coordinate
 * set, transform, panning, remap white/black and color space, and the control map's bitmap,
 * coordinate set and transform (`control`). Here a screen is a plain lit surface (a color map and
 * an emissive map on uv2): its material's outgoing light becomes the game's blend
 * (`injectScreenFamily`), on the lit and picture terms three already computes. A batched draw
 * (`plainBatch3d`) takes the terms of its first member (its members share them: `screenKeyOf`);
 * the panning follows match time on the shared `uScreenTime` (`screenClock`, set once a frame by
 * `GlowAnimator.update`), so the export and the screen pass the same time.
 *
 * The control map's other channels are the surface's (01f8ba5a:198-199, 245-256): roughness = r x
 * base_roughness_white + base_roughness_black (`control.roughness`, BuildFormat 103) and the metal
 * mask a, written over three's after its metalness line (`FRAGMENT_PBR`). A screen's glass is
 * r = 0 (Recharge's Elevator screen: roughness 0.05), the glossy pane that reflects its room in
 * the game. Not drawn: the occlusion g (min with the game's screen-space occlusion, 257; 1 on the
 * glass panels).
 *
 * A screen without a bound scanline texture samples the engine's default white picture (green
 * 1): its scan is remap white plus black, the picture at full weight under the blend. A screen
 * without a control map (a map built before it was exported) draws with cb = 1.0.
 *
 * Its light is the game's, off the emitter stand-in (`screenAtGameLevel`): 01f8ba5a multiplies
 * the picture by base_emissive_color_tint x base_emissive_intensity as they are (lines 714-717,
 * 1593-1598: no divide, no clamp, no 2^x), so E's strength is the force itself (`emissionLevel`),
 * as every map emitter is drawn.
 * The whole blended pixel is then scaled by lerp(pvExposure, pvAltExposure, saturate(luma)) (lines
 * 2193-2201); in steady state pvAltExposure = pvExposure (Library alt-exposure.md "H and w": the
 * level cfxs keep H = 0, w = 1), so the scene's exposure is the game's (`lighting.emissionLevel`).
 */
import * as THREE from 'three'

import { setMeterGlow } from './emitterMeter3d'
import { emissionLevel } from './lighting'
import { GAME_LEVEL_KEY } from './signMask3d'

/** The user-data key of a screen material: its family terms (a batched draw reads them off its first member). */
export const SCREEN_KEY = 'screenFamily'

/** The scanline term of a screen's family, as the build writes it (`extras.screenFamily.scanline`). */
export interface ScreenScanline {
  /** The glTF texture index. */
  texture: number
  /** The coordinate set (glTF TEXCOORD_n). */
  texCoord: number
  scale: [number, number]
  offset: [number, number]
  srgb: boolean
  /** base_scanline_panning_speed: uv2 units per second of match time (before the scale). */
  panning: number
  /** base_scanline_remap_white. */
  white: number
  /** base_scanline_remap_black. */
  black: number
}

/**
 * The control map of a screen's family, as the build writes it (`extras.screenFamily.control`):
 * its blue channel cb masks the picture (cb^2) and the lit surface under it (1 - cb); its red is
 * the surface's roughness through `roughness` (01f8ba5a:198-199) and its alpha the metal mask
 * (f0 = lerp(0.04, albedo, a), 245-256).
 */
export interface ScreenControl {
  /** The glTF texture index. */
  texture: number
  /** The coordinate set (glTF TEXCOORD_n): 0, the game's UV0. */
  texCoord: number
  scale: [number, number]
  offset: [number, number]
  srgb: boolean
  /** base_roughness_white and base_roughness_black; null on a map built before BuildFormat 103 (the surface keeps its own roughness and metal). */
  roughness: [number, number] | null
}

/** A screen's family terms, as the build writes them (`extras.screenFamily`). */
export interface ScreenFamily {
  /** base_emissive_amount, clamped to [0, 1]: the blend weight, not a multiplier of the force. */
  montant: number
  /** The scanline term, absent when the game bound no scanline texture. */
  scanline: ScreenScanline | null
  /** The control map, absent when the game bound none (or the map predates its export): cb is 1. */
  control: ScreenControl | null
}

/** The family terms a screen material carries in its user data. */
export interface ScreenInfo {
  amount: number
  panning: number
  white: number
  black: number
  /** The scanline uv transform: (uv2 + d) x scale + offset, d = panning x time (`uvTransform`). */
  transform: THREE.Matrix3
  /** The scanline texture (from `screenTexture`), null when the game bound none. */
  scanlineTexture: THREE.Texture | null
  /** The control map (from `screenTexture`), null when the game bound none: cb is 1. */
  controlTexture?: THREE.Texture | null
  /** The control map's uv transform: uv0 x scale + offset (`uvTransform`). */
  controlTransform?: THREE.Matrix3
  /** The control map's roughness remap (white, black); null or absent: the surface keeps its own roughness and metal. */
  controlRoughness?: [number, number] | null
}

/**
 * uvTransform: the matrix of `uv x scale + offset`, as the game applies a texture's transform
 * register (scale in .xy, offset in .zw). Matrix3.set takes rows: the offset is the third column.
 */
export function uvTransform(scale: readonly [number, number], offset: readonly [number, number]): THREE.Matrix3 {
  return new THREE.Matrix3().set(
    scale[0], 0, offset[0],
    0, scale[1], offset[1],
    0, 0, 1,
  )
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(finite)

/** readControl reads `extras.screenFamily.control`; null when absent, malformed, or not on UV0. */
function readControl(v: unknown): ScreenControl | null {
  if (!v || typeof v !== 'object') return null
  const { texture, texCoord, scale, offset, srgb, roughness } = v as Record<string, unknown>
  if (!finite(texture) || !Number.isSafeInteger(texture) || texture < 0) return null
  // The vertex reads it on three's `uv` attribute, always declared; the game samples it on UV0.
  if (texCoord !== 0) return null
  if (!pair(scale) || !pair(offset)) return null
  return {
    texture, texCoord, scale: [scale[0], scale[1]], offset: [offset[0], offset[1]], srgb: srgb === true,
    roughness: pair(roughness) ? [roughness[0], roughness[1]] : null,
  }
}

/** readScreenFamily reads `extras.screenFamily`; null when absent or malformed. */
export function readScreenFamily(extras: { screenFamily?: unknown } | undefined): ScreenFamily | null {
  const f = extras?.screenFamily as Record<string, unknown> | undefined
  if (!f || typeof f !== 'object') return null
  const { montant, scanline, control } = f
  if (!finite(montant)) return null
  let scan: ScreenScanline | null = null
  if (scanline) {
    if (typeof scanline !== 'object') return null
    const s = scanline as Record<string, unknown>
    const { texture, texCoord, scale, offset, srgb, panning, white, black } = s
    if (!finite(texture) || !Number.isSafeInteger(texture) || texture < 0) return null
    if (!finite(texCoord) || !Number.isSafeInteger(texCoord) || texCoord < 0 || texCoord > 3) return null
    if (!pair(scale) || !pair(offset)) return null
    scan = {
      texture, texCoord, scale: [scale[0], scale[1]], offset: [offset[0], offset[1]], srgb: srgb === true,
      panning: finite(panning) ? panning : 0, white: finite(white) ? white : 1, black: finite(black) ? black : 0,
    }
  }
  return { montant: Math.min(1, Math.max(0, montant)), scanline: scan, control: readControl(control) }
}

/**
 * screenTexture: a family texture (the scanline, the control map) as the screen samples it, a
 * copy of the decoded texture (which the decoder may share between materials) on its coordinate
 * set and transform, in its color space. One channel of each is read (the scanline's green, the
 * control map's blue), but the copy keeps the channels exact, as the game's. The shader samples it
 * through the family's own transform uniform, not the texture's matrix.
 */
export function screenTexture(decoded: THREE.Texture, scan: Pick<ScreenScanline, 'texCoord' | 'scale' | 'offset' | 'srgb'>): THREE.Texture {
  const t = decoded.clone()
  t.channel = scan.texCoord
  t.repeat.set(scan.scale[0], scan.scale[1])
  t.offset.set(scan.offset[0], scan.offset[1])
  t.colorSpace = scan.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  t.needsUpdate = true
  return t
}

/**
 * screenClock: the shared uScreenTime uniform (match seconds): every screen shader reads the same
 * object, so the panning costs one write a frame (`GlowAnimator.update`), not one per material.
 */
export const screenClock = { value: 0 }

/** The live switch: off, a screen draws as a plain lit surface (no blend, no scanline). */
export const screenFamilyState = { on: true }
// Held weakly: a plain Set kept every match's screen materials (and through them their maps and
// baked lighting) for the session (heap snapshot, 2026-12-03). A disposed material leaves at once.
const screenMats = new Set<WeakRef<THREE.Material>>()

/** registerScreenMaterial: a screen draw (a batched row material) the live switch re-compiles. */
export function registerScreenMaterial(m: THREE.Material): void {
  const ref = new WeakRef(m)
  screenMats.add(ref)
  m.addEventListener('dispose', () => screenMats.delete(ref))
}

/** setScreenFamily toggles the family on every screen material (a recompile each way). */
export function setScreenFamily(on: boolean): void {
  if (on === screenFamilyState.on) return
  screenFamilyState.on = on
  for (const ref of screenMats) {
    const m = ref.deref()
    if (m) m.needsUpdate = true
    else screenMats.delete(ref)
  }
}

/** Test seam: how many screen materials are registered (live or not yet collected). */
export function screenMaterialCountForTests(): number {
  return screenMats.size
}

/**
 * applyScreenFamily marks `m` a screen: its family terms in its user data, its outgoing light the
 * game's blend (`injectScreenFamily` through its `onBeforeCompile` chain). Idempotent.
 */
export function applyScreenFamily(m: THREE.MeshStandardMaterial, info: ScreenInfo): void {
  if (m.userData[SCREEN_KEY] !== undefined) return
  m.userData[SCREEN_KEY] = info
  registerScreenMaterial(m)
  const previous = m.onBeforeCompile
  const previousKey = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    if (!injectScreenFamily(shader, info)) console.warn('3D replay: a screen family was not injected')
  }
  // The key names the variant: a screen with a scanline or a control map compiles its own program
  // (three shares a program between materials of the same key, whatever their onBeforeCompile).
  const variant = `${info.scanlineTexture ? 's' : ''}${info.controlTexture ? 'c' : ''}${info.controlTexture && info.controlRoughness ? 'p' : ''}`
  m.customProgramCacheKey = () => `${previousKey()}|screen-family-v2${variant}`
  m.needsUpdate = true
}

/**
 * screenAtGameLevel draws screen `m`'s picture at the light of its game material `source`: the
 * color x force the game multiplies the picture by (`emissionLevel`), off the stand-in, with its
 * meter factor 1 (`emitterMeter3d`) and the glow animator told so (`GAME_LEVEL_KEY`). Only the
 * emissive color and strength change (uniforms, no new program). A source that emits nothing is
 * left as it is.
 */
export function screenAtGameLevel(m: THREE.MeshStandardMaterial, source: THREE.MeshStandardMaterial): void {
  if (source.emissive.getHex() === 0 || !(source.emissiveIntensity > 0)) return
  m.emissive.copy(source.emissive)
  m.emissiveIntensity = emissionLevel(source.emissiveIntensity)
  m.userData[GAME_LEVEL_KEY] = true
  setMeterGlow(m, 1)
}

/**
 * screenKeyOf: what two screen surfaces must share to be drawn by one batched draw (the blend
 * weight, the scanline's image, transform, panning and remap); '' for a surface without a family.
 */
export function screenKeyOf(m: THREE.Material): string {
  const f = (m.userData as Record<string, unknown> | undefined)?.[SCREEN_KEY] as ScreenInfo | undefined
  if (!f || !Number.isFinite(f.amount)) return ''
  const t = f.scanlineTexture
  const k = f.controlTexture
  return [
    'screen', t?.source.uuid ?? 'none', f.transform.elements.join(','), f.panning, f.white, f.black, f.amount,
    k?.source.uuid ?? 'none', k && f.controlTransform ? f.controlTransform.elements.join(',') : '',
    k && f.controlRoughness ? f.controlRoughness.join(',') : '',
  ].join(';')
}

// Replacements in three's MeshStandardMaterial (physical) shader (r170 chunks). The outgoing
// light is the only line the blend rewrites: three's picture term (`totalEmissiveRadiance`, the
// emissive map on uv2) is E, its lit terms the `lit` of the game's lerp.
export const SCREEN_OUTGOING = 'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;'
// The vertex's declarations sit at file scope, after three's `common` chunk: a varying declared
// inside main() does not compile ("Local variables can only use the const storage qualifier"),
// and a screen whose program fails to link draws nothing at all.
const VERTEX_HEAD = /* glsl */ `
uniform float uScreenPanning;
uniform float uScreenTime;
uniform mat3 uScreenScanTransform;
#ifdef USE_EMISSIVEMAP
varying vec2 vScreenScanUv;
#endif
#ifdef SCREEN_HAS_CONTROL
uniform mat3 uScreenControlTransform;
varying vec2 vScreenControlUv;
#endif`
const VERTEX_UV = /* glsl */ `
#ifdef USE_EMISSIVEMAP
	// The game's scanline uv: (uv2 + vec2(panning x GameTime)) x scale + offset (01f8ba5a:721-731).
	vScreenScanUv = ( uScreenScanTransform * vec3( EMISSIVEMAP_UV + vec2( uScreenPanning * uScreenTime ), 1.0 ) ).xy;
#endif
#ifdef SCREEN_HAS_CONTROL
	// The game's control map uv: uv0 x scale + offset (01f8ba5a:650-656).
	vScreenControlUv = ( uScreenControlTransform * vec3( uv, 1.0 ) ).xy;
#endif`
const FRAGMENT_HEAD = /* glsl */ `
uniform float uScreenAmount;
uniform float uScreenCb;
uniform float uScreenWhite;
uniform float uScreenBlack;
#ifdef SCREEN_HAS_SCAN
uniform sampler2D uScreenScan;
varying vec2 vScreenScanUv;
#endif
#ifdef SCREEN_HAS_CONTROL
uniform sampler2D uScreenControl;
varying vec2 vScreenControlUv;
#endif
#ifdef SCREEN_HAS_PBR
uniform float uScreenRoughWhite;
uniform float uScreenRoughBlack;
#endif`
const FRAGMENT_OUT = /* glsl */ `
vec3 screenLit = totalDiffuse + totalSpecular;
#ifdef SCREEN_HAS_SCAN
	float screenScan = texture( uScreenScan, vScreenScanUv ).g * uScreenWhite + uScreenBlack;
#else
	// No bound scanline: the engine samples its default white picture (green 1), so the scan is
	// remap white plus black. The picture stays at full weight under the blend; a bare remap black
	// would zero it (a lit panel with no picture).
	float screenScan = uScreenWhite + uScreenBlack;
#endif
#ifdef SCREEN_HAS_CONTROL
	float screenCb = texture( uScreenControl, vScreenControlUv ).b;
#else
	// No control map: cb is 1, the picture unmasked.
	float screenCb = uScreenCb;
#endif
// The game's blend (01f8ba5a:2140-2162): the picture masked by cb^2, lit at its weight over the
// lit surface masked by (1 - cb).
vec3 outgoingLight = mix( screenLit * ( 1.0 - screenCb ), screenLit + totalEmissiveRadiance * ( screenCb * screenCb * screenScan ), uScreenAmount );`
// After three's metalnessmap_fragment (or a batched draw's row in its place), before the lights:
// the surface's roughness and metal mask from the control map (01f8ba5a:198-199, 245-256). The
// include line stays, so a batched draw (plainBatch3d) still finds it to replace.
export const SCREEN_METALNESS_ANCHOR = '#include <metalnessmap_fragment>'
const FRAGMENT_PBR = /* glsl */ `
#ifdef SCREEN_HAS_PBR
	vec4 screenControlPbr = texture( uScreenControl, vScreenControlUv );
	roughnessFactor = screenControlPbr.r * uScreenRoughWhite + uScreenRoughBlack;
	metalnessFactor = screenControlPbr.a;
#endif`

/**
 * injectScreenFamily rewrites a physical shader's outgoing light into the game's blend; false
 * (shader unchanged) when the family is switched off, or three's shader lacks a line it
 * replaces. Idempotent: a shader already carrying the block is left as it is (a batched draw's
 * chain already injected it through the member's own onBeforeCompile).
 */
export function injectScreenFamily(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, info: ScreenInfo): boolean {
  if (shader.fragmentShader.includes('screenLit')) return true
  if (!screenFamilyState.on) return false
  if (!shader.fragmentShader.includes(SCREEN_OUTGOING) || !shader.vertexShader.includes('#include <uv_vertex>')) return false
  shader.uniforms.uScreenAmount = { value: info.amount }
  shader.uniforms.uScreenCb = { value: 1.0 }
  shader.uniforms.uScreenWhite = { value: info.white }
  shader.uniforms.uScreenBlack = { value: info.black }
  shader.uniforms.uScreenPanning = { value: info.panning }
  shader.uniforms.uScreenTime = screenClock
  shader.uniforms.uScreenScanTransform = { value: info.transform }
  if (info.scanlineTexture) shader.uniforms.uScreenScan = { value: info.scanlineTexture }
  const control = info.controlTexture ?? null
  // The control map's roughness and metal: with its remap only (a map built before BuildFormat 103
  // has none, and the surface keeps its own), and where three's metalness line is there to follow.
  const pbr = control && info.controlRoughness && shader.fragmentShader.includes(SCREEN_METALNESS_ANCHOR) ? info.controlRoughness : null
  if (control) {
    shader.uniforms.uScreenControl = { value: control }
    shader.uniforms.uScreenControlTransform = { value: info.controlTransform ?? new THREE.Matrix3() }
  }
  if (pbr) {
    shader.uniforms.uScreenRoughWhite = { value: pbr[0] }
    shader.uniforms.uScreenRoughBlack = { value: pbr[1] }
  }
  const controlDefine = control ? '\n#define SCREEN_HAS_CONTROL' : ''
  const pbrDefine = pbr ? '\n#define SCREEN_HAS_PBR' : ''
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${controlDefine}${VERTEX_HEAD}`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>${VERTEX_UV}`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${info.scanlineTexture ? '\n#define SCREEN_HAS_SCAN' : ''}${controlDefine}${pbrDefine}\n${FRAGMENT_HEAD}`)
    .replace(SCREEN_OUTGOING, FRAGMENT_OUT)
  if (pbr) shader.fragmentShader = shader.fragmentShader.replace(SCREEN_METALNESS_ANCHOR, `${SCREEN_METALNESS_ANCHOR}${FRAGMENT_PBR}`)
  return true
}
