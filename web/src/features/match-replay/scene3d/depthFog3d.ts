// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * depthFog3d.ts: the game's depth (atmosphere) fog, the "old height fog" the composite d538346b
 * applies from the 2D table the compute shader 2006a0c2 generates. The reading, with each
 * mapping's CONFIRMED / INFERRED mark, is docs/research/depth-fog.md.
 *
 * Per pixel (game frame, z up, game units; the scene's y is the game's z):
 *   table(L, h): two layers, sky (the table's first, G0/G1) and ground (G2/G3), each a half
 *     space of full density below its base, ramping as ((top - z) / height)^2 to 0 at its top;
 *     extinction exp(-k x ramp^2 x path inside the layer) with k = 0.01 x thickness
 *     (`extinctionOf`), the ramp taken at the segment's lowest point, the path capped at the
 *     layer's falloff end (a sky end of 0 takes the ground's); the path is the camera-to-surface
 *     distance plus the fog distance bias; the sky starts at the ground's top and fills the
 *     ground's zone at full density with what is left of its cap. In-scatter = skyColor (1 - T_sky)
 *     + mix (1 - T_low) T_sky, in the layers' authored colors (Color Intensity reaches neither the
 *     radiance nor the extinction). Library look-fog-sky.md "Depth fog thickness to extinction".
 *   composite: T = 1 + w (T_table - 1), S = w S_table (w = old_height_fog_intensity), then
 *     out = color x T + exposure x S. The exposure is the scene's tone mapping, so S is added in
 *     the game's radiance units, before tone mapping, like every other light.
 *
 * The graft (lighting.ts graftLevelFog) evaluates the table in closed form per pixel instead of
 * sampling a texture: the game's table is the same function of (path length, surface height).
 * Every value lives in a uniform: `window.__it3dDepthFog` changes it on the next frame without a
 * recompile.
 */
import * as THREE from 'three'

export type Rgb = [number, number, number]

/** One layer as the map exports it (`levelupDepthFog`, himap brouillard_profondeur.go). */
export interface DepthFogLayer {
  enabled: boolean
  cameraRelative: boolean
  base: number
  height: number
  thickness: number
  falloffEnd: number
  color: Rgb
  intensity: number
}

export interface DepthFogData {
  /** The `fogg`'s layers replaced field by field by the `dwsg` (the decoded default). */
  sky: DepthFogLayer
  ground: DepthFogLayer
  /** The `fogg`'s own layers, before the `dwsg`; null when the map carries none. */
  foggSky: DepthFogLayer | null
  foggGround: DepthFogLayer | null
  /** The `fogg`'s master depth fog distance bias (+0x10), added to every path length (INFERRED). */
  distanceBias: number
  dwsgSky: boolean
  dwsgGround: boolean
  /**
   * old_height_fog_intensity, the composite's weight (it skips the table at 0). INFERRED 1: the
   * CPU fill is not on disk. Forge's Atmospheric Fog Intensity (field 33) is not taken for it:
   * every other field of that panel section feeds the composite's Bruneton term by register
   * (depth-fog.md), so field 33 is as likely `bruneton_fog_intensity`.
   */
  weight: number
  /** Forge's Atmospheric Fog Intensity (field 33) when the map carries it, for A/B (`weight = forgeIntensity`). */
  forgeIntensity: number | null
  /** The `fogg` tag's id (0 when absent). */
  fogg: number
  /**
   * Bruneton Fog Intensity (dwsg root +0x794, `levelupSky.scatteringFog`): the fog start plane
   * cuts only where it is 0 (`fogStartOf`). Null when the map exports no scattering fog (taken as
   * 0, INFERRED).
   */
  brunetonIntensity: number | null
}

/**
 * fogStartOf: the distance |bias| of the game's fog start plane, 0 for none (Library
 * look-fog-sky.md, CONFIRMED): the plane exists only when the fog distance bias (dwsg +0x77C) is
 * negative AND Bruneton Fog Intensity (dwsg +0x794) is 0. That is 17 native maps (Recharge -10);
 * btb_engine (+200) and the 13 Bruneton > 0 maps (every Forge canvas) have no cut.
 */
export function fogStartOf(distanceBias: number, brunetonIntensity: number | null): number {
  return distanceBias < 0 && (brunetonIntensity ?? 0) === 0 ? -distanceBias : 0
}

