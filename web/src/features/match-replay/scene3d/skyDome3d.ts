// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * skyDome3d.ts — THE SCENARIO'S SKY OBJECT, the painted dome a map draws as its sky (Library
 * docs/research/sky-radiance.md; GLB extras `levelupSkyDome`, himap ciel_objet.go and
 * glb_ciel_objet.go, build format 89; the Forge canvas shaders since 111).
 *
 * Live Fire's visible sky is a mesh, not an atmosphere: scen e64f24b8, three parts (CONFIRMED by
 * the Library's probes and onyx's TestCielObjetLiveFire). Per part, in the game's units before the
 * exposure (formulas CONFIRMED from DXIL, sky-radiance.md section 3; uv = uv0 x transform.xy +
 * transform.zw):
 *  - the emissive panorama (shader c0146c52): L = emissiveColor x E(uv) x emissiveIntensity
 *    (+ lit x base, zero there: colorMapIntensity 0), alpha blended;
 *  - the cloud cards (c0146c52): L = base x emissiveIntensity + lit x base, alpha = the card's alpha;
 *  - the base gradient (35556bd9): L = base x lit, opaque.
 *  base = colorMapIntensity x colorMapTint x C(uv); lit = (skyColorPosZ + pvSkyTint) x skyIntensity
 *  + primarySunColor x pvSunIntensity + staticTint x staticTintIntensity. pvSkyTint is the dwsg Sky
 *  Tint x Sky Intensity (`readSkyLight`), pvSunIntensity the sun's color x its game intensity
 *  (`levelupSun`): INFERRED to be the game's values (sky-radiance.md, no GPU capture); the panorama
 *  does not use them.
 *
 * The dome writes unexposed radiance: the view's single exposure (the tone map's) is the game's
 * `out0 = pvExposure x L` (forward 2b96e8f0; pvAltExposure = pvExposure at steady state, INFERRED).
 * Nothing is drawn on top on Live Fire: the sun's glow is painted in (CONFIRMED).
 *
 * THE METER (sky-radiance.md section 5, CONFIRMED writer side): the forward layers write
 * `lumH(L)` with the layer's alpha into the lighting-only image, `lumH` the Haeberli weights
 * (0.3086, 0.6094, 0.0820), no cap; the opaque base writes 0 and is hidden under the panorama, so the
 * meter's draw leaves it out (`setSkyDomeMeter`). These weights are the forward writer's; the other
 * emitters keep `METER_LUMA` (`emitterMeter3d`), which differs (OPEN, not changed here).
 *
 * THE FORGE CANVAS DOMES (scen ed4c515b on fo10_deadland and fo13_frost, Outlook; 59555d53 and
 * c02b1ef4 share the shaders; sky-radiance.md section 6, formulas CONFIRMED from the listings, the
 * forward programs INFERRED by template position as on Live Fire):
 *  - 447c2d42 (forward adf543f9): c0146c52's formula on uv' = uv0 + uvOffsetIntensity x
 *    D((uv0 + uvOffsetSpeed) x T.xy + T.zw).rg, alpha = C.a x transparency;
 *  - 25774c59 (forward 68942a0a), unlit: L = C x albedoTint x diffuseIntensity + C.a x S x siColor
 *    x siIntensity on uv0 + time x scrollRate, alpha C.a; the meter gets lumH(L x
 *    lightingIntensityMultiplier);
 *  - f5009b1f (forward d8861251): 447c2d42's formula without transparency, its alpha and emissive
 *    term times cbPerView NebulaIntensity: the dwsg Dynamic Vista Nebula Intensity
 *    (`levelupSky.atmosphere.nebulaIntensity`, CONFIRMED 1 on Outlook's f2abcd63; that the per-view
 *    fill copies it into cbPerView 3176 is INFERRED). A map that publishes none leaves this layer
 *    out (never guessed). Blend 9 adds src x src alpha.
 * Blend 1 is additive (onyx's MELANGE_ADDITIVE convention): it adds to what is under the dome, the
 * cleared frame (black, INFERRED: the game's HDR target under the sky).
 *
 * STREETS (scen 652e6227, mode df513d20): 4bd132c5 and a9122e06 (blend 9) are ported here. Its
 * other three shaders are BLOCKED (listings read, CONFIRMED lit): ec78fda9 (a45bec2d) and
 * 2a12d3de (9bb0997f) are blend 3 and 6a19e14c (c25b33e7) is opaque, and all three multiply the
 * albedo by a sun Burley term on the geometry normal (TEXCOORD1), clustered local lights and (the
 * forward ones) a reflection cube times pvCubemapTintColor x pvCubemapTintScale. The export has
 * no dome normals or cube, and the cubemap tint is a runtime value, so Streets keeps ciel3d's sky.
 *
 * WHICH MAPS (`skyDomeDrawn`): every map whose GLB carries a dome on decoded shaders, whatever its
 * atmosphere. ORDER: the game's atmosphere and fog compute d538346b reads the HDR frame already
 * drawn and writes HDR x saturate(T) + pvExposure x S over it, with depth-zero branches for sky
 * pixels (Library sky-pixel.md, CONFIRMED), so the dome is drawn first and the atmosphere goes over
 * it; that the dome is in the HDR frame before it is INFERRED (no capture). The atmosphere pass
 * 01d297dc's own order against the dome is INFERRED: onyx draws its atmosphere as it already does,
 * over the dome. Every other map keeps `ciel3d`'s sky.
 *
 * OPEN (INFERRED, sky-radiance.md): the vertex term `v` (TEXCOORD5.x) in the layers' alpha is taken
 * as 1; the depth fade as 1; the dome follows the eye like the old sky (its origin on the camera);
 * draw order base, panorama, cards.
 */
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

import { EMISSION_ALPHA } from './emissionMark3d'
import { loadTextureOrSkip } from './missingTextures3d'

/** The dome shaders whose $Globals were decoded (himap ciel_objet.go). */
export const SHADER_FORWARD = 'c0146c52'
export const SHADER_BASE = '35556bd9'
/**
 * Aquarius' opaque dome (52c377d3, G-buffer 90b36341, CONFIRMED from the listing): SHADER_BASE's
 * A = base x lit on SHADER_UV_OFFSET's uv', then L = (emissive_color x E + A) x emissive_intensity
 * + A. Unlike SHADER_BASE it writes its meter: out1 = pvExposure x lumH(L).
 */
export const SHADER_BASE_EMISSIVE = '52c377d3'
const OPAQUE_SHADERS = new Set([SHADER_BASE, SHADER_BASE_EMISSIVE])
export const SHADER_UV_OFFSET = '447c2d42'
export const SHADER_UNLIT = '25774c59'
/** Streets' unlit layers: SHADER_UNLIT's formula, alpha lerp(v, C.a x v, vertex_alpha_multiplicative) (a9122e06 adds a depth fade). */
export const SHADER_UNLIT_ALPHA = '4bd132c5'
export const SHADER_UNLIT_FADE = 'a9122e06'
/** Vacancy's skies[0] layer (forward 23962bd6): SHADER_UNLIT's formula, alpha C.a x the depth fade (taken as 1). */
export const SHADER_UNLIT_DEPTH_FADE = '6adb9117'
const UNLIT_SHADERS = new Set([SHADER_UNLIT, SHADER_UNLIT_ALPHA, SHADER_UNLIT_FADE, SHADER_UNLIT_DEPTH_FADE])
/** Scaled by the dwsg's Nebula Intensity: drawn only where the map publishes it. */
export const SHADER_NEBULA = 'f5009b1f'
/** The material blend byte of an additive layer (selfLit3d MELANGE_ADDITIVE). */
const BLEND_ADDITIVE = 1
/** Blend 9: src x src alpha added (f5009b1f on the Forge canvas domes). */
const BLEND_ADD_SRC_ALPHA = 9
/** The forward writer's luminance weights for the lighting-only target (sky-radiance.md section 5). */
export const HAEBERLI_LUMA: readonly [number, number, number] = [0.3086, 0.6094, 0.082]
/** The farthest dome vertex is drawn at this distance from the eye (inside the far plane, like the old sky's 400 box). */
const DOME_DISTANCE = 300
/** Largest finite half float: the scene and meter targets are half float, an overflow would blend to NaN. */
const HALF_MAX = '65000.0'

type Vec3 = [number, number, number]
type Vec4 = [number, number, number, number]

export interface SkyDomeConstants {
  colorMapTint: Vec3
  colorMapTransform: Vec4
  colorMapIntensity: number
  primarySunColor: Vec3
  skyColorPosZ: Vec3
  skyIntensity: number
  staticTint: Vec3
  staticTintIntensity: number
  emissiveColor: Vec3
  emissiveMapTransform: Vec4
  emissiveIntensity: number
  transparency: number
  /** 447c2d42: the uv offset map's transform, speed (added to uv0) and intensity; intensity 0 elsewhere. */
  uvOffsetMapTransform: Vec4
  uvOffsetSpeed: [number, number]
  uvOffsetIntensity: number
  /** 25774c59: the uv scroll per second and the meter's lightingIntensityMultiplier. */
  scrollRate: [number, number]
  lightingIntensityMultiplier: number
  /** 4bd132c5, a9122e06: vertex_alpha_multiplicative (alpha = mix(v, C.a x v, it)); unused elsewhere. */
  vertexAlphaMultiplicative: number
  /** f5009b1f: the dwsg Dynamic Vista Nebula Intensity; 1 (unused) elsewhere. */
  nebulaIntensity: number
}

export interface SkyDomePartInfo {
  shader: string
  blend: number
  indices: number
  colorMap: string | null
  emissiveMap: string | null
  uvOffsetMap: string | null
  constants: SkyDomeConstants
}

export type SkyDomeTextureInfo =
  | { kind: 'rgb9e5'; bufferView: number; width: number; height: number; levels: number }
  | { kind: 'image'; texture: number; srgb: boolean }

export interface SkyDomeInfo {
  position: number
  uv: number
  parts: SkyDomePartInfo[]
  textures: Record<string, SkyDomeTextureInfo>
}

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const vec = <N extends number>(v: unknown, n: N): v is number[] => Array.isArray(v) && v.length === n && v.every(isNum)

function constantsOf(c: unknown, shader: string, nebula: number): SkyDomeConstants | null {
  if (!c || typeof c !== 'object') return null
  const k = c as Record<string, unknown>
  if (!vec(k.colorMapTint, 3) || !vec(k.colorMapTransform, 4) || !isNum(k.colorMapIntensity) || !vec(k.primarySunColor, 3) ||
    !vec(k.skyColorPosZ, 3) || !isNum(k.skyIntensity) || !vec(k.staticTint, 3) || !isNum(k.staticTintIntensity)) return null
  const forward = shader !== SHADER_BASE
  if (forward && (!vec(k.emissiveColor, 3) || !vec(k.emissiveMapTransform, 4) || !isNum(k.emissiveIntensity) || !isNum(k.transparency))) return null
  const offset = shader === SHADER_UV_OFFSET || shader === SHADER_NEBULA || shader === SHADER_BASE_EMISSIVE
  if (offset && (!vec(k.uvOffsetMapTransform, 4) || !vec(k.uvOffsetSpeed, 2) || !isNum(k.uvOffsetIntensity))) return null
  const unlit = UNLIT_SHADERS.has(shader)
  if (unlit && (!vec(k.scrollRate, 2) || !isNum(k.lightingIntensityMultiplier))) return null
  const vertexAlpha = shader === SHADER_UNLIT_ALPHA || shader === SHADER_UNLIT_FADE
  if (vertexAlpha && !isNum(k.vertexAlphaMultiplicative)) return null
  return {
    uvOffsetMapTransform: offset ? k.uvOffsetMapTransform as Vec4 : [1, 1, 0, 0],
    uvOffsetSpeed: offset ? k.uvOffsetSpeed as [number, number] : [0, 0],
    uvOffsetIntensity: offset ? k.uvOffsetIntensity as number : 0,
    scrollRate: unlit ? k.scrollRate as [number, number] : [0, 0],
    lightingIntensityMultiplier: unlit ? k.lightingIntensityMultiplier as number : 1,
    vertexAlphaMultiplicative: vertexAlpha ? k.vertexAlphaMultiplicative as number : 0,
    nebulaIntensity: shader === SHADER_NEBULA ? nebula : 1,
    colorMapTint: k.colorMapTint as Vec3,
    colorMapTransform: k.colorMapTransform as Vec4,
    colorMapIntensity: k.colorMapIntensity,
    primarySunColor: k.primarySunColor as Vec3,
    skyColorPosZ: k.skyColorPosZ as Vec3,
    skyIntensity: k.skyIntensity,
    staticTint: k.staticTint as Vec3,
    staticTintIntensity: k.staticTintIntensity,
    emissiveColor: forward ? k.emissiveColor as Vec3 : [0, 0, 0],
    emissiveMapTransform: forward ? k.emissiveMapTransform as Vec4 : [1, 1, 0, 0],
    emissiveIntensity: forward ? k.emissiveIntensity as number : 0,
    transparency: forward ? k.transparency as number : 1,
  }
}

function textureOf(t: unknown): SkyDomeTextureInfo | null {
  if (!t || typeof t !== 'object') return null
  const e = t as Record<string, unknown>
  if (e.format === 'rgb9e5') {
    if (!isIndex(e.bufferView) || !isIndex(e.width) || !isIndex(e.height) || !isIndex(e.levels) || e.width === 0 || e.height === 0 || e.levels === 0) return null
    return { kind: 'rgb9e5', bufferView: e.bufferView, width: e.width, height: e.height, levels: e.levels }
  }
  if (isIndex(e.texture)) return { kind: 'image', texture: e.texture, srgb: e.srgb === true }
  return null
}

const DRAWN_SHADERS = new Set([SHADER_FORWARD, SHADER_BASE, SHADER_UV_OFFSET, SHADER_UNLIT, SHADER_UNLIT_ALPHA, SHADER_UNLIT_FADE, SHADER_UNLIT_DEPTH_FADE, SHADER_NEBULA, SHADER_BASE_EMISSIVE])

/**
 * skyDomeOf: the map's sky dome (`levelupSkyDome`) when every part is on a decoded shader with its
 * constants and its textures resolve; null otherwise (absent, malformed, or a part the view cannot
 * draw as the game does). Parts on `SHADER_NEBULA` are left out where the map publishes no Nebula
 * Intensity; a dome with nothing else is null.
 */
export function skyDomeOf(extras: unknown): SkyDomeInfo | null {
  const d = (extras as { levelupSkyDome?: unknown } | null)?.levelupSkyDome as Record<string, unknown> | undefined
  if (!d || typeof d !== 'object' || d.frame !== 'local' || !isIndex(d.position) || !isIndex(d.uv) || !Array.isArray(d.parts) || d.parts.length === 0) return null
  const textures: Record<string, SkyDomeTextureInfo> = {}
  const raw = d.textures && typeof d.textures === 'object' ? d.textures as Record<string, unknown> : {}
  const parts: SkyDomePartInfo[] = []
  const nebula = (extras as { levelupSky?: { atmosphere?: { nebulaIntensity?: unknown } } } | null)?.levelupSky?.atmosphere?.nebulaIntensity
  for (const p of d.parts as unknown[]) {
    const e = p as Record<string, unknown> | null
    if (e?.shader === SHADER_NEBULA && !isNum(nebula)) continue
    if (!e || typeof e.shader !== 'string' || !DRAWN_SHADERS.has(e.shader) || !isIndex(e.indices) || typeof e.blend !== 'number') return null
    const constants = constantsOf(e.constants, e.shader, isNum(nebula) ? nebula : 1)
    if (!constants) return null
    const maps: Array<string | null> = []
    for (const key of [e.colorMap, e.emissiveMap, e.uvOffsetMap]) {
      if (key === undefined) { maps.push(null); continue }
      if (typeof key !== 'string') return null
      const t = textureOf(raw[key])
      if (!t) return null
      textures[key] = t
      maps.push(key)
    }
    parts.push({ shader: e.shader, blend: e.blend, indices: e.indices, colorMap: maps[0], emissiveMap: maps[1], uvOffsetMap: maps[2], constants })
  }
  if (parts.length === 0) return null
  return { position: d.position, uv: d.uv, parts, textures }
}

/**
 * skyDomeDrawn: whether the view draws the dome in place of its own sky: whenever it is readable.
 * The atmosphere draws over it (this file's ORDER), so the dwsg atmosphere no longer gates it.
 */
export function skyDomeDrawn(_extras: unknown, dome: SkyDomeInfo | null): boolean {
  return dome !== null
}

/** The loaded dome: geometry and textures, ready for `createSkyDome`. */
export interface SkyDomeData {
  info: SkyDomeInfo
  position: THREE.BufferAttribute
  uv: THREE.BufferAttribute
  indices: THREE.BufferAttribute[]
  textures: Map<string, THREE.Texture>
}

/**
 * rgb9e5Texture: an RGB9E5 texture from `levels` packed mip levels (level 0 first, each
 * max(w >> k, 1) x max(h >> k, 1) uint32 texels). The mips come from the file: RGB9_E5 cannot be
 * rendered to, so the GPU cannot make them. u wraps around the dome, v clamps.
 */
export function rgb9e5Texture(bytes: ArrayBuffer, width: number, height: number, levels: number): THREE.DataTexture {
  const words = new Uint32Array(bytes.slice(0, Math.floor(bytes.byteLength / 4) * 4))
  const mipmaps: Array<{ data: Uint32Array<ArrayBuffer>; width: number; height: number }> = []
  let off = 0
  for (let k = 0; k < levels; k++) {
    const w = Math.max(width >> k, 1)
    const h = Math.max(height >> k, 1)
    if (off + w * h > words.length) throw new Error(`sky dome texture: level ${k} past the view (${words.length} texels)`)
    mipmaps.push({ data: words.subarray(off, off + w * h), width: w, height: h })
    off += w * h
  }
  const tex = new THREE.DataTexture(mipmaps[0].data, width, height, THREE.RGBFormat, THREE.UnsignedInt5999Type)
  tex.mipmaps = mipmaps as unknown as THREE.DataTexture['mipmaps']
  tex.generateMipmaps = false
  tex.minFilter = levels > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.flipY = false
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}

/** loadSkyDome reads the dome's accessors and textures through the map's decoder. */
export async function loadSkyDome(info: SkyDomeInfo, parser: GLTFParser): Promise<SkyDomeData> {
  const attr = async (i: number) => await parser.getDependency('accessor', i) as THREE.BufferAttribute
  const textures = new Map<string, THREE.Texture>()
  for (const [key, t] of Object.entries(info.textures)) {
    if (t.kind === 'rgb9e5') {
      textures.set(key, rgb9e5Texture(await parser.getDependency('bufferView', t.bufferView) as ArrayBuffer, t.width, t.height, t.levels))
    } else {
      const loaded = await loadTextureOrSkip(parser, t.texture, `sky texture ${key}`)
      if (!loaded) continue
      const tex = loaded.clone()
      tex.colorSpace = t.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      tex.wrapS = THREE.RepeatWrapping
      tex.wrapT = THREE.ClampToEdgeWrapping
      tex.needsUpdate = true
      textures.set(key, tex)
    }
  }
  return {
    info,
    position: await attr(info.position),
    uv: await attr(info.uv),
    indices: await Promise.all(info.parts.map((p) => attr(p.indices))),
    textures,
  }
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // On the far plane: the map's depth hides it (the forward layers blend, so they draw after it).
  gl_Position.z = gl_Position.w;
}`

/** The part's radiance (L) and coverage (a), shared by the main and the meter programs. */
const RADIANCE = /* glsl */ `
uniform sampler2D colorMap;
uniform sampler2D emissiveMap;
uniform sampler2D uvOffsetMap;
uniform vec4 colorMapTransform;
uniform vec4 emissiveMapTransform;
uniform vec4 uvOffsetMapTransform;
uniform vec2 uvOffsetSpeed;
uniform float uvOffsetIntensity;
uniform vec2 scrollRate;
uniform float domeTime;
uniform float lightingIntensityMultiplier;
uniform float vertexAlphaMultiplicative;
uniform float nebulaIntensity;
uniform vec3 colorMapTint;
uniform float colorMapIntensity;
uniform vec3 emissiveColor;
uniform float emissiveIntensity;
uniform float transparency;
uniform vec3 skyColorPosZ;
uniform float skyIntensity;
uniform vec3 primarySunColor;
uniform vec3 staticTint;
uniform float staticTintIntensity;
uniform vec3 pvSkyTint;
uniform vec3 pvSunIntensity;
varying vec2 vUv;
vec4 domeRadiance() {
  vec2 uv = vUv;
#ifdef UNLIT
  uv += domeTime * scrollRate;
#endif
#ifdef HAS_UV_OFFSET_MAP
  uv += uvOffsetIntensity * texture2D(uvOffsetMap, (vUv + uvOffsetSpeed) * uvOffsetMapTransform.xy + uvOffsetMapTransform.zw).rg;
#endif
  vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
#ifdef HAS_COLOR_MAP
  c = texture2D(colorMap, uv * colorMapTransform.xy + colorMapTransform.zw);
#endif
  vec3 base = colorMapIntensity * colorMapTint * c.rgb;
  vec3 e = vec3(0.0);
#ifdef HAS_EMISSIVE_MAP
  e = texture2D(emissiveMap, uv * emissiveMapTransform.xy + emissiveMapTransform.zw).rgb;
#endif
#if defined(UNLIT)
  vec3 L = base + c.a * e * emissiveColor * emissiveIntensity;
#ifdef VERTEX_ALPHA
  // c5362d5d / edb82cd3: lerp(v, C.a x v, vertex_alpha_multiplicative), v (TEXCOORD5.x) and the depth fade 1.
  float a = mix(1.0, c.a, vertexAlphaMultiplicative);
#else
  float a = c.a;
#endif
#elif defined(FORWARD)
  vec3 lit = (skyColorPosZ + pvSkyTint) * skyIntensity + primarySunColor * pvSunIntensity + staticTint * staticTintIntensity;
#ifdef NEBULA
  vec3 L = (emissiveColor * e + base) * emissiveIntensity * nebulaIntensity + lit * base;
  float a = nebulaIntensity * c.a;
#else
  vec3 L = (emissiveColor * e + base) * emissiveIntensity + lit * base;
  float a = c.a * transparency;
#endif
#else
  vec3 lit = (skyColorPosZ + pvSkyTint) * skyIntensity + primarySunColor * pvSunIntensity + staticTint * staticTintIntensity;
  vec3 L = base * lit;
#ifdef BASE_EMISSIVE
  L = (emissiveColor * e + L) * emissiveIntensity + L;
#endif
  float a = 1.0;
#endif
  return vec4(min(max(L, vec3(0.0)), vec3(${HALF_MAX})), clamp(a, 0.0, 1.0));
}`

const FRAGMENT_MAIN = /* glsl */ `
${RADIANCE}
void main() {
  vec4 r = domeRadiance();
  gl_FragColor = vec4(r.rgb, r.a);
#ifdef EMISSION_MARK
  gl_FragColor.a = ${EMISSION_ALPHA.toFixed(1)};
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

// The unlit layer meters L x lightingIntensityMultiplier (68942a0a's target 1); the others L.
const FRAGMENT_METER = /* glsl */ `
${RADIANCE}
void main() {
  vec4 r = domeRadiance();
  gl_FragColor = vec4(dot(r.rgb * lightingIntensityMultiplier, vec3(${HAEBERLI_LUMA.map((v) => v.toFixed(4)).join(', ')})), 0.0, 0.0, r.a);
}`
/** The pair of materials one part draws with: the main draw and the meter's. */
interface PartMaterials { main: THREE.ShaderMaterial; meter: THREE.ShaderMaterial | null }

function partUniforms(p: SkyDomePartInfo, data: SkyDomeData, skyTint: THREE.Vector3, sunIntensity: THREE.Vector3): Record<string, THREE.IUniform> {
  const k = p.constants
  const v3 = (v: Vec3) => new THREE.Vector3(...v)
  return {
    colorMap: { value: p.colorMap ? data.textures.get(p.colorMap) ?? null : null },
    emissiveMap: { value: p.emissiveMap ? data.textures.get(p.emissiveMap) ?? null : null },
    colorMapTransform: { value: new THREE.Vector4(...k.colorMapTransform) },
    emissiveMapTransform: { value: new THREE.Vector4(...k.emissiveMapTransform) },
    colorMapTint: { value: v3(k.colorMapTint) },
    colorMapIntensity: { value: k.colorMapIntensity },
    emissiveColor: { value: v3(k.emissiveColor) },
    emissiveIntensity: { value: k.emissiveIntensity },
    transparency: { value: k.transparency },
    skyColorPosZ: { value: v3(k.skyColorPosZ) },
    skyIntensity: { value: k.skyIntensity },
    primarySunColor: { value: v3(k.primarySunColor) },
    staticTint: { value: v3(k.staticTint) },
    staticTintIntensity: { value: k.staticTintIntensity },
    pvSkyTint: { value: skyTint.clone() },
    pvSunIntensity: { value: sunIntensity.clone() },
    uvOffsetMap: { value: p.uvOffsetMap ? data.textures.get(p.uvOffsetMap) ?? null : null },
    uvOffsetMapTransform: { value: new THREE.Vector4(...k.uvOffsetMapTransform) },
    uvOffsetSpeed: { value: new THREE.Vector2(...k.uvOffsetSpeed) },
    uvOffsetIntensity: { value: k.uvOffsetIntensity },
    scrollRate: { value: new THREE.Vector2(...k.scrollRate) },
    lightingIntensityMultiplier: { value: k.lightingIntensityMultiplier },
    vertexAlphaMultiplicative: { value: k.vertexAlphaMultiplicative },
    domeTime: { value: 0 },
    nebulaIntensity: { value: k.nebulaIntensity },
  }
}

function partMaterials(p: SkyDomePartInfo, data: SkyDomeData, skyTint: THREE.Vector3, sunIntensity: THREE.Vector3): PartMaterials {
  const forward = !OPAQUE_SHADERS.has(p.shader)
  const additive = p.blend === BLEND_ADDITIVE
  const defines: Record<string, string> = {}
  if (forward) defines.FORWARD = ''
  if (UNLIT_SHADERS.has(p.shader)) defines.UNLIT = ''
  if (p.shader === SHADER_UNLIT_ALPHA || p.shader === SHADER_UNLIT_FADE) defines.VERTEX_ALPHA = ''
  if (p.shader === SHADER_NEBULA) defines.NEBULA = ''
  if (p.shader === SHADER_BASE_EMISSIVE) defines.BASE_EMISSIVE = ''
  // The opaque base and the additive layers mark the image as light given off; an alpha-blended
  // layer keeps the mark already under it.
  if (!forward || additive) defines.EMISSION_MARK = ''
  if (p.colorMap && data.textures.has(p.colorMap)) defines.HAS_COLOR_MAP = ''
  if (p.emissiveMap && data.textures.has(p.emissiveMap)) defines.HAS_EMISSIVE_MAP = ''
  if (p.uvOffsetMap && data.textures.has(p.uvOffsetMap) && p.constants.uvOffsetIntensity !== 0) defines.HAS_UV_OFFSET_MAP = ''
  const uniforms = partUniforms(p, data, skyTint, sunIntensity)
  // Depth-tested at the far plane (VERTEX). Three.js draws blended materials after all opaque
  // ones, whatever their renderOrder, so the panorama and cards would paint over the map without
  // the test, in the view and in the meter alike.
  const common = { vertexShader: VERTEX, uniforms, defines, depthTest: true, depthFunc: THREE.LessEqualDepth, depthWrite: false, fog: false, side: THREE.DoubleSide }
  const main = new THREE.ShaderMaterial({ ...common, fragmentShader: FRAGMENT_MAIN })
  if (forward) {
    main.transparent = true
    main.blending = THREE.CustomBlending
    if (additive) {
      // Blend 1: the layer's L is added (src one, dst one); the alpha takes the emission mark.
      main.blendSrc = THREE.OneFactor
      main.blendDst = THREE.OneFactor
      main.blendSrcAlpha = THREE.OneFactor
      main.blendDstAlpha = THREE.ZeroFactor
    } else if (p.blend === BLEND_ADD_SRC_ALPHA) {
      // Blend 9: src x src alpha added; the image's alpha (the mark under it) is kept.
      main.blendSrc = THREE.SrcAlphaFactor
      main.blendDst = THREE.OneFactor
      main.blendSrcAlpha = THREE.ZeroFactor
      main.blendDstAlpha = THREE.OneFactor
    } else {
      // Color blends by the layer's coverage; the image's alpha (the emission mark the base wrote)
      // is kept, so the highlight ceiling still reads the whole sky as light given off.
      main.blendSrc = THREE.SrcAlphaFactor
      main.blendDst = THREE.OneMinusSrcAlphaFactor
      main.blendSrcAlpha = THREE.ZeroFactor
      main.blendDstAlpha = THREE.OneFactor
    }
  }
  // The meter draws the forward layers only (the base writes 0 under the panorama, sky-radiance.md
  // section 5), blended normally so its pixels carry their coverage (`meteredLight` counts a > 0.01);
  // an additive layer adds its term (INFERRED: target 1 blends as target 0).
  // Not tone mapped: its program is then the same whatever target the warm-up compiles it into.
  // 52c377d3 is opaque but writes its meter (90b36341 out1), so it draws there too, alpha 1.
  const meter = forward || p.shader === SHADER_BASE_EMISSIVE
    ? new THREE.ShaderMaterial({ ...common, fragmentShader: FRAGMENT_METER, transparent: true, blending: additive || p.blend === BLEND_ADD_SRC_ALPHA ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false })
    : null
  return { main, meter }
}

/**
 * createSkyDome builds the dome's meshes (the opaque base first, then the forward layers in their
 * published order) in a group that follows the eye. `skyTint` is pvSkyTint (`readSkyLight(...).tint`),
 * `sunIntensity` pvSunIntensity (the sun's color x its game intensity); zero vectors when the map
 * publishes none. The unlit layer's scroll runs on `setCloudClock`'s match seconds when set, else
 * the wall clock (pvTime.TimeProceduralAnimation, INFERRED to be a seconds clock).
 */
export function createSkyDome(data: SkyDomeData, skyTint: THREE.Vector3, sunIntensity: THREE.Vector3): THREE.Group {
  const group = new THREE.Group()
  group.name = 'skyDome'
  group.frustumCulled = false
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', data.position)
  geometry.setAttribute('uv', data.uv)
  geometry.computeBoundingSphere()
  const radius = geometry.boundingSphere ? geometry.boundingSphere.center.length() + geometry.boundingSphere.radius : 1
  const scale = DOME_DISTANCE / Math.max(radius, 1e-6)
  // Base first (opaque), then the forward layers in their published order (panorama, cards).
  const order = data.info.parts.map((p, i) => ({ p, i })).sort((a, b) => Number(!OPAQUE_SHADERS.has(a.p.shader)) - Number(!OPAQUE_SHADERS.has(b.p.shader)))
  const materials: PartMaterials[] = []
  order.forEach(({ p, i }, rank) => {
    const part = geometry.clone()
    part.setIndex(data.indices[i])
    const mats = partMaterials(p, data, skyTint, sunIntensity)
    materials.push(mats)
    const mesh = new THREE.Mesh(part, mats.main)
    mesh.name = `skyDome:${p.shader}:${i}`
    mesh.frustumCulled = false
    mesh.renderOrder = -1003 + rank
    mesh.scale.setScalar(scale)
    mesh.userData.skyDomeMaterials = mats
    group.add(mesh)
  })
  geometry.dispose()
  group.userData.skyDome = true
  // The group draws nothing itself (a Group's onBeforeRender never runs): each mesh moves it onto
  // the eye before it draws, as ciel3d's sky does.
  for (const child of group.children) {
    child.onBeforeRender = (_renderer, _scene, camera) => {
      group.position.copy(camera.position)
      group.updateMatrixWorld()
      const seconds = (group.userData.cloudClockS as number | null | undefined) ?? performance.now() * 0.001
      const mats = child.userData.skyDomeMaterials as PartMaterials
      mats.main.uniforms.domeTime.value = seconds
      if (mats.meter) mats.meter.uniforms.domeTime.value = seconds
    }
  }  return group
}

/** isSkyDome: whether `sky` is a dome made by `createSkyDome`. */
export function isSkyDome(sky: THREE.Object3D | null): boolean {
  return sky?.userData.skyDome === true
}

/**
 * setSkyDomeMeter switches the dome to its meter draw (on) or back: the forward layers write
 * lumH(L) with their coverage, the base is hidden.
 */
export function setSkyDomeMeter(sky: THREE.Object3D, on: boolean): void {
  for (const child of sky.children) {
    const mesh = child as THREE.Mesh
    const mats = mesh.userData.skyDomeMaterials as PartMaterials | undefined
    if (!mats) continue
    if (mats.meter) mesh.material = on ? mats.meter : mats.main
    else mesh.visible = !on
  }
}

/** skyDomeMeterMaterials: the meter's programs, for the warm-up to compile at load. */
export function skyDomeMeterMaterials(sky: THREE.Object3D | null): THREE.Material[] {
  if (!sky || !isSkyDome(sky)) return []
  const out: THREE.Material[] = []
  for (const child of sky.children) {
    const mats = child.userData.skyDomeMaterials as PartMaterials | undefined
    if (mats?.meter) out.push(mats.meter)
  }
  return out
}

/**
 * disposeSkyDome releases the dome's geometries and materials. Its textures belong to the map
 * model (`SkyDomeData`, session-cached with it) and stay.
 */
export function disposeSkyDome(sky: THREE.Object3D): void {
  for (const child of sky.children) {
    const mesh = child as THREE.Mesh
    mesh.geometry.dispose()
    const mats = mesh.userData.skyDomeMaterials as PartMaterials | undefined
    mats?.main.dispose()
    mats?.meter?.dispose()
  }
}
