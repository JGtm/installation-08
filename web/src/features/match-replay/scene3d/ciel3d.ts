// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { Sky } from 'three/addons/objects/Sky.js'

import { markEmissive } from './emissionMark3d'

// Neutral coverage when the world publishes no usable measurement.
const NEUTRAL_COVERAGE = 0.48
const CLOUD_SPEED = 0.0008
const SKY_DISTANCE = 400
// The atmosphere model outputs values made for a low exposure: this factor, specific to the
// sky, brings it back under the scene's own exposure, without touching the scene's.
const SKY_EXPOSURE = '0.3'
// Luminance of lit clouds, on the same scale as the exposed sky.
const CLOUD_GLOW = '0.95'
// The sky's tint with no direct light (night blue, not a UI color), lighter toward the horizon.
const NIGHT_SKY = 'vec3(0.006, 0.009, 0.02)'
/**
 * sunIntensityOf: the map's declared game sun intensity (`levelupSun.intensity`, or the old
 * `ciel.sunIntensity`), in the game's own units: the value the sun's DirectionalLight takes (x pi)
 * and the sky's daylight factor fades from. Null when the mesh publishes none (or an unreadable
 * value). The daylight normalization the view used to apply (bringing every sun back to a full-
 * daylight reference, `bakedLightScale` dimming the baked light to keep the pair in Recharge's
 * proportion) has no role in game units: each map's sun is its own declared intensity, and the
 * baked bounce is probe x 1 (Library docs/research/forward-sun-probe.md a3d6f95,
 * sun-intensity-fill.md 94179ba: pvSunIntensity added 1:1 with the probe term, no pi).
 */
export function sunIntensityOf(extras: unknown): number | null {
  const data = extras as { levelupSun?: { intensity?: unknown }; ciel?: { sunIntensity?: unknown } } | null
  const value = data?.levelupSun?.intensity ?? data?.ciel?.sunIntensity
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * levelExposureStops: the level's camera exposure the mesh publishes (`levelupExposure`, himap
 * exposition.go: the `cfxs` exposure plus its offset, in stops), null when absent or unreadable.
 * The game's auto exposure (target brightness, min and max) is not read: this is its stored value.
 */
export function levelExposureStops(extras: unknown): number | null {
  const e = (extras as { levelupExposure?: { exposure?: unknown; offset?: unknown } } | null)?.levelupExposure
  if (!e || typeof e.exposure !== 'number' || !Number.isFinite(e.exposure)) return null
  const offset = typeof e.offset === 'number' && Number.isFinite(e.offset) ? e.offset : 0
  return e.exposure + offset
}

/** sunColorOf: the game's sun color published with the mesh (linear RGB), null when absent or unreadable. */
export function sunColorOf(extras: unknown): [number, number, number] | null {
  const color = (extras as { levelupSun?: { color?: unknown } } | null)?.levelupSun?.color
  return Array.isArray(color) && color.length === 3 && color.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) ? color as [number, number, number] : null
}

/** The variant's resolved sky color, in linear RGB. */
export function forgeSkyColorOf(extras: unknown): [number, number, number] | null {
  const color = (extras as { ciel?: { forge?: { color?: unknown } } } | null)?.ciel?.forge?.color
  return Array.isArray(color) && color.length === 3 && color.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) ? color as [number, number, number] : null
}

/** Select the variant light only when the setting is enabled. */
export function levelSkyLight(on: boolean, color: [number, number, number] | null): [number, number, number] | null {
  return on ? color : null
}

/** Reads the sky's presence and the optional glTF cloud texture. */
export function lireCiel(extras: unknown): { texture: number | null; color: [number, number, number] | null } | null {
  if (!extras || typeof extras !== 'object') return null
  const sky = (extras as { ciel?: unknown }).ciel
  if (!sky || typeof sky !== 'object' || Array.isArray(sky)) return null
  const texture = (sky as { cloudTexture?: unknown }).cloudTexture
  return { texture: typeof texture === 'number' && Number.isSafeInteger(texture) && texture >= 0 ? texture : null, color: sunColorOf(extras) }
}

/**
 * Whether the page reads the level's sky cube (`ciel.cubemap`) at all. OFF since 2026-11-29: seen
 * live on Streets, the cube's 128 px faces drew a blocky skyline towering over the street. It is
 * the level's low-resolution environment cube, not the sky the game shows (that sky is far
 * geometry, which the build leaves out on purpose). With it off the view keeps the sky dome and
 * tint, and the captured probes see what they saw before the cube. The build still writes the
 * cube: turn this on only once the game's own use of it is known. `setSkyCubeDrawn` is for tests.
 */
let SKY_CUBE_DRAWN = false
export function setSkyCubeDrawn(on: boolean): void {
  SKY_CUBE_DRAWN = on
}

/**
 * skyCubeOf: the level's painted sky cube (`ciel.cubemap`, build format 60): six square RGBA
 * half-float faces in three.js cube face order, linear light in the game's units, the probe
 * strips' layout. The entry only when it is readable, else null.
 */
export function skyCubeOf(extras: unknown): { bufferView: number; size: number } | null {
  if (!SKY_CUBE_DRAWN) return null
  return globalCubeOf(extras)
}

/**
 * globalCubeOf: the level's global cube (`ciel.cubemap`: the dwsg root's Global Cubemap reference,
 * GlobalID at root +0x179c, himap ciel.go refCielRacine; Library forge-reflections.md item 2, the
 * cube the game's deferred reflection pass fills W < 1 with), whatever `SKY_CUBE_DRAWN` says: the
 * reflection reads it even where the sky does not draw it. The entry only when readable, else null.
 */