/**
 * fogStartDepth: the view depth of the start plane for a camera with half-FOV tangents (tx, ty).
 * The game draws its fog as a depth-tested quad at the near plane (exsh 623e47d9 -> shdv 43b7977a,
 * vertex 76bc8eaf L109-114), so fog draws only where view depth >= |bias| / sqrt(1 + tx^2 + ty^2):
 * the plane meets the frustum's corner rays at |bias| (the divisor is INFERRED by the Library;
 * Recharge 7.3 u at the center at 78 deg FOV, 10 u at the corners). No blend at the cut.
 */
export function fogStartDepth(start: number, tx: number, ty: number): number {
  return start / Math.sqrt(1 + tx * tx + ty * ty)
}

/** The game's extinction per unit of layer thickness (exe 0x140557c78, Library look-fog-sky.md, CONFIRMED). */
export const EXTINCTION_PER_THICKNESS = 0.01

/**
 * extinctionOf: a layer's peak extinction per game unit from its tag thickness, as the game fills
 * the table's constants (exe 0x140557c78, CONFIRMED): below 0.0002 the thickness is softened to
 * max(2 (t - 0.0001), 0), so any thickness at or below 0.0001 is exactly 0; then k = 0.01 x t.
 * Recharge sky 0.1 -> 0.001, Aquarius ground 5 -> 0.05, Live Fire 1.25 -> 0.0125.
 */
export function extinctionOf(thickness: number): number {
  const t = thickness < 0.0002 ? Math.max(2 * (thickness - 0.0001), 0) : thickness
  return EXTINCTION_PER_THICKNESS * t
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function layerOf(v: unknown): DepthFogLayer | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const c = Array.isArray(r.color) && r.color.length === 3 && r.color.every((x) => num(x) !== null) ? (r.color as Rgb) : null
  const base = num(r.base), height = num(r.height), thickness = num(r.thickness), falloffEnd = num(r.falloffEnd), intensity = num(r.intensity)
  if (!c || base === null || height === null || thickness === null || falloffEnd === null || intensity === null) return null
  return { enabled: r.enabled === true, cameraRelative: r.cameraRelative === true, base, height, thickness, falloffEnd, color: [c[0], c[1], c[2]], intensity }
}

/** depthFogOf reads a map's depth fog from its scene extras; null when it carries none or a layer is malformed. */
export function depthFogOf(extras: unknown): DepthFogData | null {
  const e = extras as {
    levelupDepthFog?: Record<string, unknown>
    levelupForgeLighting?: { atmosphericFog?: Record<string, unknown> }
    levelupSky?: { scatteringFog?: Record<string, unknown> }
  } | null
  const f = e?.levelupDepthFog
  if (!f || typeof f !== 'object') return null
  const sky = layerOf(f.sky), ground = layerOf(f.ground)
  if (!sky || !ground) return null
  const forge = num(e?.levelupForgeLighting?.atmosphericFog?.intensity)
  return {
    sky, ground,
    foggSky: layerOf(f.foggSky), foggGround: layerOf(f.foggGround),
    distanceBias: num(f.distanceBias) ?? 0,
    dwsgSky: f.dwsgSky === true, dwsgGround: f.dwsgGround === true,
    weight: 1, forgeIntensity: forge,
    fogg: num(f.fogg) ?? 0,
    brunetonIntensity: num(e?.levelupSky?.scatteringFog?.brunetonIntensity),
  }
}

/** A layer as the table generator takes it: base, height, extinction per game unit, path cap, radiance. */
export interface FogLayerParams { base: number; height: number; density: number; cap: number; color: Rgb }

export interface FogSample { transmittance: number; inscatter: Rgb }

/** The generator's span epsilon (2006a0c2:453, 0x3F50624DE0000000). */
const SPAN_EPSILON = 0.001
/** The generator's color-weight floor (2006a0c2:533, 0x3EE4F8B580000000). */
const WEIGHT_FLOOR = 1e-5
/** Guard for a zero fog height (the shader divides by it unguarded; ours never divides by 0). */
const HEIGHT_FLOOR = 1e-6

/** saturate, with NaN to 0 as on the GPU. */
const sat = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0)

/**
 * heightFogTable: one texel of the game's fog table (2006a0c2 lines 431-560), for a camera at
 * height `cameraZ`, a surface at height `pointZ` and a path of `length` (bias included).
 */
