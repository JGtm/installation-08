// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * itemOutline3d.ts — THE PICKUP OUTLINE ON A PAD ITEM, in two looks. An object's outline comes
 * from its `Tracking Info` entry of ping type 1 (flags 0xf, "immediate response"): its `outline
 * override` (+0x50) names an `ostd`, and an entry with none takes the blue look.
 * - Blue (`standard`): `ostd` 229d13f3 and its copies 2c8e2be6, 844486ce, c9934466. Most
 *   weapons (the BR75 2b1824d5 names none) and the equipment without an override.
 * - Gold (`power`): `ostd` c778df48. A raw sweep of every `weap` and `eqip` (libtool `tag <id>
 *   -grep "outline override"`, 2026-12-02) finds it named by exactly the power pad items: S7
 *   Sniper (00008594, 0a1992bc), Energy Sword, Gravity Hammer, Skewer, Cindershot, M41 SPNKr, Fuel
 *   Rod SPNKr (and the Mutilator), plus the Overshield (b781197a) and Active Camo (e7be9f5c)
 *   power-ups. That set is `POWER_PAD_KEYS` (`weaponPadFamilies`), so the pad's scale decides the look.
 *
 * THE GAME'S RESOLVE (`shbc b928f0b9`, infinite-library SOLVED.md "Player outlines: the `ostd`
 * style tag and the resolve math"; the listing's lines 730-1094 read again 2026-12-06). Per pixel
 * `s` px past the silhouette (outside: its distance to the nearest covered pixel, less one):
 *  - width `w = min(weight x height / 1080, 6)`; drawn where `s <= w`;
 *  - alpha `a = opacity x (1 - s / w)` (x `w` when `w < 1`) x the occlusion factor x the distance
 *    fade `lerp(fadeEndValue, 1, sat((fadeEnd - depth) / (fadeEnd - fadeStart)))`. Not saturated:
 *    the blue style's opacity 4 makes its inner ring 4 (listing 840, 1024-1031);
 *  - output `C a + scene sat(1 - a (1 - additiveness))`, `C` = color x intensity, linear (1034-1043),
 *    written into the scene color (the kernel also writes the velocity target, and the header carries
 *    the TAA biases), so TAA, bloom and the tone map all come after it. Here: into the scene pass's
 *    HDR target, which exposure, TAA, bloom and the tone map follow (`postFx3d`).
 * The glow is the HDR value: blue's inner ring is color x 16, which the bloom spreads; gold's is
 * color x 1.2 at alpha 1, a thin line that does not bloom much. Both in the game's exposed units: the
 * hull divides by the view's exposure, which the output applies after (`outlineColorScale`).
 *
 * A SILHOUETTE, not every edge: each mesh is drawn again (back faces) as one hull per ring of the
 * line, ring k widened k + 1 px along its screen-space normal and taking the ring's alpha, after
 * the items and only outside marked pixels. The item's meshes mark the stencil (`PICKUP_STENCIL`);
 * each ring marks what it draws too, so a pixel is composited once, by the innermost ring reaching
 * it (rings draw inner first, by render order). The hull keeps its own depth and the depth test, so
 * what stands in front of the item hides its outline: both styles' occlusion mode 1 with fade
 * multiplier 0 and a fade range of 0.03 to 0.04 u, a line hidden as soon as it is behind. A
 * see-through part (glass) takes no hull; a stencil-only copy marks its pixels in the scene pass,
 * since the glass itself draws in the later after-occlusion pass.
 *
 * Not drawn: the inline (blue's 0.05 px, gold's 0), the fade in and out, the pattern textures
 * (`ocPerTextureParams`, engine-filled). Neither style thins (blue thins from 500 u, gold's end
 * value is 1). The distance fade reads the hull fragment's view depth, not the seed object's.
 */
import * as THREE from 'three'

import { distanceRamp, weightPx } from './outline3d'

/** The two outline looks a pad item takes: `standard` (blue) or `power` (gold). */
export type PickupOutlineTier = 'standard' | 'power'

/**
 * One outline type (`ostd` root, Z-15 `ostd.xml` offsets, values read with libtool `tag`):
 * color +0x24 (linear), opacity +0x30, additiveness +0x34, intensity +0x38, outline weight +0x3c
 * (pixels at 1080 lines), distance fade start/end/end value +0x44/+0x48/+0x4c (world units).
 */
