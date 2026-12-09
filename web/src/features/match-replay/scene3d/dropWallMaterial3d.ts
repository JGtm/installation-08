// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * dropWallMaterial3d.ts — THE DEPLOYED DROP WALL'S SHIELD, read from the weapon library index's
 * `drop_wall` field (Go `weapons.DropWall`, `internal/weapons/dropwall.go`): `bloc 91625e05`'s model
 * (`attach-91625e05.glb`, mode e9126718) drawn with `mat 7f25ce10`'s pixel program (`shdv
 * ba125350`). The GLSL is the Library's port (P:\software\infinite-library\internal\viewer\web\
 * dropwall.js, commit 84c351c0, traced from `ba125350_0e8685a3_pixel.txt`), carried over line for
 * line; only the transition phase is driven here, from the film's deploy and removal.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

import { IndexField, libraryTexture, type FetchJson } from './indexField3d'
import { fetchMesh } from './meshFetch'

export const DROPWALL_TEXTURE_ROLES = [
  'base_background_texture',
  'base_outline_texture',
  'base_pattern_texture',
  'detail_background_mask_texture',
  'detail_background_erode_texture',
  'detail_background_gradient_texture',
  'damage_pattern_texture',
  'damage_map_texture',
  'damage_mask_gradient_texture',
  'distortion_noise_1_texture',
  'distortion_noise_2_texture',
] as const
export type DropWallRole = (typeof DROPWALL_TEXTURE_ROLES)[number]

export interface DropWallTexture {
  file: string
  srgb: boolean
  /** scale.u, scale.v, offset.u, offset.v */
  transform: [number, number, number, number]
  uv: number
}

/** One time-driven UV transform component (Go `weapons.DropWallAnim`). */
export interface DropWallAnim {
  target: string
  component: number
  period: number
  wave: number
  frequency: number
  phase: number
  subMin: number
  subMax: number
  outMin: number
  outMax: number
}

export interface DropWallMaterial {
  bloc: string
  model: string
  material: string
  shader: string
  additive: boolean
  textures: Partial<Record<DropWallRole, DropWallTexture>>
  scalars: Record<string, number>
  colors: Record<string, [number, number, number]>
  anims: DropWallAnim[]
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** parseDropWall reads `drop_wall` out of the weapon library index (null: absent or malformed). */
export function parseDropWall(doc: unknown): DropWallMaterial | null {
  if (!isRecord(doc)) return null
  const g = doc.drop_wall
  if (!isRecord(g) || typeof g.model !== 'string' || !/^attach-[0-9a-f]{8}$/.test(g.model)) return null
  return parseShieldParams(g) as DropWallMaterial | null
}

/** A shield material's parameter set alone (Go `weapons.DropWall` without its model). */
export type ShieldMaterial = Omit<DropWallMaterial, 'bloc' | 'model'>

/** parseShieldParams checks one shield parameter set (null: malformed). */
export function parseShieldParams(g: unknown): ShieldMaterial | null {
  if (!isRecord(g)) return null
  if (!isRecord(g.textures) || !isRecord(g.scalars) || !isRecord(g.colors) || !Array.isArray(g.anims)) return null
  for (const t of Object.values(g.textures)) {
    if (!isRecord(t) || typeof t.file !== 'string' || typeof t.srgb !== 'boolean' || !Array.isArray(t.transform) || t.transform.length !== 4) return null
  }
  return g as unknown as ShieldMaterial
}

const texUniform = (role: string) => `uDw_${role}`
const xfUniform = (role: string) => `uDwT_${role}`

const DROPWALL_VERTEX = /* glsl */ `
#ifdef DROPWALL_HAS_UV1
attribute vec2 uv1;
#endif
varying vec2 vDwUv0;
varying vec2 vDwUv1;
void main() {
  vDwUv0 = uv;
  #ifdef DROPWALL_HAS_UV1
  vDwUv1 = uv1;
  #else
  vDwUv1 = uv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

// DROPWALL_FRAGMENT: the Library's transcription of `ba125350_0e8685a3_pixel.txt` (dropwall.js).
const DROPWALL_FRAGMENT = /* glsl */ `
${DROPWALL_TEXTURE_ROLES.map((r) => `uniform sampler2D ${texUniform(r)};`).join('\n')}
${DROPWALL_TEXTURE_ROLES.filter((r) => r !== 'damage_map_texture').map((r) => `uniform vec4 ${xfUniform(r)};`).join('\n')}

uniform float uNoonExposureMult, uMidnightExposureMult, uNoonExposure, uMidnightExposure;
uniform float uRadius, uTransitionPhase, uHardness;
uniform float uFormationPointU, uFormationPointV, uGradientPointU, uGradientScaleV;
uniform float uHeightMapStrength, uRandomInfluence, uRandomBrightness, uInnerEdgeThreshold;
uniform float uBackgroundAlpha, uBackgroundIntensity;
uniform float uBaseOutlineAlpha, uOutlineAlphaBlocking, uBaseOutlineIntensity;
uniform float uOutlineTransitionDelay, uBaseOutlineThreshold;
uniform float uPatternAlpha, uPatternIntensity, uTransitionPatternAlpha, uPatternTransitionIntensity;
uniform float uDetailBackgroundAlpha, uDetailBackgroundIntensity, uDetailBackgroundPan;
uniform float uDamageIntensity, uDamagePatternAlpha, uDamageMaskPanSpeed;
uniform float uOuterEdgeThreshold, uDistortionRandomizerSpeed;
uniform float uDistortionContribution, uDamageDistortionContribution;
uniform float uDistortion1Intensity, uDistortion2Intensity;
uniform float uShieldDegradeIntensity, uShieldDegradeSteps, uDegradeRandomizerSpeed;
uniform float uBasePatternDistortion;
uniform float uDamageMaskMinIntensity, uDamageMaskMaxIntensity, uDamageMaskOverallIntensity;
uniform vec3 uPrimaryCol, uSecondaryCol;
uniform float uTime, uExposure;

varying vec2 vDwUv0;
varying vec2 vDwUv1;

vec2 xf(vec2 uv, vec4 t) { return uv * t.xy + t.zw; }

float safeSmooth(float lo, float hi, float x) {
  float d = hi - lo;
  if (abs(d) < 1e-6) return x >= hi ? 1.0 : 0.0;
  float t = clamp((x - lo) / d, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

void main() {
  vec2 uv0 = vDwUv0;
  vec2 uv1 = vDwUv1;

  float expNorm = clamp((uExposure - 0.5) * 0.6666667, 0.0, 1.0) * 2.25 - 1.0;
  float expDen = uMidnightExposure - uNoonExposure;
  float expT = abs(expDen) > 1e-6 ? clamp((expNorm - uNoonExposure) / expDen, 0.0, 1.0) : 0.0;
  float expMult = mix(uNoonExposureMult, uMidnightExposureMult, expT);

  float dmgMapR = texture2D(${texUniform('damage_map_texture')}, uv1).r;
  float dmgClamped = clamp(mix(uDamageMaskMinIntensity, uDamageMaskMaxIntensity, dmgMapR), 0.0, 1.0);
  float dmg = uDamageMaskOverallIntensity * dmgClamped;

  float patB = texture2D(${texUniform('base_pattern_texture')}, xf(uv1, ${xfUniform('base_pattern_texture')})).b;
  float randPhase = fract(uTime * uDistortionRandomizerSpeed + patB);

  float d2 = uDistortion2Intensity * texture2D(${texUniform('distortion_noise_2_texture')}, xf(uv1, ${xfUniform('distortion_noise_2_texture')})).r;
  vec2 d1 = uDistortion1Intensity * texture2D(${texUniform('distortion_noise_1_texture')}, xf(uv0, ${xfUniform('distortion_noise_1_texture')})).rg;
  vec2 distVec = mix(d1, vec2(d2), randPhase) * randPhase;
  float distScale = uDistortionContribution + uDamageDistortionContribution * dmg;
  vec2 distOff = distVec * distScale;

  vec2 uv1PatG = uv1 + distOff * uBasePatternDistortion;
  vec2 uv1Dist = uv1 + distOff;
  float patG = texture2D(${texUniform('base_pattern_texture')}, xf(uv1PatG, ${xfUniform('base_pattern_texture')})).g;
  float patR = texture2D(${texUniform('base_pattern_texture')}, xf(uv1Dist, ${xfUniform('base_pattern_texture')})).r;
  float outlineR = texture2D(${texUniform('base_outline_texture')}, xf(uv1Dist, ${xfUniform('base_outline_texture')})).r;

  float bg = texture2D(${texUniform('base_background_texture')}, xf(uv0, ${xfUniform('base_background_texture')})).r * uBackgroundAlpha;
  float erodeR = texture2D(${texUniform('detail_background_erode_texture')}, xf(uv0, ${xfUniform('detail_background_erode_texture')})).r;
  float detMaskR = texture2D(${texUniform('detail_background_mask_texture')}, xf(uv0, ${xfUniform('detail_background_mask_texture')})).r;
  float detGradU = fract(uTime * uDetailBackgroundPan + erodeR);
  float detGradR = texture2D(${texUniform('detail_background_gradient_texture')}, xf(vec2(detGradU), ${xfUniform('detail_background_gradient_texture')})).r;
  float detailBg = detMaskR * uDetailBackgroundAlpha * detGradR;

  float degPhase = fract(uTime * uDegradeRandomizerSpeed + patB);
  float degStep = max(ceil(uShieldDegradeSteps * (1.0 - degPhase)), patB);
  float degFactor = clamp((1.0 - uShieldDegradeIntensity) + uShieldDegradeIntensity * patB * degStep, 0.0, 1.0);
  float tPhase = degFactor * uTransitionPhase;

  vec2 gradPos = vec2(uGradientPointU * uv1.x - uFormationPointU, uGradientScaleV * uv1.y - uFormationPointV);
  gradPos -= gradPos * uHeightMapStrength * patG;
  float safeRad = max(abs(uRadius), 1e-6);
  float safeHard = max(abs(1.0 - uHardness), 1e-6);
  float radial = clamp((1.0 - length(gradPos / safeRad)) / safeHard, 0.0, 1.0);
  float innerRadial = clamp(patB + 1.0 - uRandomInfluence, 0.0, 1.0) * radial;

  float sDelay = 1.0 - safeSmooth(uOutlineTransitionDelay, 1.0, uTransitionPhase);
  float outlineMask = 1.0 - safeSmooth(uBaseOutlineThreshold * radial, radial, sDelay);
  float outlineAlpha = uBaseOutlineAlpha * outlineR * outlineMask;
  float outlineTerm = outlineAlpha * uBaseOutlineIntensity;

  float invInner = 1.0 - innerRadial;
  float outerMask = safeSmooth(uOuterEdgeThreshold * invInner, invInner, tPhase);

  float innerBand = clamp(patB + 1.0 - uRandomBrightness, 0.0, 1.0);
  float innerEdge = safeSmooth(uInnerEdgeThreshold * innerRadial, innerRadial, 1.0 - tPhase) * innerBand;
  float transitionPat = innerEdge * outerMask;

  float patBlend = safeSmooth(0.35, 1.0, uTransitionPhase);
  float patAlpha = mix(uTransitionPatternAlpha, uPatternAlpha, patBlend) * patR;

  float dmgPatR = texture2D(${texUniform('damage_pattern_texture')}, xf(uv1Dist, ${xfUniform('damage_pattern_texture')})).r;
  float dmgComb = uDamagePatternAlpha * dmgPatR + patR;
  float dmgGradU = fract(uTime * uDamageMaskPanSpeed + dmg);
  float dmgGradR = texture2D(${texUniform('damage_mask_gradient_texture')}, xf(vec2(dmgGradU), ${xfUniform('damage_mask_gradient_texture')})).r;
  float dmgMask = (dmgGradR * dmgComb + outlineTerm) * dmg;
  vec3 dmgRgb = uSecondaryCol * dmgMask * uDamageIntensity;

  float blocking = clamp(outerMask + uOutlineAlphaBlocking, 0.0, 1.0);
  float primaryLuma = (
    detailBg * uDetailBackgroundIntensity +
    outlineTerm +
    patR * uPatternIntensity +
    transitionPat * uPatternTransitionIntensity +
    bg * uBackgroundIntensity
  ) * blocking;
  vec3 primaryRgb = primaryLuma * uPrimaryCol;
  vec3 finalRgb = mix(primaryRgb, dmgRgb, dmg) * expMult;

  float finalAlpha = clamp(
    (dmgMask + outlineAlpha + innerEdge + patAlpha + patBlend * (detailBg + bg)) * outerMask +
    outlineR * uOutlineAlphaBlocking,
    0.0, 1.0
  ) * expMult;

  gl_FragColor = vec4(finalRgb, clamp(finalAlpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

/** $Globals scalar name (Go dropWallScalars) -> uniform. */
const SCALAR_UNIFORMS: Record<string, string> = {
  noonExposureMult: 'uNoonExposureMult', midnightExposureMult: 'uMidnightExposureMult',
  noonExposure: 'uNoonExposure', midnightExposure: 'uMidnightExposure',
  radius: 'uRadius', hardness: 'uHardness',
  formation_point_u: 'uFormationPointU', formation_point_v: 'uFormationPointV',
  gradient_point_u: 'uGradientPointU', gradient_scale_v: 'uGradientScaleV',
  height_map_strength: 'uHeightMapStrength', random_influence: 'uRandomInfluence',
  random_brightness: 'uRandomBrightness', inner_edge_threshold: 'uInnerEdgeThreshold',
  background_alpha: 'uBackgroundAlpha', background_intensity: 'uBackgroundIntensity',
  base_outline_alpha: 'uBaseOutlineAlpha', outline_alpha_blocking: 'uOutlineAlphaBlocking',
  base_outline_intensity: 'uBaseOutlineIntensity', outline_transition_delay: 'uOutlineTransitionDelay',
  base_outline_threshold: 'uBaseOutlineThreshold',
  pattern_alpha: 'uPatternAlpha', pattern_intensity: 'uPatternIntensity',
  transition_pattern_alpha: 'uTransitionPatternAlpha', pattern_transition_intensity: 'uPatternTransitionIntensity',
  detail_background_alpha: 'uDetailBackgroundAlpha', detail_background_intensity: 'uDetailBackgroundIntensity',
  detail_background_pan: 'uDetailBackgroundPan',
  damage_intensity: 'uDamageIntensity', damage_pattern_alpha: 'uDamagePatternAlpha',
  damage_mask_pan_speed: 'uDamageMaskPanSpeed', outer_edge_threshold: 'uOuterEdgeThreshold',
  distortion_randomizer_speed: 'uDistortionRandomizerSpeed', distortion_contribution: 'uDistortionContribution',
  damage_distortion_contribution: 'uDamageDistortionContribution', distortion_1_intensity: 'uDistortion1Intensity',
  distortion_2_intensity: 'uDistortion2Intensity', shield_degrade_intensity: 'uShieldDegradeIntensity',
  shield_degrade_steps: 'uShieldDegradeSteps', degrade_randomizer_speed: 'uDegradeRandomizerSpeed',
  base_pattern_distortion: 'uBasePatternDistortion',
  damageMaskMinIntensity: 'uDamageMaskMinIntensity', damageMaskMaxIntensity: 'uDamageMaskMaxIntensity',
  damageMaskOverallIntensity: 'uDamageMaskOverallIntensity',
}

/** dropWallAnimValue — one UV scroll's value at scene time `t` (s): the Library's `dropWallTick`, time divided by the function's input period (himap's ParametreAnime convention). */
export function dropWallAnimValue(a: DropWallAnim, t: number): number {
  const time = a.period > 0 ? t / a.period : t
  const freq = a.frequency > 0 ? a.frequency : 1
  const f = (((time * freq + a.phase) % 1) + 1) % 1
  const span = Math.max(a.subMax - a.subMin, 1e-6)
  const unit = Math.min(Math.max((f - a.subMin) / span, 0), 1)
  return a.outMin + (a.outMax - a.outMin) * unit
}

function blackTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  t.needsUpdate = true
  return t
}

/** A shield ready to draw: its parameters and its loaded textures. */
export interface ShieldLook {
  mat: ShieldMaterial
  textures: Partial<Record<DropWallRole, THREE.Texture>>
  black: THREE.Texture
}

/** The wall ready to draw: its model's geometries (with TEXCOORD_1) and its shield parameters and textures. */
export interface DropWallLook extends ShieldLook {
  mat: DropWallMaterial
  geometries: THREE.BufferGeometry[]
}

/**
 * shieldTextures loads a shield's textures from the library folder `base` (`<base>/<file>`); every
 * texture made, the black stand-in included, is pushed to `owned` for the caller to dispose.
 */
export function shieldTextures(mat: ShieldMaterial, base: string, owned: THREE.Texture[]): Omit<ShieldLook, 'mat'> {
  const textures: Partial<Record<DropWallRole, THREE.Texture>> = {}
  for (const role of DROPWALL_TEXTURE_ROLES) {
    const t = mat.textures[role]
    if (!t) continue
    const tex = libraryTexture(`${base}/${t.file}`, (err) => console.warn('replay 3D: shield texture unavailable', t.file, err))
    tex.flipY = false
    tex.colorSpace = t.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    textures[role] = tex
    owned.push(tex)
  }
  const black = blackTexture()
  owned.push(black)
  return { textures, black }
}

/**
 * dropWallShader — one shield's material: the shield program with the look's textures and
 * $Globals, at `transitionPhase` (default 0, unformed: the drop wall's rest) until
 * `updateDropWall` drives it.
 */
export function dropWallShader(look: ShieldLook, hasUv1: boolean, transitionPhase = 0): THREE.ShaderMaterial {
  const { mat } = look
  const u: Record<string, THREE.IUniform> = { uTransitionPhase: { value: transitionPhase }, uTime: { value: 0 }, uExposure: { value: 1 } }
  for (const [name, uniform] of Object.entries(SCALAR_UNIFORMS)) u[uniform] = { value: mat.scalars[name] ?? 0 }
  const col = (name: string) => new THREE.Vector3(...(mat.colors[name] ?? [0, 0, 0]))
  u.uPrimaryCol = { value: col('primary_col') }
  u.uSecondaryCol = { value: col('secondary_col') }
  for (const role of DROPWALL_TEXTURE_ROLES) {
    u[texUniform(role)] = { value: look.textures[role] ?? look.black }
    if (role !== 'damage_map_texture') u[xfUniform(role)] = { value: new THREE.Vector4(...(mat.textures[role]?.transform ?? [1, 1, 0, 0])) }
  }
  return new THREE.ShaderMaterial({
    name: `dropwall_${mat.material}`,
    vertexShader: DROPWALL_VERTEX,
    fragmentShader: DROPWALL_FRAGMENT,
    uniforms: u,
    defines: hasUv1 ? { DROPWALL_HAS_UV1: 1 } : {},
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    // blend 9, add_src_times_srcalpha: SRC_ALPHA, ONE.
    blending: mat.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
  })
}

/** updateDropWall — the clock (UV scrolls, distortion) and the wall's own transition phase in [0, 1]. */
export function updateDropWall(m: THREE.ShaderMaterial, look: ShieldLook, t: number, transitionPhase: number): void {
  m.uniforms.uTime.value = t
  m.uniforms.uTransitionPhase.value = transitionPhase
  for (const a of look.mat.anims) {
    const xf = m.uniforms[xfUniform(a.target)]?.value as THREE.Vector4 | undefined
    if (!xf || a.component < 0 || a.component > 3) continue
    xf.setComponent(a.component, dropWallAnimValue(a, t))
  }
}

/** The library's drop wall: its index entry, its textures and its model, read and loaded once. */
export class DropWallAssets {
  private readonly field: IndexField<DropWallMaterial>
  private readonly base: string
  private readonly abort = new AbortController()
  private look: Promise<DropWallLook | null> | null = null
  private owned: { textures: THREE.Texture[]; geometries: THREE.BufferGeometry[] } = { textures: [], geometries: [] }

  constructor(base: string, fetchJson?: FetchJson) {
    this.base = base
    this.field = new IndexField(base, parseDropWall, fetchJson)
  }

  /** read: the wall's look once the index entry and its model are read (null when the library has none). */
  read(): Promise<DropWallLook | null> {
    this.look ??= this.load().catch((err: unknown) => {
      if (!this.abort.signal.aborted) console.warn('replay 3D: drop wall unavailable', err)
      return null
    })
    return this.look
  }

  private async load(): Promise<DropWallLook | null> {
    const mat = await this.field.read()
    if (!mat) return null
    const buffer = await fetchMesh(`${this.base}/${mat.model}.glb`, () => {}, this.abort.signal)
    const gltf = await new GLTFLoader().parseAsync(buffer, '')
    const geometries: THREE.BufferGeometry[] = []
    gltf.scene.updateMatrixWorld(true)
    gltf.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld)
      geometries.push(g)
      o.geometry.dispose()
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        for (const v of Object.values(m as object)) if (v instanceof THREE.Texture) v.dispose()
        ;(m as THREE.Material).dispose()
      }
    })
    const { textures, black } = shieldTextures(mat, this.base, this.owned.textures)
    this.owned.geometries.push(...geometries)
    return { mat, geometries, textures, black }
  }

  dispose(): void {
    this.abort.abort()
    this.field.dispose()
    for (const t of this.owned.textures) t.dispose()
    for (const g of this.owned.geometries) g.dispose()
    this.owned = { textures: [], geometries: [] }
    this.look = null
  }
}

/**
 * drawShieldMaterials — a vehicle model's energy-shield faces (the Shade Turret's plates, `mat
 * 80cf223c` and `cb5263ec` on `shdv fdae8e4d`), drawn with the shield program from the GLB's
 * `extras.shieldMaterials` (Go `weapons/vehicle_shields.go`) instead of the GLB's stand-in
 * color. Runs when the model is loaded, so the warm-up compiles the program with the model.
 *
 * transition_phase is held at 1, fully formed: the game drives it from the object function
 * 49270d9e (StringID guess "isactive", INFERRED) through a 0..1 identity value function (libtool
 * material cb5263ec -shader, fn6), and a placed turret's shield shows formed in game (INFERRED);
 * the film carries no such object function to read. The UV scrolls run on the page clock (each
 * shared material ticks once per draw, `onBeforeRender`). Answers the textures made, for the
 * caller to dispose.
 */
export function drawShieldMaterials(scene: THREE.Object3D, shields: unknown, base: string): THREE.Texture[] {
  const owned: THREE.Texture[] = []
  if (!isRecord(shields)) return owned
  const made = new Map<string, { look: ShieldLook; uv1: THREE.ShaderMaterial | null; uv0: THREE.ShaderMaterial | null }>()
  const materialFor = (id: string, hasUv1: boolean): THREE.ShaderMaterial | null => {
    let entry = made.get(id)
    if (!entry) {
      const mat = parseShieldParams(shields[id])
      if (!mat) return null
      entry = { look: { mat, ...shieldTextures(mat, base, owned) }, uv1: null, uv0: null }
      made.set(id, entry)
    }
    const slot = hasUv1 ? 'uv1' : 'uv0'
    let m = entry[slot]
    if (!m) {
      const look = entry.look
      const sm = dropWallShader(look, hasUv1, 1)
      sm.onBeforeRender = () => updateDropWall(sm, look, performance.now() / 1000, 1)
      m = entry[slot] = sm
    }
    return m
  }
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const swap = (m: THREE.Material): THREE.Material => {
      const id = /^mat_([0-9a-f]{8})$/.exec(m.name)?.[1]
      if (!id || !(id in shields)) return m
      const sm = materialFor(id, (o.geometry as THREE.BufferGeometry).getAttribute('uv1') !== undefined)
      if (!sm) return m
      for (const v of Object.values(m as object)) if (v instanceof THREE.Texture) v.dispose()
      m.dispose()
      o.castShadow = false
      return sm
    }
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material as THREE.Material)
  })
  return owned
}