export function heightFogTable(sky: FogLayerParams, ground: FogLayerParams, cameraZ: number, pointZ: number, length: number): FogSample {
  const zlo = Math.min(cameraZ, pointZ)
  const zhi = Math.max(cameraZ, pointZ) + SPAN_EPSILON
  const span = zhi - zlo
  const sh = Math.max(sky.height, HEIGHT_FLOOR), gh = Math.max(ground.height, HEIGHT_FLOOR)
  const groundTop = ground.base + ground.height
  // Sky (G0 color + thickness, G1 height, base, cap, bias): from the ground's top up.
  const skyLo = Math.max(zlo, groundTop)
  const skyFrac = sat((Math.min(zhi - sky.base, sky.height) - (skyLo - sky.base)) / span)
  const skyRamp = sat((sky.height - (skyLo - sky.base)) / sh)
  const skyLen = Math.min(Math.max(length * skyFrac, 0), sky.cap)
  const tSky = sat(Math.exp(-sky.density * skyRamp * skyRamp * skyLen))
  // Ground (G2 color + thickness, G3 height, base, cap).
  const groundFrac = sat((Math.min(Math.min(zhi, groundTop) - ground.base, ground.height) - (zlo - ground.base)) / span)
  const groundRamp = sat((ground.height - (zlo - ground.base)) / gh)
  const groundPath = Math.max(length * groundFrac, 0)
  const skyInGround = Math.min(groundPath, sky.cap - skyLen)
  const groundLen = Math.min(groundPath, ground.cap)
  const tGround = sat(Math.exp(-ground.density * groundRamp * groundRamp * groundLen))
  const tSkyInGround = sat(Math.exp(-sky.density * skyInGround))
  const wGround = groundRamp * groundRamp * ground.density * groundLen
  const wSky = skyInGround * sky.density
  const wSum = Math.max(WEIGHT_FLOOR, wGround + wSky)
  const tLow = tSkyInGround * tGround
  const inscatter = [0, 1, 2].map((k) => {
    const mix = (wGround * ground.color[k] + wSky * sky.color[k]) / wSum
    return sky.color[k] * (1 - tSky) + mix * (1 - tLow) * tSky
  }) as Rgb
  return { transmittance: tLow * tSky, inscatter }
}

/**
 * depthFogComposite: the composite's use of a table sample (d538346b lines 1241-1344): past
 * fog_falloff_start the fog fades out to nothing at fog_falloff_end, then the weight w =
 * old_height_fog_intensity blends it in. A start of Infinity draws no fade.
 */
export function depthFogComposite(sample: FogSample, weight: number, distance: number, falloffStart: number, falloffEnd: number): FogSample {
  let t = sample.transmittance
  let s = sample.inscatter
  if (distance > falloffStart) {
    const range = Math.max(falloffEnd - falloffStart, 1e-6)
    const f = Math.min(Math.max(distance - falloffStart, 0), range) / range
    s = s.map((c) => c * (1 - f)) as Rgb
    t = sat(f + t)
  }
  return { transmittance: 1 + weight * (t - 1), inscatter: s.map((c) => c * weight) as Rgb }
}

/**
 * layerParams: a layer as the generator takes it (Library look-fog-sky.md, CONFIRMED): extinction
 * k = `extinctionOf(thickness)`, the authored color as the radiance (Color Intensity is never
 * read on this path), falloff end as the path cap. `densityMultiplier` and `colorMultiplier` are
 * the live handle's A/B knobs, 1 by default. A camera-relative base is measured from the camera
 * (the shader adds the camera's height, INFERRED). A disabled layer has no extinction and, for the
 * ground, takes no room (the sky starts at its top), as if absent.
 */
export function layerParams(layer: DepthFogLayer, densityMultiplier: number, colorMultiplier: number): FogLayerParams {
  const color = layer.color.map((c) => c * colorMultiplier) as Rgb
  if (!layer.enabled) return { base: -1e9, height: HEIGHT_FLOOR, density: 0, cap: 0, color }
  return { base: layer.base, height: layer.height, density: Math.max(0, extinctionOf(layer.thickness) * densityMultiplier), cap: Math.max(0, layer.falloffEnd), color }
}

