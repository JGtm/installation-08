// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** GLB lamps, distributed on a shadowless world grid by clusteredLights. */
import * as THREE from 'three'

/** Linear RGB gobo image (size x size x 3, top-to-bottom row-major) projected by a spot light. */
export interface GoboPixels {
  size: number
  data: Float32Array
}

/** Side length of each gobo rasterized into the clustered light atlas. */
export const GOBO_ATLAS_SIZE = 64

export interface PlacedLight {
  kind: 'omni' | 'spot'
  /** three's coordinate frame. */
  position: THREE.Vector3
  direction: THREE.Vector3
  color: THREE.Color
  energy: number
  range: number
  /** Full cone angles, in degrees. */
  cone: [number, number]
  /**
   * The near window's start and end in game units (begin = sat((d - start) / (end - start)), the
   * exe's fill, `clusteredLights`): the record's +0x44 and +0xE8.
   */
  near?: [number, number]
  /** The far window's start in game units (the record's +0xBC; `range` is its end); 0: none. */
  farStart?: number
  /** The share the level haze scatters (the extras' fogIntensity); 0 when the build omits it. */
  fogIntensity: number
  /** glTF texture index of the spot light's gobo (himap gobo.go); undefined when none. */
  texture?: number
  /** Decoded linear RGB gobo pixels loaded from `texture` before building the lamp atlas. */
  gobo?: GoboPixels
  /**
   * A Forge light's OBB (its box shape, himap forge_lumieres.go), world space in three's frame;
   * undefined when its OBB is off. The lamp grid lists the light only in cells it touches.
   */
  box?: THREE.Box3
  /**
   * The light's own up axis (three's frame), the gobo's roll; undefined for a light whose export
   * carries none (native lights: the shader keeps world up).
   */
  up?: THREE.Vector3
  /**
   * The light's static shadow switch: a Forge light's Cast Static Shadows (`forge.staticShadows`),
   * a native light's record +0x158 (top-level `staticShadows`, BuildFormat 146); undefined when not exported.
   */
  staticShadows?: boolean
  /** A native light's dynamic shadow switch (record +0x159, top-level `dynamicShadows`); undefined otherwise. */
  dynamicShadows?: boolean
  /** A Forge light's Shadow Start Distance (.23, `forge.shadowStart`, world units): its shadow camera's near plane. */
  shadowStart?: number
  /** A Forge light (`forge` on its entry): the Forge light tag's static shadow + gobo camera fade applies (lampShadows3d). */
  forge?: boolean
  /**
   * The light record's Camera Distance Fade [start, end], game units (levl +0xF8/+0xFC, a Forge
   * light's `ligh` +0xE8/+0xEC): the color fades out linearly between them and the light is skipped
   * past the end (the light update 0x1404a9b48). Undefined: no fade (a build before fix/placed-lights).
   */
  cameraFade?: [number, number]
  /** The record's minRoughness, [0.05, 1] (the light update's clamp); undefined: 0.05. */
  minRoughness?: number
  /** The record's diffuse and specular scalars, 0 or 1 (the light's switches); undefined: 1. */
  diffuse?: number
  specular?: number
}

interface LightExtras {
  type?: string
  position?: number[]
  direction?: number[]
  color?: number[]
  energy?: number
  range?: number
  cone?: number[]
  near?: number[]
  farStart?: number
  fogIntensity?: number
  texture?: number
  cameraFade?: number[]
  minRoughness?: number
  diffuse?: number
  specular?: number
  /** The light's own up axis, Halo axes (himap Lumiere.Haut), when exported. */
  up?: number[]
  /** A native light's shadow switches (record +0x158 / +0x159, himap glb_lumieres.go). */
  staticShadows?: boolean
  dynamicShadows?: boolean
  /** A Forge light's switch and shadow flags (himap forge_lumieres.go ForgeLampe). */
  forge?: {
    active?: boolean
    staticShadows?: boolean
    dynamicShadows?: boolean
    shadowStart?: number
    /** World corners in Halo axes; `yawPitchRoll` when the box is rotated (frame not established). */
    box?: { min?: number[]; max?: number[]; yawPitchRoll?: number[] }
    gobo?: string
  }
}

/** forgeBox: a Forge light's OBB in three's frame, undefined when absent, malformed or rotated. */
function forgeBox(box: { min?: number[]; max?: number[]; yawPitchRoll?: number[] } | undefined): THREE.Box3 | undefined {
  if (!box || box.yawPitchRoll) return undefined
  const ok = (v: number[] | undefined): v is number[] => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
  if (!ok(box.min) || !ok(box.max)) return undefined
  // Halo (x, y, z) -> three (x, z, -y): the y extent flips.
  return new THREE.Box3(new THREE.Vector3(box.min[0], box.min[2], -box.max[1]), new THREE.Vector3(box.max[0], box.max[2], -box.min[1]))
}

const halo = (v: number[]) => new THREE.Vector3(v[0], v[2], -v[1])

/**
 * readPlacedLights reads the lamps published in the scene's extras; [] with no lamps. A Forge
 * light switched off (`forge.active` false: the bag's m_isActive, the panel's "Enable Parent Light
 * Off", INFERRED) is no lamp; its ray cone is published apart and still draws.
 */
