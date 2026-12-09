// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * water3d.ts — THE GAME'S FORWARD WATER (Live Fire's canal): the material of a surface whose GLB
 * material carries `extras.eau` (himap eau.go, shader 0278b76b).
 *
 * Source: infinite-library docs/research/water-dxil.md, and the DXC dump it traced
 * (`%TEMP%\infinite-library-dxc\fogcensus\0278b76b_pixel.txt`; the line numbers below are that
 * file's). CONFIRMED there: the program has NO reflection (no reflection map sample, no Fresnel),
 * its alpha is the literal 1.0, and its color is a depth-tinted fog color composed over the scene
 * behind it, seen through screen space. So this material draws opaque, reflects nothing, and reads
 * the scene behind it from a copy taken before it draws (`WaterSnapshot`).
 *
 * THE BODY (`waterBody`; lines 4651, 5279-5299, 5391-5416, 5417-5495, re-read for this port: the
 * opacity law's field names below are the cbuffer rows as the dump loads them, row 37 =
 * fog_blend_scale / fog_blend_bias / fog_cloudiness / fog_opacity, row 38.xy = fog_opacity_blend /
 * fog_top_down_modifier; water-dxil.md §1.3 names two of them the other way round):
 *
 *   d       = max(0, depth behind - depth of the surface), along the view axis      (:899-902)
 *   t       = saturate(fog_blend_scale * d + fog_blend_bias)
 *   fog     = lerp(fog_color_btm, fog_color_top, t) * 0.5                            (the albedo)
 *   lit     = fog lit by the surface's light (here: three's diffuse light of that albedo)
 *   opacity = saturate(saturate(fog_opacity * d) ^ fog_opacity_blend + fog_top_down_modifier * N.V)
 *   scene   = the scene behind * (1 - surface_porosity); black once cloudiness * opacity >= 1
 *   tinted  = scene * lerp(1, fog, saturate(fog_opacity * saturate(fog_opacity_blend * d)))
 *   body    = lerp(tinted, lerp(scene, lit, opacity), fog_cloudiness) * saturate(1 - surface_energy_loss)
 *
 * NOT PORTED (TODO, each named in the dump but not walked or not drawable yet):
 *   - the refraction OFFSET (:4403-4508): it scales the per-pixel normal of the two scrolling normal
 *     layers, which are not drawn; on the flat geometric normal it is zero, so the scene is read
 *     straight behind the pixel (the program's own un-refracted fallback). The disocclusion guard
 *     goes with it.
 *   - the occlusion_opacity_mask green that scales d, and its red that scales the caustics (:849):
 *     taken as 1, caustics not drawn.
 *   - the vista fade (vista_fade_distance, vista_fallback_color, the global water depth texture).
 *   - foam (about 24 fields and two maps, read by the program but no formula walked: water-dxil.md
 *     §1.5) and the program's own sun specular (:5519-5552, not walked): no foam, no highlight.
 *     The two scrolling normal layers likewise.
 * All their fields and textures are in `extras.eau` for that work.
 */
import * as THREE from 'three'

import { PROBE_RENDER_ORDER } from './highlightMeter3d'

/** `extras.eau` of a water material (himap eau.go eauExtras): its fields by the DXIL's own names. */
export interface WaterInfo {
  shader?: number
  values: Record<string, number>
  vectors?: Record<string, [number, number]>
  /** Linear colors. */
  colors: Record<string, [number, number, number]>
  /** glTF texture indices by parameter name. */
  textures?: Record<string, number>
  srgb?: Record<string, boolean>
  transforms?: Record<string, [number, number, number, number]>
}

type Rgb = [number, number, number]

function isRgb(v: unknown): v is Rgb {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))
}