/**
 * tableLayers: both layers as the generator takes them. A sky falloff end of 0 takes the ground's
 * (exe 0x140557a14, CONFIRMED).
 */
export function tableLayers(sky: DepthFogLayer, ground: DepthFogLayer, skyDensity: number, groundDensity: number, colorMultiplier: number): [FogLayerParams, FogLayerParams] {
  const s = layerParams(sky, skyDensity, colorMultiplier)
  const g = layerParams(ground, groundDensity, colorMultiplier)
  if (sky.enabled && s.cap === 0) s.cap = Math.max(0, ground.falloffEnd)
  return [s, g]
}

/** The depth fog's uniforms, shared by every grafted map program and set in place. */
export const DEPTH_FOG_UNIFORMS = {
  /** (base, height, extinction per u, path cap) */
  depthFogSkyShape: { value: new THREE.Vector4(0, 1, 0, 0) },
  depthFogSkyColor: { value: new THREE.Vector3() },
  depthFogGroundShape: { value: new THREE.Vector4(-1e9, HEIGHT_FLOOR, 0, 0) },
  depthFogGroundColor: { value: new THREE.Vector3() },
  /** Camera-relative bases (sky, ground): 1 adds the camera's height. */
  depthFogRelative: { value: new THREE.Vector2() },
  /** (enabled, weight = old_height_fog_intensity, distance bias, probe haze on) */
  depthFogParams: { value: new THREE.Vector4(0, 1, 0, 1) },
  /** (fog_falloff_start, fog_falloff_end): 1e30 draws no fade. */
  depthFogFalloff: { value: new THREE.Vector2(1e30, 1e30) },
  /**
   * The fog start plane's view depth (`fogStartOf`, `fogStartDepth`), 0 for none: nearer, neither
   * the depth fog nor the volumetric (level) fog draws. Shared by reference with volumetric3d.
   */
  depthFogCut: { value: 0 },
}

/** GLSL declarations and the table function, for a fragment shader's prelude. */
export const DEPTH_FOG_PARS = `
uniform vec4 depthFogSkyShape;
uniform vec3 depthFogSkyColor;
uniform vec4 depthFogGroundShape;
uniform vec3 depthFogGroundColor;
uniform vec2 depthFogRelative;
uniform vec4 depthFogParams;
uniform vec2 depthFogFalloff;
uniform float depthFogCut;
// The game's fog table texel (2006a0c2), in closed form: rgb in-scatter, a transmittance.
vec4 depthFogTable(vec4 sky, vec3 skyColor, vec4 ground, vec3 groundColor, float camZ, float h, float len) {
  float zlo = min(camZ, h);
  float zhi = max(camZ, h) + ${SPAN_EPSILON.toFixed(3)};
  float span = zhi - zlo;
  float groundTop = ground.x + ground.y;
  float skyLo = max(zlo, groundTop);
  float skyFrac = clamp((min(zhi - sky.x, sky.y) - (skyLo - sky.x)) / span, 0.0, 1.0);
  float skyRamp = clamp((sky.y - (skyLo - sky.x)) / max(sky.y, 1e-6), 0.0, 1.0);
  float skyLen = min(max(len * skyFrac, 0.0), sky.w);
  float tSky = clamp(exp(-sky.z * skyRamp * skyRamp * skyLen), 0.0, 1.0);
  float groundFrac = clamp((min(min(zhi, groundTop) - ground.x, ground.y) - (zlo - ground.x)) / span, 0.0, 1.0);
  float groundRamp = clamp((ground.y - (zlo - ground.x)) / max(ground.y, 1e-6), 0.0, 1.0);
  float groundPath = max(len * groundFrac, 0.0);
  float skyInGround = min(groundPath, sky.w - skyLen);
  float groundLen = min(groundPath, ground.w);
  float tGround = clamp(exp(-ground.z * groundRamp * groundRamp * groundLen), 0.0, 1.0);
  float tSkyInGround = clamp(exp(-sky.z * skyInGround), 0.0, 1.0);
  float wGround = groundRamp * groundRamp * ground.z * groundLen;
  float wSky = skyInGround * sky.z;
  vec3 mixColor = (wGround * groundColor + wSky * skyColor) / max(1e-5, wGround + wSky);
  float tLow = tSkyInGround * tGround;
  return vec4(skyColor * (1.0 - tSky) + mixColor * (1.0 - tLow) * tSky, tLow * tSky);
}
`