export function globalCubeOf(extras: unknown): { bufferView: number; size: number } | null {
  const cube = (extras as { ciel?: { cubemap?: unknown } } | null)?.ciel?.cubemap
  if (!cube || typeof cube !== 'object' || Array.isArray(cube)) return null
  const bufferView = (cube as { bufferView?: unknown }).bufferView
  const size = (cube as { size?: unknown }).size
  if (typeof bufferView !== 'number' || !Number.isSafeInteger(bufferView) || bufferView < 0) return null
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return null
  return (cube as { format?: unknown }).format === 'rgba16f' ? { bufferView, size } : null
}

/**
 * skyBackgroundOf: which background the scene takes: the Forge sky color when that look is on
 * (a non-null color means it is), else the level's painted sky cube when the model carries one,
 * else the neutral tint.
 */
export function skyBackgroundOf(forgeColor: [number, number, number] | null, cube: THREE.CubeTexture | null): 'forge' | 'cube' | 'fallback' {
  if (forgeColor) return 'forge'
  if (cube) return 'cube'
  return 'fallback'
}

/**
 * The sky follows the eye and takes part in neither the map's shadows nor its probes. `daylight`
 * is the map's direct-light factor (0 to 1): the sky's and clouds' luminance follow it, with no
 * direct light it drifts toward a night blue.
 */
export function creerCiel(sun: { azimuth: number; elevation: number }, texture: THREE.Texture | null, color: [number, number, number] | null, daylight: number): Sky {
  const sky = new Sky()
  sky.scale.setScalar(SKY_DISTANCE)
  sky.frustumCulled = false
  sky.renderOrder = -1000
  sky.material.depthTest = false
  sky.material.depthWrite = false
  sky.material.fog = false
  const az = THREE.MathUtils.degToRad(sun.azimuth)
  const el = THREE.MathUtils.degToRad(sun.elevation)
  sky.material.uniforms.sunPosition.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az)).multiplyScalar(450000)
  sky.material.uniforms.turbidity.value = 3
  sky.material.uniforms.rayleigh.value = 2
  sky.material.uniforms.sunColor = { value: new THREE.Vector3(...(color ?? [1, 1, 1])) }
  sky.material.fragmentShader = sky.material.fragmentShader.replace('void main() {', 'uniform vec3 sunColor;\nvoid main() {')
    .replace('( vSunE * 19000.0 * Fex ) * sundisk', '( vSunE * 19000.0 * Fex ) * sunColor * sundisk')
    .replace('gl_FragColor = vec4( retColor, 1.0 );', `retColor *= ${SKY_EXPOSURE};\ngl_FragColor = vec4( mix(${NIGHT_SKY} * (1.6 - direction.y), retColor, daylight), 1.0 );`)
  sky.material.uniforms.daylight = { value: THREE.MathUtils.clamp(daylight, 0, 1) }
  sky.material.fragmentShader = sky.material.fragmentShader.replace('void main() {', 'uniform float daylight;\nvoid main() {')
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.colorSpace = THREE.NoColorSpace
    texture.needsUpdate = true
    sky.material.uniforms.cloudMask = { value: texture }
    sky.material.uniforms.cloudTime = { value: 0 }
    sky.material.uniforms.cloudCoverage = { value: NEUTRAL_COVERAGE }
    sky.material.fragmentShader = sky.material.fragmentShader.replace('void main() {', 'uniform sampler2D cloudMask;\nuniform float cloudTime;\nuniform float cloudCoverage;\nvoid main() {')
      .replace('gl_FragColor = vec4( mix(${NIGHT_SKY} * (1.6 - direction.y), retColor, daylight), 1.0 );', `
        vec2 cloudUV = direction.xz / max(direction.y + 0.45, 0.3) * 1.4 + vec2(cloudTime, cloudTime * 0.3);
        float mask = 1.0 - texture2D(cloudMask, cloudUV).r;        float clouds = smoothstep(1.0 - cloudCoverage - 0.22, 1.0 - cloudCoverage + 0.22, mask);
        clouds *= smoothstep(0.02, 0.28, direction.y);
        float sunlight = 0.7 + 0.3 * max(dot(direction, vSunDirection), 0.0);
        retColor = mix(retColor, vec3(${CLOUD_GLOW}) * sunlight, clouds * 0.88);
        gl_FragColor = vec4( mix(${NIGHT_SKY} * (1.6 - direction.y), retColor, daylight), 1.0 );`)
  }
  // The sky is light given off, not a lit surface: the highlight meter leaves it out (`emissionMark3d`).
  sky.material.fragmentShader = markEmissive(sky.material.fragmentShader)
  sky.onBeforeRender = (_renderer, _scene, camera) => {
    sky.position.copy(camera.position)
    sky.updateMatrixWorld()
    const seconds = (sky.userData.cloudClockS as number | null | undefined) ?? performance.now() * 0.001
    if (texture) sky.material.uniforms.cloudTime.value = seconds * CLOUD_SPEED
  }
  return sky
}

/**
 * setCloudClock drives the clouds from `seconds` of match time (the video export, which renders
 * off real time), or hands them back to the wall clock (`null`).
 */
export function setCloudClock(sky: THREE.Object3D, seconds: number | null): void {
  sky.userData.cloudClockS = seconds
}