/** readWater: `extras.eau` when it is a readable water material (both fog colors), null otherwise. */
export function readWater(eau: unknown): WaterInfo | null {
  if (!eau || typeof eau !== 'object') return null
  const w = eau as Partial<WaterInfo>
  if (!w.colors || !w.values || typeof w.values !== 'object') return null
  if (!isRgb(w.colors.fog_color_top) || !isRgb(w.colors.fog_color_btm)) return null
  return w as WaterInfo
}

/** The fields the body reads, with 0 for any the build did not write. */
export interface WaterLaw {
  top: Rgb
  btm: Rgb
  blendScale: number
  blendBias: number
  cloudiness: number
  opacity: number
  opacityBlend: number
  topDown: number
  energyLoss: number
  porosity: number
}

export function waterLawOf(w: WaterInfo): WaterLaw {
  const v = (k: string) => (Number.isFinite(w.values[k]) ? w.values[k] : 0)
  return {
    top: w.colors.fog_color_top,
    btm: w.colors.fog_color_btm,
    blendScale: v('fog_blend_scale'),
    blendBias: v('fog_blend_bias'),
    cloudiness: v('fog_cloudiness'),
    opacity: v('fog_opacity'),
    opacityBlend: v('fog_opacity_blend'),
    topDown: v('fog_top_down_modifier'),
    energyLoss: v('surface_energy_loss'),
    porosity: v('surface_porosity'),
  }
}

const sat = (x: number) => Math.min(Math.max(x, 0), 1)
/** The program's pow, exp(log(x) * p) (:5285-5288), kept finite at x = 0. */
const powLaw = (x: number, p: number) => Math.exp(Math.log(Math.max(x, 1e-30)) * p)

/** waterFog: the albedo at water depth `d` (lerp(btm, top, t) * 0.5). */
export function waterFog(law: WaterLaw, d: number): Rgb {
  const t = sat(law.blendScale * d + law.blendBias)
  return [0, 1, 2].map((i) => (law.btm[i] + (law.top[i] - law.btm[i]) * t) * 0.5) as Rgb
}

/**
 * waterBody: the water's color (see the file header): `scene` the scene behind, `lit` the fog
 * albedo lit, `d` the water depth, `nDotV` the cosine to the eye. The shader below computes the
 * same; this is its reference.
 */
export function waterBody(law: WaterLaw, scene: Rgb, lit: Rgb, d: number, nDotV: number): Rgb {
  const fog = waterFog(law, d)
  const opacity = sat(powLaw(sat(law.opacity * d), law.opacityBlend) + law.topDown * sat(nDotV))
  const behind = law.cloudiness * opacity >= 1 ? [0, 0, 0] : scene.map((c) => c * (1 - law.porosity))
  const k = sat(law.opacity * sat(law.opacityBlend * d))
  const keep = sat(1 - law.energyLoss)
  return [0, 1, 2].map((i) => {
    const tinted = behind[i] * (1 + (fog[i] - 1) * k)
    const covered = behind[i] + (lit[i] - behind[i]) * opacity
    return (tinted + (covered - tinted) * law.cloudiness) * keep
  }) as Rgb
}

/** The depth a pixel takes when no copy of the scene behind it was taken this render: deep water. */
export const WATER_NO_SNAPSHOT_DEPTH = 1e4