export interface PickupOutlineStyle {
  color: readonly [number, number, number]
  opacity: number
  additiveness: number
  intensity: number
  weight: number
  fadeStart: number
  fadeEnd: number
  fadeEndValue: number
}

/** The outline types, by tier: `ostd` 229d13f3 (blue) and c778df48 (gold). */
export const PICKUP_OUTLINE_STYLES: Readonly<Record<PickupOutlineTier, PickupOutlineStyle>> = {
  standard: { color: [0.5752034, 0.7608336, 0.8478432], opacity: 4, additiveness: 0.2, intensity: 4, weight: 2, fadeStart: 3, fadeEnd: 4, fadeEndValue: 0 },
  power: { color: [0.6375969, 0.462077, 0.1878208], opacity: 1, additiveness: 0.2, intensity: 1.2, weight: 1.5, fadeStart: 0, fadeEnd: 20, fadeEndValue: 0.2 },
}
/** The stencil value an outlined item's pixels carry; its hull draws where the stencil differs. */
export const PICKUP_STENCIL = 1
/** The hulls draw after every opaque item (three sorts opaque objects by render order first); ring k at this + k. */
const HULL_RENDER_ORDER = 1
/** The drawing buffer's height the ring count is sized for when no screen is known. */
const FALLBACK_HEIGHT = 2160

/**
 * ringAlpha: the resolve's alpha for ring `ring` (its pixels `s = ring` px past the silhouette) of
 * style `style` on a target `heightPx` tall, the item `depth` u from the camera. 0 past the width.
 */
export function ringAlpha(style: PickupOutlineStyle, ring: number, heightPx: number, depth: number): number {
  const w = weightPx(style.weight, heightPx)
  if (w <= 1e-6 || ring >= w) return 0
  const a = style.opacity * (1 - ring / w) * (w < 1 ? w : 1)
  return a * distanceRamp(depth, style.fadeStart, style.fadeEnd, style.fadeEndValue)
}

/**
 * composite: the resolve's output for a scene color `scene` under alpha `a` of `style` (one channel):
 * `color x intensity x a + scene x sat(1 - a (1 - additiveness))`. The hull's blend does the same
 * (source ONE, destination ONE_MINUS_SRC_ALPHA, alpha `min(a (1 - additiveness), 1)`).
 */
export function composite(style: PickupOutlineStyle, channel: 0 | 1 | 2, a: number, scene: number): number {
  return style.color[channel] * style.intensity * a + scene * Math.min(1, Math.max(0, 1 - a * (1 - style.additiveness)))
}

/** ringCount: the rings `style` draws at most on a target `heightPx` tall (one per whole pixel of its width). */
export function ringCount(style: PickupOutlineStyle, heightPx: number): number {
  return Math.max(1, Math.ceil(weightPx(style.weight, heightPx) - 1e-6))
}

/** The tallest drawing buffer this screen gives: rings are made for it at load, the extra ones collapse. */
function screenHeightPx(): number {
  const g = globalThis as { screen?: { height?: number }; devicePixelRatio?: number }
  const h = (g.screen?.height ?? 0) * (g.devicePixelRatio ?? 1)
  return h > 0 ? h : FALLBACK_HEIGHT
}

const size = new THREE.Vector2()
/** The drawing buffer's size, shared by every ring's material. */
const viewport = { value: new THREE.Vector2(1920, 1080) }
/** `outlineColorScale` of the view's exposure, shared by every ring's material. */
const colorScale = { value: 1 }

/**
 * outlineColorScale: the factor on the outline's color for a view exposure `view`. The game's scene
 * color already carries pvExposure (`e3685f08` 6930-6992: scene = pvExposure x lighting) and the
 * resolve adds `C a` to it raw (`b928f0b9` 1034-1043, no exposure term); this view's scene target
 * is unexposed and its output multiplies everything by `view` after, so the hull writes `C / view`
 * (as `genExposure(0, view)`) to reach the game's value.
 */
export function outlineColorScale(view: number): number {
  return view > 0 && Number.isFinite(view) ? 1 / view : 1
}