/**
 * DEPTH_FOG_BEGIN, inside `#ifdef USE_FOG` before the level haze: extinguishes the surface and
 * keeps the in-scatter in `depthFogS` (vLevelFogPosition: the view-space position). The haze's
 * own blend then runs on the extinguished color, and DEPTH_FOG_END adds the in-scatter: out =
 * color x T_depth x T_haze + S_haze + S_depth, the game's (transmittances multiply, in-scatters add).
 */
export const DEPTH_FOG_BEGIN = `
  vec3 depthFogS = vec3(0.0);
  // The fog start plane (Library look-fog-sky.md, CONFIRMED): the game draws its fog as a quad at
  // the near plane, depth-tested against the scene, so a surface nearer in VIEW DEPTH than
  // depthFogCut (fogStartDepth, 0 = none) gets no fog of either kind, depth or volumetric, with no
  // blend. Past it the table's path is the camera-to-surface distance plus the fog distance bias
  // (2006a0c2 %52/%53, Library look-fog-sky.md "Distance bias in the table", CONFIRMED).
  bool depthFogPast = -vLevelFogPosition.z >= depthFogCut;
  if (depthFogParams.x > 0.5 && depthFogPast) {
    float depthFogDist = length(vLevelFogPosition);
    float depthFogH = cameraPosition.y + (vec4(vLevelFogPosition, 0.0) * viewMatrix).y;
    vec4 depthFogSky = depthFogSkyShape;
    depthFogSky.x += depthFogRelative.x * cameraPosition.y;
    vec4 depthFogGround = depthFogGroundShape;
    depthFogGround.x += depthFogRelative.y * cameraPosition.y;
    vec4 depthFogTab = depthFogTable(depthFogSky, depthFogSkyColor, depthFogGround, depthFogGroundColor, cameraPosition.y, depthFogH, depthFogDist + depthFogParams.z);
    if (depthFogDist > depthFogFalloff.x) {
      float depthFogRange = max(depthFogFalloff.y - depthFogFalloff.x, 1e-6);
      float depthFogFade = min(max(depthFogDist - depthFogFalloff.x, 0.0), depthFogRange) / depthFogRange;
      depthFogTab.rgb *= 1.0 - depthFogFade;
      depthFogTab.a = clamp(depthFogFade + depthFogTab.a, 0.0, 1.0);
    }
    gl_FragColor.rgb *= clamp(1.0 + depthFogParams.y * (depthFogTab.a - 1.0), 0.0, 1.0);
    depthFogS = depthFogParams.y * depthFogTab.rgb;
  }
`

export const DEPTH_FOG_END = `
  gl_FragColor.rgb += depthFogS;
`

type Source = 'dwsg' | 'fogg'

interface DepthFogSettings {
  enabled: boolean
  probeHaze: boolean
  source: Source
  weight: number | null
  skyDensity: number
  groundDensity: number
  colorMultiplier: number
  falloffStart: number
  falloffEnd: number
}

/** The defaults: the game's rule on the dwsg-replaced layers, on for every map that carries them. */
const DEFAULT_SETTINGS: DepthFogSettings = {
  enabled: true, probeHaze: true, source: 'dwsg', weight: null,
  skyDensity: 1, groundDensity: 1, colorMultiplier: 1, falloffStart: Infinity, falloffEnd: Infinity,
}
const settings: DepthFogSettings = { ...DEFAULT_SETTINGS }
let decoded: DepthFogData | null = null
/** The layers drawn: the chosen source's, with any live edits. */
let edited: { sky: DepthFogLayer; ground: DepthFogLayer; distanceBias: number } | null = null

const copyLayer = (l: DepthFogLayer): DepthFogLayer => ({ ...l, color: [...l.color] as Rgb })

function sourceLayers(data: DepthFogData, source: Source): { sky: DepthFogLayer; ground: DepthFogLayer; distanceBias: number } {
  const fogg = source === 'fogg' && data.foggSky && data.foggGround
  return { sky: copyLayer(fogg ? data.foggSky! : data.sky), ground: copyLayer(fogg ? data.foggGround! : data.ground), distanceBias: data.distanceBias }
}

const finiteOr = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback)

/** The weight drawn: a live override, else the decoded one. */
const currentWeight = (): number => settings.weight ?? decoded?.weight ?? 1