const WATER_PARS = /* glsl */ `
uniform sampler2D uWaterScene;
uniform sampler2D uWaterDepth;
uniform float uWaterSnap;
uniform vec3 uWaterCam;
uniform vec3 uWaterTop;
uniform vec3 uWaterBtm;
uniform vec4 uWaterLaw;
uniform vec4 uWaterLaw2;
float waterThickness() {
  if (uWaterSnap < 0.5) return ${WATER_NO_SNAPSHOT_DEPTH.toFixed(1)};
  float z = texelFetch(uWaterDepth, ivec2(gl_FragCoord.xy), 0).r;
  float behind = uWaterCam.z > 0.5 ? -orthographicDepthToViewZ(z, uWaterCam.x, uWaterCam.y) : -perspectiveDepthToViewZ(z, uWaterCam.x, uWaterCam.y);
  return max(0.0, behind - vViewPosition.z);
}
vec3 waterFogOf(float d) {
  float t = clamp(uWaterLaw.x * d + uWaterLaw.y, 0.0, 1.0);
  return mix(uWaterBtm, uWaterTop, t) * 0.5;
}
vec3 waterBodyOf(vec3 scene, vec3 fog, vec3 lit, float d, float nDotV) {
  float opacity = clamp(exp(log(max(clamp(uWaterLaw.w * d, 0.0, 1.0), 1e-30)) * uWaterLaw2.x) + uWaterLaw2.y * clamp(nDotV, 0.0, 1.0), 0.0, 1.0);
  vec3 behind = uWaterLaw.z * opacity >= 1.0 ? vec3(0.0) : scene * (1.0 - uWaterLaw2.w);
  float k = clamp(uWaterLaw.w * clamp(uWaterLaw2.x * d, 0.0, 1.0), 0.0, 1.0);
  vec3 tinted = behind * mix(vec3(1.0), fog, k);
  vec3 covered = mix(behind, lit, opacity);
  return mix(tinted, covered, uWaterLaw.z) * clamp(1.0 - uWaterLaw2.z, 0.0, 1.0);
}
`

const WATER_ALBEDO = /* glsl */ `
float waterD = waterThickness();
vec3 waterFog = waterFogOf(waterD);
diffuseColor.rgb = waterFog;
`

// The lit albedo is three's diffuse light; its specular (the probes' and level cubes' reflection,
// the sun's highlight) is left out: the program reflects nothing, and its own highlight is not ported.
const WATER_COMPOSE = /* glsl */ `
{
  vec3 waterScene = uWaterSnap > 0.5 ? texelFetch(uWaterScene, ivec2(gl_FragCoord.xy), 0).rgb : vec3(0.0);
  float waterNdotV = dot(normal, normalize(vViewPosition));
  outgoingLight = waterBodyOf(waterScene, waterFog, totalDiffuse + totalEmissiveRadiance, waterD, waterNdotV);
}
`

/** The anchors the water graft needs in three's physical fragment program (r170). */
const ANCHORS = ['void main() {', '#include <color_fragment>', '#include <opaque_fragment>'] as const

let graftWarningShown = false

/** graftWater: the fragment program with the water body grafted in, null when an anchor is missing. */
export function graftWater(fragment: string): string | null {
  if (!ANCHORS.every((a) => fragment.includes(a))) return null
  return fragment
    .replace('void main() {', `${WATER_PARS}\nvoid main() {`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${WATER_ALBEDO}`)
    .replace('#include <opaque_fragment>', `${WATER_COMPOSE}\n#include <opaque_fragment>`)
}

/** The program key of every water material (one program, the law in uniforms). */
export const WATER_TOKEN = 'water-v1'

/**
 * waterMaterial: the view's material of a water surface: lit like the map (the build's baked light,
 * the sun and the probes reach it as any standard material), opaque, drawn after the opaque
 * surfaces (`transparent`, no blending, depth written) so the scene behind it is in the snapshot.
 * Its metalness is 0 and its roughness the water's own (`water_roughness`); its specular is dropped
 * in the program.
 */
export function waterMaterial(info: WaterInfo, snapshot: WaterSnapshot = sharedWaterSnapshot()): THREE.MeshStandardMaterial {
  const law = waterLawOf(info)
  const roughness = Number.isFinite(info.values.water_roughness) ? sat(info.values.water_roughness) : 1
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness, metalness: 0, side: THREE.DoubleSide,
    transparent: true, blending: THREE.NoBlending, depthWrite: true, depthTest: true,
  })
  m.name = 'water'
  m.userData.water = true
  const uniforms = {
    uWaterTop: { value: new THREE.Vector3(...law.top) },
    uWaterBtm: { value: new THREE.Vector3(...law.btm) },
    uWaterLaw: { value: new THREE.Vector4(law.blendScale, law.blendBias, law.cloudiness, law.opacity) },
    uWaterLaw2: { value: new THREE.Vector4(law.opacityBlend, law.topDown, law.energyLoss, law.porosity) },
  }
  m.onBeforeCompile = (shader) => {
    const grafted = graftWater(shader.fragmentShader)
    if (!grafted) {
      if (import.meta.env.DEV) throw new Error('[water] the physical fragment program lost an anchor; the water cannot be drawn')
      if (!graftWarningShown) { graftWarningShown = true; console.warn('[water] the physical fragment program lost an anchor; water draws its flat stand-in') }
      return
    }
    shader.fragmentShader = grafted
    Object.assign(shader.uniforms, uniforms, snapshot.uniforms)
  }
  m.customProgramCacheKey = () => WATER_TOKEN
  // Its flat color (glTF base color) for a program that cannot take the graft.
  m.color.setRGB(...waterFog(law, WATER_NO_SNAPSHOT_DEPTH), THREE.LinearSRGBColorSpace)
  return m
}

