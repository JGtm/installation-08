// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * lightCones3d.ts — Renders Halo Infinite's placed light cones (`levelupLightCones`, from both
 * native scenario placements and Forge light objects) as instanced camera-facing additive quads.
 *
 * Mirrors the game's light cone shaders (`80482331` and `c019fd05`, DXC listings):
 *  - One quad per placement, spanning [-width/2, width/2] across `cross(axis, view)` and
 *    [0, length] along `axis`, so the shaft rotates around its own axis to face the camera.
 *  - Camera near/far distance fades and view-angle fade (`coneFade`, `coneAngleFade`), measured
 *    from the quad's center (lcPosition, half a length down the beam), as is its facing.
 *  - lcColor = (color x intensity, alpha 1) (`coneLcColor`).
 *  - Base map times color times detail map black/white curve (`detailLevel`), blended additively
 *    as `srcRGB * srcAlpha + dstRGB` (Halo blend mode 9, Three.js `AdditiveBlending`).
 *  - On the exposure meter's pass (`meterPass`), writes the game's second target: lumH(color)
 *    with its alpha when the `licn` material sets writeLightingIntensity, nothing otherwise.
 *  - Outputs linear HDR into the scene's HalfFloat composer target (no inline tonemap/sRGB, so
 *    the compositor's exposure, bloom, level grade, and tone mapping apply once).
 */
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

import { meterPass } from './emitterMeter3d'
import { loadTextureOrSkip } from './missingTextures3d'
import { coneKindAt, coneLcColor, readLightCones, type LightConeKindData, type LightConePlacementData } from './lightConesModel3d'

/**
 * The luminance weights of the cone's meter write (lumH): the dot3 constants of 18e19448 line 746
 * (0x3FD3C01A40000000, 0x3FE3803460000000, 0x3FB4FDF3C0000000), the same in c4017281.
 */
export const CONE_LUMH: readonly [number, number, number] = [0.3086, 0.6094, 0.082]
const CONE_LUMH_GLSL = `vec3(${CONE_LUMH.map((v) => v.toFixed(4)).join(', ')})`

export const LIGHT_CONE_VERTEX = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute vec3 coneOrigin;
attribute vec3 coneAxis;
attribute vec4 coneColor;
attribute vec2 coneSize;
attribute vec4 coneFades;
uniform vec2 angleFade;
uniform vec4 baseTransform;
uniform vec4 detailTransform;
varying vec4 vColor;
varying vec2 vBaseUv;
varying vec2 vDetailUv;

float coneFade(float d, vec4 f) {
  float lo = min(f.x, f.y), hi = max(f.x, f.y);
  float a = hi > lo ? clamp((d - lo) / (hi - lo), 0.0, 1.0) : 1.0;
  if (f.w > f.z && d > f.z) a = clamp((f.w - d) / (f.w - f.z), 0.0, 1.0);
  return a;
}