const VERTEX = /* glsl */ `
uniform float uWeight;
uniform float uRing;
uniform vec2 uViewport;
varying float vDepth;
void main() {
  vec4 view = viewMatrix * modelMatrix * vec4(position, 1.0);
  vDepth = -view.z;
  vec4 clip = projectionMatrix * view;
  float w = min(uWeight * uViewport.y / 1080.0, 6.0);
  if (uRing >= w) {
    // A ring past this target's width draws nothing: every vertex on one point behind the far plane.
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 n = normalize(normalMatrix * normal);
  vec2 dir = (projectionMatrix * vec4(n, 0.0)).xy;
  float len = length(dir);
  if (len > 1e-6) clip.xy += dir / len * (uRing + 1.0) * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uColorScale;
uniform float uWeight;
uniform float uRing;
uniform vec2 uViewport;
uniform vec2 uBlend;
uniform vec3 uFade;
varying float vDepth;
void main() {
  float w = min(uWeight * uViewport.y / 1080.0, 6.0);
  float a = min(uBlend.x * (1.0 - uRing / w) * (w < 1.0 ? w : 1.0), 1.0);
  float k = uFade.y > uFade.x ? clamp((uFade.y - vDepth) / (uFade.y - uFade.x), 0.0, 1.0) : 1.0;
  a *= mix(uFade.z, 1.0, k);
  gl_FragColor = vec4(uColor * uColorScale * a, clamp(a * (1.0 - uBlend.y), 0.0, 1.0));
}`

const materials = new Map<string, THREE.ShaderMaterial>()

/**
 * STAND-IN, not game data: the blue outline's display color, the spike grenade's line sampled from
 * Jordan's reference (live_fire_equip_pads.mp4 34 s, median of its brightest edge pixels, about
 * 107/186/203). Replace with the traced resolve's color.
 */
export const STANDARD_OUTLINE_STAND_IN: readonly [number, number, number] = [0.42, 0.73, 0.8]

function displayColor(c: readonly [number, number, number]): THREE.Color {
  return new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)
}

/**
 * outlineMaterial: the hull material of ring `ring` every item of `tier` shares, drawn outside
 * marked pixels and marking its own. Every tier and ring runs the same shaders with only uniform
 * values apart, so they share one program.
 */
export function outlineMaterial(tier: PickupOutlineTier, ring = 0): THREE.ShaderMaterial {
  const key = `${tier}:${ring}`
  const known = materials.get(key)
  if (known) return known
  const style = PICKUP_OUTLINE_STYLES[tier]
  const uniforms = {
    // The style's color as a display color, as the line drew before the resolve port (add7bb58). Read
    // as linear and times intensity x opacity (16 on blue's inner ring) it clipped every blue outline
    // to white, where the game draws a thin cyan line (Jordan, 2026-12-07; live_fire_equip_pads.mp4
    // 34 s). How the game's resolve lands blue is not traced yet (INFERRED, see docs/TODO.md).
    // STAND-IN (not game data): the blue tier takes the cyan sampled from that reference until the
    // resolve is traced (Jordan, 2026-12-07: "use the correct colors... you can find the data later").
    uColor: { value: displayColor(tier === 'standard' ? STANDARD_OUTLINE_STAND_IN : style.color) },
    uColorScale: colorScale,
    uWeight: { value: style.weight },
    uRing: { value: ring },
    uViewport: viewport,
    uBlend: { value: new THREE.Vector2(style.opacity, style.additiveness) },
    uFade: { value: new THREE.Vector3(style.fadeStart, style.fadeEnd, style.fadeEndValue) },
  }
  const m = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, side: THREE.BackSide, toneMapped: false })
  // The resolve's composite: C a + scene (1 - min(a (1 - additiveness), 1)); the target's alpha kept.
  m.blending = THREE.CustomBlending
  m.blendEquation = THREE.AddEquation
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.OneMinusSrcAlphaFactor
  m.blendSrcAlpha = THREE.ZeroFactor
  m.blendDstAlpha = THREE.OneFactor
  m.stencilWrite = true
  m.stencilRef = PICKUP_STENCIL
  m.stencilFunc = THREE.NotEqualStencilFunc
  m.stencilWriteMask = 0xff
  m.stencilFail = THREE.KeepStencilOp
  m.stencilZFail = THREE.KeepStencilOp
  m.stencilZPass = THREE.ReplaceStencilOp
  m.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(size)
    viewport.value.copy(size)
    colorScale.value = outlineColorScale(renderer.toneMappingExposure)
    m.uniformsNeedUpdate = true
  }
  materials.set(key, m)
  return m
}