/** The drawing camera's half-FOV tangents (tx, ty); (0, 0) until `setFogStartView` runs. */
const viewTangents = { x: 0, y: 0 }

/** The fog start plane's distance |bias| for the drawn state (0: no cut). */
const currentFogStart = (): number => (edited && decoded ? fogStartOf(edited.distanceBias, decoded.brunetonIntensity) : 0)

/**
 * setFogStartView takes the drawing camera's projection (each frame, before the draws): the start
 * plane's view depth depends on its FOV and aspect (`fogStartDepth`).
 */
export function setFogStartView(projection: THREE.Matrix4): void {
  const e = projection.elements
  const tx = 1 / e[0], ty = 1 / e[5]
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return
  if (tx === viewTangents.x && ty === viewTangents.y) return
  viewTangents.x = tx
  viewTangents.y = ty
  applyFogCut()
}

function applyFogCut(): void {
  DEPTH_FOG_UNIFORMS.depthFogCut.value = fogStartDepth(currentFogStart(), viewTangents.x, viewTangents.y)
}

/** applyDepthFog writes the current state into the uniforms (no recompile). */
function applyDepthFog(): void {
  const u = DEPTH_FOG_UNIFORMS
  u.depthFogParams.value.w = settings.probeHaze ? 1 : 0
  // The start plane cuts the volumetric fog too, so it stands whether the depth fog draws or not.
  applyFogCut()
  if (!edited || !settings.enabled) {
    u.depthFogParams.value.x = 0
    return
  }
  const [sky, ground] = tableLayers(edited.sky, edited.ground, settings.skyDensity, settings.groundDensity, settings.colorMultiplier)
  u.depthFogSkyShape.value.set(sky.base, sky.height, sky.density, sky.cap)
  u.depthFogSkyColor.value.set(...sky.color)
  u.depthFogGroundShape.value.set(ground.base, ground.height, ground.density, ground.cap)
  u.depthFogGroundColor.value.set(...ground.color)
  u.depthFogRelative.value.set(edited.sky.enabled && edited.sky.cameraRelative ? 1 : 0, edited.ground.enabled && edited.ground.cameraRelative ? 1 : 0)
  u.depthFogFalloff.value.set(finiteOr(settings.falloffStart, 1e30), finiteOr(settings.falloffEnd, 1e30))
  u.depthFogParams.value.set(1, currentWeight(), edited.distanceBias, settings.probeHaze ? 1 : 0)
}

/**
 * withDepthFogOff runs `run` with the depth fog drawn as none (probe and minimap captures), by
 * its uniform only.
 */
export function withDepthFogOff<T>(run: () => T): T {
  const p = DEPTH_FOG_UNIFORMS.depthFogParams.value
  const on = p.x
  p.x = 0
  try {
    return run()
  } finally {
    p.x = on
  }
}

/** setDepthFog takes a map's depth fog (`depthFogOf`); null draws none. Live edits of the previous map's layers are dropped. */
export function setDepthFog(data: DepthFogData | null): void {
  decoded = data
  settings.weight = null
  settings.enabled = DEFAULT_SETTINGS.enabled
  edited = data ? sourceLayers(data, settings.source) : null
  installDepthFogHandle()
  applyDepthFog()
}

/** A layer view whose field writes apply at once (`__it3dDepthFog.sky.thickness = 0.2`). */
function liveLayer(which: 'sky' | 'ground'): DepthFogLayer | null {
  if (!edited) return null
  return new Proxy(edited[which], {
    set(target, key, value) {
      ;(target as unknown as Record<string | symbol, unknown>)[key] = key === 'color' && Array.isArray(value) ? [...value] : value
      applyDepthFog()
      return true
    },
  })
}