void main() {
  float unit = length(modelMatrix[0].xyz);
  vec3 origin = (modelMatrix * vec4(coneOrigin, 1.0)).xyz;
  vec3 axis = normalize(mat3(modelMatrix) * coneAxis);
  // lcPosition, the quad's center half a length down the beam (0x142906280: light position +
  // lcDirection x height / 2, lcSize (width / 2, -height / 2); Library forge-light-bag.md
  // aaf54e36): the facing, the distance fades and the angle fade are measured from it.
  vec3 center = origin + axis * (0.5 * coneSize.y * unit);
  vec3 toCone = center - cameraPosition;
  float dist = max(length(toCone), 1e-5);
  vec3 view = toCone / dist;
  vec3 side = cross(axis, view);
  float s = length(side);
  side = s > 1e-5 ? side / s : vec3(0.0);
  vec3 world = center + side * (position.x * coneSize.x * unit) + axis * ((position.y - 0.5) * coneSize.y * unit);
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
  float fade = coneFade(dist / unit, coneFades);
  float angle = asin(clamp(s, 0.0, 1.0));
  float span = angleFade.x > angleFade.y ? (angleFade.x - angleFade.y) : angleFade.x;
  float af = span > 0.0 ? clamp((angle - angleFade.y) / span, 0.0, 1.0) : 1.0;
  vColor = vec4(coneColor.rgb, coneColor.a * fade * af);
  vBaseUv = uv * baseTransform.xy + baseTransform.zw;
  vDetailUv = uv * detailTransform.xy + detailTransform.zw;
}
`

const FRAGMENT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
uniform sampler2D baseMap;
uniform sampler2D detailMap;
uniform bool hasDetail;
uniform float blackPoint;
uniform float whitePoint;
uniform float uMeterPass;
uniform bool writeLightingIntensity;
uniform bool manualExposure;
uniform float exposureAmount;
uniform float viewExposure;
varying vec4 vColor;
varying vec2 vBaseUv;
varying vec2 vDetailUv;

float detailLevel(float d, float black, float white) {
  float mid = (black + white) * 0.5;
  if (d > mid) return 1.0 - clamp(white - d, 0.0, 1.0);
  float below = mid - black;
  return (below > 0.0 ? clamp((d - black) / below, 0.0, 1.0) : 0.0) * (1.0 - white + mid);
}

void main() {
  #include <clipping_planes_fragment>
  vec4 base = texture2D(baseMap, vBaseUv);
  float level = hasDetail ? detailLevel(texture2D(detailMap, vDetailUv).r, blackPoint, whitePoint) : 1.0;
  gl_FragColor = vec4(base.rgb * vColor.rgb * level, clamp(base.a * vColor.a, 0.0, 1.0));
  // manualExposure: the game's color becomes lerp(raw, raw x exposure, exposureAmount) before both
  // targets (18e19448 lines 717-739); the view exposes after, so the cone writes that over it.
  if (manualExposure && viewExposure > 0.0) gl_FragColor.rgb *= (1.0 + exposureAmount * (viewExposure - 1.0)) / viewExposure;
  // The meter's pass: the game's second target, lumH(color) with the cone's alpha when the
  // material sets writeLightingIntensity, else 0 (18e19448 lines 740-757, c4017281 657-667).
  if (uMeterPass > 0.5) gl_FragColor = writeLightingIntensity ? vec4(vec3(dot(gl_FragColor.rgb, ${CONE_LUMH_GLSL})), gl_FragColor.a) : vec4(0.0);
}
`

export interface LightCones3d {
  readonly root: THREE.Group
  readonly count: number
  update(seconds: number): void
  dispose(): void
}

function coneQuad(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  g.setIndex([0, 1, 2, 0, 2, 3])
  return g
}

/** Halo world axes (Z up) to glTF / three.js axes (Y up): (x, z, -y). */
function gltfOf(v: readonly [number, number, number]): [number, number, number] {
  return [v[0], v[2], -v[1]]
}

function isIdentityTransform(t: readonly [number, number, number, number]): boolean {
  return t[0] === 1 && t[1] === 1 && t[2] === 0 && t[3] === 0
}