type Target = THREE.WebGLRenderTarget & { isWebGLCubeRenderTarget?: boolean; isWebGL3DRenderTarget?: boolean; isWebGLArrayRenderTarget?: boolean }

/** snapshotable: a render target whose color and depth the snapshot can copy as they are (2D, one sample, a depth texture). */
export function snapshotable(target: Target | null, face: number, mip: number): target is Target & { depthTexture: THREE.DepthTexture } {
  if (!target || target.isWebGLCubeRenderTarget || target.isWebGL3DRenderTarget || target.isWebGLArrayRenderTarget) return false
  if (!target.depthTexture || (target.samples ?? 0) > 0 || target.textures.length !== 1) return false
  return face === 0 && mip === 0
}

/**
 * WaterSnapshot — a copy of the scene's color and depth, taken once the opaque surfaces are drawn
 * and before any transparent one (`makeWaterProbe`), that every water material reads: its scene
 * behind and its depth. A render into anything else (an environment cube, a target without depth)
 * turns it off for that render; the water then draws as deep water.
 */
export class WaterSnapshot {
  readonly uniforms = {
    uWaterScene: { value: null as THREE.Texture | null },
    uWaterDepth: { value: null as THREE.Texture | null },
    uWaterSnap: { value: 0 },
    uWaterCam: { value: new THREE.Vector3(0.1, 1000, 0) },
  }
  private target: THREE.WebGLRenderTarget | null = null
  private users = 0
  /** The render the last capture ran in (`renderer.info.render.frame`, one per `render()` call). */
  private lastRenderer: THREE.WebGLRenderer | null = null
  private lastRender = -1