/** What the depth fog does to a horizontal sight line of `distances` (game units) at camera height `cameraZ`. */
export function depthFogAt(distances: readonly number[], cameraZ = 0): { distance: number; transmittance: number; added: Rgb }[] {
  if (!edited) return []
  const [sky, ground] = tableLayers(edited.sky, edited.ground, settings.skyDensity, settings.groundDensity, settings.colorMultiplier)
  if (edited.sky.enabled && edited.sky.cameraRelative) sky.base += cameraZ
  if (edited.ground.enabled && edited.ground.cameraRelative) ground.base += cameraZ
  // The start plane (DEPTH_FOG_BEGIN): a horizontal line through the screen center, where view
  // depth is the distance, gets no fog nearer than the plane's view depth.
  const start = DEPTH_FOG_UNIFORMS.depthFogCut.value
  // The table's path is the distance plus the fog distance bias (2006a0c2 %52/%53).
  const bias = edited.distanceBias
  return distances.map((d) => {
    if (d < start) return { distance: d, transmittance: 1, added: [0, 0, 0] as Rgb }
    const s = depthFogComposite(heightFogTable(sky, ground, cameraZ, cameraZ, d + bias), currentWeight(), d, settings.falloffStart, settings.falloffEnd)
    return { distance: d, transmittance: s.transmittance, added: s.inscatter }
  })
}

export interface DepthFogHandle {
  enabled: boolean
  /** The probe-lit level haze (and three's fallback fog) on grafted map materials. */
  probeHaze: boolean
  /** 'dwsg': the fogg's layers replaced by the dwsg (decoded default); 'fogg': the fogg's own. */
  source: Source
  /** old_height_fog_intensity; set null to go back to the decoded value. */
  weight: number | null
  /** A/B multipliers on the game's extinction and colors (1: the game's rule). */
  skyDensity: number
  groundDensity: number
  colorMultiplier: number
  falloffStart: number
  falloffEnd: number
  sky:DepthFogLayer | null
  ground: DepthFogLayer | null
  distanceBias: number
  readonly decoded: DepthFogData | null
  readonly uniforms: Record<string, number[]>
  /** Transmittance and added radiance along a horizontal line at these distances (game units). */
  at(distances?: readonly number[], cameraZ?: number): ReturnType<typeof depthFogAt>
  /** Back to the decoded values and default multipliers. */
  reset(): void
}

declare global {
  interface Window { __it3dDepthFog?: DepthFogHandle }
}

function installDepthFogHandle(): void {
  if (typeof window === 'undefined' || window.__it3dDepthFog) return
  const setting = <K extends keyof DepthFogSettings>(key: K) => ({
    get: () => settings[key],
    set: (v: DepthFogSettings[K]) => { settings[key] = v; applyDepthFog() },
    enumerable: true,
  })
  const handle = {} as DepthFogHandle
  Object.defineProperties(handle, {
    enabled: setting('enabled'),
    probeHaze: setting('probeHaze'),
    weight: { get: () => currentWeight(), set: (v: number | null) => { settings.weight = v; applyDepthFog() }, enumerable: true },
    skyDensity: setting('skyDensity'),
    groundDensity: setting('groundDensity'),
    colorMultiplier: setting('colorMultiplier'),
    falloffStart: setting('falloffStart'),
    falloffEnd: setting('falloffEnd'),
    source: {
      get: () => settings.source,
      set: (v: Source) => { settings.source = v; if (decoded) edited = sourceLayers(decoded, v); applyDepthFog() },
      enumerable: true,
    },
    sky: { get: () => liveLayer('sky'), set: (v: Partial<DepthFogLayer>) => { if (edited) Object.assign(edited.sky, v); applyDepthFog() }, enumerable: true },
    ground: { get: () => liveLayer('ground'), set: (v: Partial<DepthFogLayer>) => { if (edited) Object.assign(edited.ground, v); applyDepthFog() }, enumerable: true },
    distanceBias: { get: () => edited?.distanceBias ?? 0, set: (v: number) => { if (edited) edited.distanceBias = v; applyDepthFog() }, enumerable: true },
    decoded: { get: () => (decoded ? JSON.parse(JSON.stringify(decoded)) : null), enumerable: true },
    uniforms: {
      get: () => Object.fromEntries(Object.entries(DEPTH_FOG_UNIFORMS).map(([k, u]) => [k, typeof u.value === 'number' ? [u.value] : u.value.toArray()])),
      enumerable: true,
    },
    at: { value: (distances: readonly number[] = [5 / 3.048, 20 / 3.048, 60 / 3.048], cameraZ = 0) => depthFogAt(distances, cameraZ) },
    reset: {
      value: () => {
        Object.assign(settings, DEFAULT_SETTINGS)
        edited = decoded ? sourceLayers(decoded, settings.source) : null
        applyDepthFog()
      },
    },
  })
  window.__it3dDepthFog = handle
}