async function loadConeTexture(parser: GLTFParser, index: number | undefined, srgb: boolean, repeat: boolean): Promise<THREE.Texture | null> {
  if (index === undefined) return null
  const tex = await loadTextureOrSkip(parser, index, 'light cone')
  if (!tex) return null
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

/**
 * loadLightCones decodes the light cone textures through `parser` and builds one instanced mesh
 * per `licn` kind. Must be called before `parser` is released. Returns null when the GLB carries
 * no drawable light cones.
 */
export async function loadLightCones(extras: unknown, parser: GLTFParser): Promise<LightCones3d | null> {
  const data = readLightCones(extras)
  if (!data) return null
  const byKind = new Map<number, LightConePlacementData[]>()
  for (const c of data.cones) {
    let list = byKind.get(c.kind)
    if (!list) byKind.set(c.kind, (list = []))
    list.push(c)
  }
  const root = new THREE.Group()
  root.name = 'lightCones'
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.ShaderMaterial[] = []
  const textures = new Set<THREE.Texture>()
  const animated: { kind: LightConeKindData; material: THREE.ShaderMaterial }[] = []
  let total = 0

  for (const [k, list] of byKind) {
    const kind = data.kinds[k]
    const hasBaseAnim = (kind.animations ?? []).some((a) => a.target.startsWith('base'))
    const repeatBase = hasBaseAnim || !isIdentityTransform(kind.baseTransform)
    let baseMap: THREE.Texture | null = null
    let detailMap: THREE.Texture | null = null
    try {
      baseMap = await loadConeTexture(parser, kind.base, kind.baseSRGB, repeatBase)
      detailMap = await loadConeTexture(parser, kind.detail, Boolean(kind.detailSRGB), true)
    } catch (err) {
      console.warn('3D replay: light cone texture unavailable', kind.licn, err)
      continue
    }
    if (!baseMap) continue
    textures.add(baseMap)
    if (detailMap) textures.add(detailMap)

    const g = coneQuad()
    const n = list.length
    const origin = new Float32Array(3 * n)
    const axis = new Float32Array(3 * n)
    const color = new Float32Array(4 * n)
    const size = new Float32Array(2 * n)
    const fades = new Float32Array(4 * n)
    list.forEach((c, i) => {
      origin.set(gltfOf(c.position), 3 * i)
      axis.set(gltfOf(c.direction), 3 * i)
      color.set(coneLcColor(c), 4 * i)
      size.set(c.size, 2 * i)
      fades.set([c.near[0], c.near[1], c.far[0], c.far[1]], 4 * i)
    })
    g.setAttribute('coneOrigin', new THREE.InstancedBufferAttribute(origin, 3))
    g.setAttribute('coneAxis', new THREE.InstancedBufferAttribute(axis, 3))
    g.setAttribute('coneColor', new THREE.InstancedBufferAttribute(color, 4))
    g.setAttribute('coneSize', new THREE.InstancedBufferAttribute(size, 2))
    g.setAttribute('coneFades', new THREE.InstancedBufferAttribute(fades, 4))
    g.instanceCount = n

    const still = coneKindAt(kind, 0)
    const material = new THREE.ShaderMaterial({
      name: `lightCone ${kind.licn || k}`,
      vertexShader: LIGHT_CONE_VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        baseMap: { value: baseMap },
        detailMap: { value: detailMap ?? baseMap },
        hasDetail: { value: detailMap !== null },
        blackPoint: { value: still.black },
        whitePoint: { value: still.white },
        angleFade: { value: new THREE.Vector2(kind.angleFade[0], kind.angleFade[1]) },
        baseTransform: { value: new THREE.Vector4(...still.base) },
        detailTransform: { value: new THREE.Vector4(...still.detail) },
        // Shared with the glows: 1 while the exposure meter draws (`Lighting.setLightingOnly`).
        uMeterPass: meterPass,
        writeLightingIntensity: { value: kind.writeLightingIntensity },
        manualExposure: { value: kind.manualExposure },
        exposureAmount: { value: kind.exposureAmount },
        viewExposure: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    })
    const mesh = new THREE.Mesh(g, material)
    mesh.name = `lightCones ${kind.licn || k}`
    mesh.frustumCulled = false
    // The view's exposure (applied by the compositor), for a manual-exposure cone.
    if (kind.manualExposure) mesh.onBeforeRender = (renderer) => { material.uniforms.viewExposure.value = renderer.toneMappingExposure }
    mesh.castShadow = false
    mesh.receiveShadow = false
    root.add(mesh)
    geometries.push(g)
    materials.push(material)
    if (kind.animations && kind.animations.length > 0) animated.push({ kind, material })
    total += n
  }
  if (total === 0) return null

  return {
    root,
    count: total,
    update(seconds: number) {
      for (const { kind, material } of animated) {
        const at = coneKindAt(kind, seconds)
        ;(material.uniforms.baseTransform.value as THREE.Vector4).set(...at.base)
        ;(material.uniforms.detailTransform.value as THREE.Vector4).set(...at.detail)
        material.uniforms.blackPoint.value = at.black
        material.uniforms.whitePoint.value = at.white
      }
    },
    dispose() {
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
      for (const t of textures) t.dispose()
    },
  }
}