  /**
   * capture copies the target the renderer draws into now (see the class comment), once per
   * render: several probes share the snapshot (a map with water and a match with hill walls,
   * `zoneWall3d`), and three runs each probe's hook in the same render, where a second copy would
   * only repeat the first. three 0.170 counts one `info.render.frame` per `render()` call.
   */
  capture(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    const render = (renderer as { info?: { render?: { frame?: number } } }).info?.render?.frame
    if (typeof render === 'number') {
      if (renderer === this.lastRenderer && render === this.lastRender) return
      this.lastRenderer = renderer
      this.lastRender = render
    }
    this.uniforms.uWaterSnap.value = 0
    const src = renderer.getRenderTarget() as Target | null
    if (!snapshotable(src, renderer.getActiveCubeFace(), renderer.getActiveMipmapLevel())) return
    const cam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera
    if (!(cam as THREE.PerspectiveCamera).isPerspectiveCamera && !(cam as THREE.OrthographicCamera).isOrthographicCamera) return
    const gl = renderer.getContext()
    if (!(gl instanceof WebGL2RenderingContext)) return
    const { width, height } = src
    let snap = this.target
    const depth = src.depthTexture
    if (!snap || snap.width !== width || snap.height !== height || snap.texture.type !== src.texture.type
      || snap.depthTexture?.type !== depth.type || snap.depthTexture?.format !== depth.format) {
      snap?.dispose()
      const d = new THREE.DepthTexture(width, height, depth.type, undefined, undefined, undefined, THREE.NearestFilter, THREE.NearestFilter, undefined, depth.format)
      snap = new THREE.WebGLRenderTarget(width, height, {
        type: src.texture.type, format: src.texture.format, depthBuffer: true, stencilBuffer: src.stencilBuffer, depthTexture: d,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
      })
      this.target = snap
      this.uniforms.uWaterScene.value = snap.texture
      this.uniforms.uWaterDepth.value = d
    }
    const props = renderer.properties as unknown as { get(o: object): { __webglFramebuffer?: WebGLFramebuffer } }
    if (props.get(snap).__webglFramebuffer === undefined) {
      // three allocates a target's framebuffer the first time it is bound; the scene's target is
      // bound back at once, as it was (three supports a target switch inside onBeforeRender).
      renderer.setRenderTarget(snap)
      renderer.setRenderTarget(src, 0, 0)
    }
    const from = props.get(src).__webglFramebuffer
    const to = props.get(snap).__webglFramebuffer
    if (!from || !to) return
    const scissor = renderer.getScissorTest()
    if (scissor) renderer.setScissorTest(false)
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, from)
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to)
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, from)
    if (scissor) renderer.setScissorTest(true)
    const ortho = (cam as THREE.OrthographicCamera).isOrthographicCamera === true
    this.uniforms.uWaterCam.value.set(cam.near, cam.far, ortho ? 1 : 0)
    this.uniforms.uWaterSnap.value = 1
  }

  /** retain / release: a probe holds the snapshot; the copy is freed when no probe does. */
  retain(): void {
    this.users++
  }

  release(): void {
    this.users = Math.max(0, this.users - 1)
    if (this.users > 0) return
    this.target?.dispose()
    this.target = null
    this.lastRenderer = null
    this.lastRender = -1
    this.uniforms.uWaterScene.value = null
    this.uniforms.uWaterDepth.value = null
    this.uniforms.uWaterSnap.value = 0
  }
}

let shared: WaterSnapshot | null = null
/** The view's one snapshot, shared by every water material. */
export function sharedWaterSnapshot(): WaterSnapshot {
  return (shared ??= new WaterSnapshot())
}

/** The probe's name (census, inspector). */
export const WATER_PROBE_NAME = 'water-snapshot-probe'

/**
 * makeWaterProbe: a mesh that draws nothing and takes the snapshot, placed in a model that has
 * water. It is transparent with the render order just after the highlight meter's probe: three
 * draws its opaque list, then its transparent list by render order, so its `onBeforeRender` runs
 * once the opaque scene is in the target and before any transparent surface. It writes depth in
 * name only (its depth test is off, so nothing is written), which keeps the after-occlusion walk
 * (`afterAoLayer3d`, transparent and no depth write) from moving it off the scene pass. Never
 * culled, never picked, never in a bound (an empty box). Releasing its geometry releases its hold
 * on the snapshot.
 */
export function makeWaterProbe(snapshot: WaterSnapshot = sharedWaterSnapshot()): THREE.Mesh {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3))
  geometry.boundingBox = new THREE.Box3()
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0)
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: true, colorWrite: false })
  const probe = new THREE.Mesh(geometry, material)
  probe.name = WATER_PROBE_NAME
  probe.frustumCulled = false
  probe.castShadow = false
  probe.receiveShadow = false
  probe.renderOrder = PROBE_RENDER_ORDER + 1
  probe.matrixAutoUpdate = false
  probe.raycast = () => {}
  probe.onBeforeRender = (renderer, _scene, camera) => snapshot.capture(renderer, camera)
  snapshot.retain()
  geometry.addEventListener('dispose', () => {
    material.dispose()
    snapshot.release()
  })
  return probe
}