export function readPlacedLights(extras: unknown): PlacedLight[] {
  const list = (extras as { levelupLights?: LightExtras[] } | null)?.levelupLights
  if (!Array.isArray(list)) return []
  const out: PlacedLight[] = []
  for (const l of list) {
    if ((l.type !== 'omni' && l.type !== 'spot') || !l.position || !l.color || !(l.range! > 0) || !(l.energy! > 0)) continue
    if (l.forge?.active === false) continue
    const lamp: PlacedLight = {
      kind: l.type,
      position: halo(l.position),
      direction: halo(l.direction ?? [0, 0, -1]).normalize(),
      color: new THREE.Color(l.color[0], l.color[1], l.color[2]),
      energy: l.energy!,
      range: l.range!,
      cone: [l.cone?.[0] ?? 0, l.cone?.[1] ?? 90],
      // A build before the exe's fill was traced (no `farStart`) carried near as (start, width).
      near: typeof l.farStart === 'number' ? [Math.max(0, l.near?.[0] || 0), Math.max(0, l.near?.[1] || 0)] : [Math.max(0, l.near?.[0] || 0), Math.max(0, l.near?.[0] || 0) + Math.max(0, l.near?.[1] || 0)],
      farStart: typeof l.farStart === 'number' && Number.isFinite(l.farStart) && l.farStart > 0 ? l.farStart : 0,
      fogIntensity: typeof l.fogIntensity === 'number' && Number.isFinite(l.fogIntensity) && l.fogIntensity > 0 ? l.fogIntensity : 0,
    }
    // The light record's terms (himap glb_lumieres.go, fix/placed-lights).
    const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
    if (Array.isArray(l.cameraFade) && l.cameraFade.length === 2 && l.cameraFade.every(finite) && l.cameraFade[1] > 0) lamp.cameraFade = [l.cameraFade[0], l.cameraFade[1]]
    if (finite(l.minRoughness)) lamp.minRoughness = THREE.MathUtils.clamp(l.minRoughness, 0.05, 1)
    if (finite(l.diffuse)) lamp.diffuse = l.diffuse > 0 ? 1 : 0
    if (finite(l.specular)) lamp.specular = l.specular > 0 ? 1 : 0
    const box = forgeBox(l.forge?.box)
    if (box) lamp.box = box
    if (typeof l.forge?.staticShadows === 'boolean') lamp.staticShadows = l.forge.staticShadows
    if (l.forge) lamp.forge = true
    else {
      if (typeof l.staticShadows === 'boolean') lamp.staticShadows = l.staticShadows
      if (typeof l.dynamicShadows === 'boolean') lamp.dynamicShadows = l.dynamicShadows
    }
    if (typeof l.forge?.shadowStart === 'number' && Number.isFinite(l.forge.shadowStart) && l.forge.shadowStart > 0) lamp.shadowStart = l.forge.shadowStart
    if (Array.isArray(l.up) && l.up.length === 3 && l.up.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      const up = halo(l.up)
      if (up.lengthSq() > 1e-8) lamp.up = up.normalize()
    }
    // The spot light's gobo texture (himap gobo.go), a glTF texture index when present.
    if (l.type === 'spot' && typeof l.texture === 'number' && Number.isInteger(l.texture) && l.texture >= 0) {
      lamp.texture = l.texture
    }
    out.push(lamp)
  }
  return out
}

function srgbByteToLinear(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

/** Rasterizes a decoded glTF gobo image to a `size x size` linear RGB buffer; null without a 2D canvas. */
export function rasterizeGoboImage(image: CanvasImageSource | undefined, size = GOBO_ATLAS_SIZE): GoboPixels | null {
  if (!image) return null
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    ctx = canvas.getContext('2d', { willReadFrequently: true }) // read back below
  } else if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(size, size)
    ctx = canvas.getContext('2d', { willReadFrequently: true })
  }
  if (!ctx) return null
  ctx.drawImage(image, 0, 0, size, size)
  const rgba = ctx.getImageData(0, 0, size, size).data
  const data = new Float32Array(size * size * 3)
  for (let i = 0, o = 0; i < rgba.length; i += 4, o += 3) {
    data[o] = srgbByteToLinear(rgba[i])
    data[o + 1] = srgbByteToLinear(rgba[i + 1])
    data[o + 2] = srgbByteToLinear(rgba[i + 2])
  }
  return { size, data }
}

/**
 * loadLightGobos loads each distinct spot-light gobo texture through `parser`, rasterizes it to
 * linear RGB pixels for the clustered lamp atlas, attaches it to every spot referencing that
 * texture, and disposes the temporary three.js texture immediately.
 */
export async function loadLightGobos(
  lamps: readonly PlacedLight[],
  parser: { getDependency(type: 'texture', index: number): Promise<unknown> },
  size = GOBO_ATLAS_SIZE,
): Promise<void> {
  const byIndex = new Map<number, PlacedLight[]>()
  for (const lamp of lamps) {
    if (lamp.kind !== 'spot' || lamp.texture === undefined) continue
    let list = byIndex.get(lamp.texture)
    if (!list) byIndex.set(lamp.texture, (list = []))
    list.push(lamp)
  }
  for (const [index, users] of byIndex) {
    try {
      const tex = (await parser.getDependency('texture', index)) as THREE.Texture | null
      const pixels = rasterizeGoboImage(tex?.image as CanvasImageSource | undefined, size)
      tex?.dispose()
      if (pixels) for (const lamp of users) lamp.gobo = pixels
    } catch (err) {
      console.warn(`3D replay: gobo texture ${index} unreadable`, err)
    }
  }
}