const markers = new Map<THREE.Side, THREE.ShaderMaterial>()

/**
 * stencilMarkerMaterial: draws no color and no depth, only `PICKUP_STENCIL` where it passes the
 * depth test, on the faces `side` names (the part's own), in the scene pass before the hulls
 * (render order 0, opaque).
 */
function stencilMarkerMaterial(side: THREE.Side): THREE.ShaderMaterial {
  const known = markers.get(side)
  if (known) return known
  const m = new THREE.ShaderMaterial({
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
    side,
  })
  m.colorWrite = false
  m.depthWrite = false
  m.stencilWrite = true
  m.stencilRef = PICKUP_STENCIL
  m.stencilFunc = THREE.AlwaysStencilFunc
  m.stencilWriteMask = 0xff
  m.stencilFail = THREE.KeepStencilOp
  m.stencilZFail = THREE.KeepStencilOp
  m.stencilZPass = THREE.ReplaceStencilOp
  markers.set(side, m)
  return m
}

/**
 * The materials `markStencil` already marked. A set of the materials themselves, not a flag in
 * their `userData`: a pad item's glow material shares its source's `userData` object
 * (`pickups3d.glowMaterialOf`) and a painted copy spreads it (`cloneMaterial`), so a flag there
 * reached materials that were never marked, and their item's hulls drew every inner edge (the S7
 * on Live Fire, 2026-12-01: all 19 of its glow materials carried the flag and no stencil write).
 */
const marked = new WeakSet<THREE.Material>()

/** markStencil makes `m` write `PICKUP_STENCIL` where it draws (once per material). */
function markStencil(m: THREE.Material): void {
  if (marked.has(m)) return
  marked.add(m)
  m.stencilWrite = true
  m.stencilRef = PICKUP_STENCIL
  m.stencilFunc = THREE.AlwaysStencilFunc
  m.stencilWriteMask = 0xff
  m.stencilFail = THREE.KeepStencilOp
  m.stencilZFail = THREE.KeepStencilOp
  m.stencilZPass = THREE.ReplaceStencilOp
}

/**
 * addPickupOutline gives every mesh of `model` its outline hulls in the `tier` look, one per ring
 * the tallest drawing buffer this screen gives needs (once; a second call is a no-op). The meshes'
 * materials mark the stencil; they are the painted model's own, so every copy of that item marks it
 * too, which only ever keeps an outline off an item's pixels.
 */
export function addPickupOutline(model: THREE.Object3D, tier: PickupOutlineTier = 'standard', heightPx = screenHeightPx()): void {
  if (model.userData.pickupOutline) return
  model.userData.pickupOutline = true
  const rings = ringCount(PICKUP_OUTLINE_STYLES[tier], heightPx)
  const meshes: THREE.Mesh[] = []
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && o.geometry.getAttribute('normal')) meshes.push(o)
  })
  for (const m of meshes) {
    const mats = Array.isArray(m.material) ? m.material : [m.material]
    for (const mat of mats) markStencil(mat)
    if (!Array.isArray(m.material) && m.material.transparent && !m.material.depthWrite) {
      // A see-through part (a scope's glass) is drawn after the occlusion (`afterAoLayer3d`), in
      // a pass after the hulls: its own marks come too late. It marks its pixels in the scene pass
      // instead, and takes no hull: its back faces would fill the glass with the outline's color.
      const marker = new THREE.Mesh(m.geometry, stencilMarkerMaterial(m.material.side))
      marker.castShadow = false
      marker.receiveShadow = false
      marker.userData.pickupOutlineHull = true
      m.add(marker)
      continue
    }
    for (let ring = 0; ring < rings; ring++) {
      const hull = new THREE.Mesh(m.geometry, outlineMaterial(tier, ring))
      hull.castShadow = false
      hull.receiveShadow = false
      hull.renderOrder = HULL_RENDER_ORDER + ring
      hull.userData.pickupOutlineHull = true
      m.add(hull)
    }
  }
}
