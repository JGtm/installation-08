// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * bakedLight.ts — THE GAME'S BAKED LIGHT: its irradiance probes (`stlm`), published in the GLB
 * by `cmd/mapfond-build --maillage` under `scenes[0].extras.levelupProbes` (see
 * `libs/himap/himap/sondes.go` and `glb_sondes.go`).
 *
 * Each region is a box cut into cells, one probe at the center of each; each probe, an 8 x 8
 * tile of R11G11B10 floats: a 6 x 6 octahedron in HALO AXES (center = up, columns +X, rows +Y)
 * bordered by one texel. Both conventions are measured, not assumed
 * (`sondes_gamefiles_test.go`). The
 * tiles of every region are packed into a single half-float atlas, which the map materials'
 * shader interpolates (eight probes, trilinear and face weight, buried probes excluded); nested
 * regions win by priority and yield at their blend edge.
 *
 * This irradiance REPLACES the view's indirect light (sky, diffuse share of captured probes)
 * wherever a region covers the point; elsewhere the fallback lighting remains.
 */
import * as THREE from 'three'

const TILE = 8
const INNER = TILE - 2
const ATLAS_COLUMNS = 128
/**
 * The moments tile (Library native-probe-moments.md): a 14 x 14 octahedron of RG16F (mean distance,
 * mean squared distance) bordered by one texel, in the irradiance's frame (`himap` flips the native
 * slices into it, the Forge blob already is).
 */
const MOMENTS_TILE = 16
const MOMENTS_INNER = MOMENTS_TILE - 2
/** Moments tiles per atlas row: the atlas is ATLAS_COLUMNS x TILE texels wide. */
const MOMENTS_COLUMNS = (ATLAS_COLUMNS * TILE) / MOMENTS_TILE
/** More regions than this: the least prioritized are ignored (the shader caps its loop). */
export const MAX_REGIONS = 16
const HALF_ONE = 0x3c00

interface RegionExtras {
  min: number[]
  max: number[]
  count: number[]
  priority: number
  blend: number[]
  irradiance: number
  /** The region's sky visibility (stlm rank debuts[i]+1, r8, the irradiance's layout); absent on older maps (a Forge blob's +1280 tile since forgeMeshRevision skyvis1). */
  skyVis?: number
  /**
   * The region's visibility moments (BuildFormat 91): RG16F, (16 nx) x (16 ny) x nz texels tightly
   * packed, X fastest, then Y, then Z; absent when the region has none.
   */
  moments?: number
  /** The game's m_normalBias for the region, min(1, 0.1 x the smallest cell) (BuildFormat 91). */
  normalBias?: number
}

/** A region ready for the shader: bounds and grid in Halo axes, first rank in the atlas. */
export interface BakedRegion {
  min: THREE.Vector3
  max: THREE.Vector3
  count: THREE.Vector3
  priority: number
  blend: THREE.Vector2
  base: number
  /**
   * The moments slot of the region's first probe (probe k of the region at `momentsBase + k`), -1
   * when the region has no moments: the shader then keeps its plain path (trilinear x face term).
   */
  momentsBase?: number
  /** The game's m_normalBias (Library native-probe-moments.md section 3); read only with moments. */
  normalBias?: number
}

interface GltfParser {
  getDependency(type: 'bufferView', index: number): Promise<ArrayBuffer>
}

/** A region read from the GLB, its texels still in the game's own format. */
interface RawRegion extends BakedRegion {
  texels: Uint32Array
  /** One r8 byte per texel, in the texels' layout; null when the map carries none. */
  skyVis: Uint8Array | null
  /** Two half floats per texel (mean distance, mean squared distance), 16 x 16 per probe; null when none. */
  moments?: Uint16Array | null
}

/**
 * readBakedRegions reads the regions published in the scene's extras; null without probes or if
 * a field is missing (a map built before they were read).
 */
export async function readBakedRegions(extras: unknown, parser: GltfParser): Promise<RawRegion[] | null> {
  const probes = (extras as { levelupProbes?: { tile?: number; momentsTile?: number; regions?: RegionExtras[] } } | null)?.levelupProbes
  if (!probes || probes.tile !== TILE || !Array.isArray(probes.regions) || probes.regions.length === 0) return null
  const out: RawRegion[] = []
  let base = 0
  let momentsBase = 0
  for (const r of probes.regions) {
    const [nx, ny, nz] = r.count
    const view = await parser.getDependency('bufferView', r.irradiance)
    const texels = new Uint32Array(view.slice(0))
    if (!(nx > 0 && ny > 0 && nz > 0) || texels.length !== nx * ny * nz * TILE * TILE) return null
    let skyVis: Uint8Array | null = null
    if (typeof r.skyVis === 'number') {
      const bytes = new Uint8Array((await parser.getDependency('bufferView', r.skyVis)).slice(0))
      if (bytes.length === texels.length) skyVis = bytes
    }
    // The moments test needs both the moments and the region's normal bias; a region with either
    // missing (or a moments view of the wrong size) keeps the plain path.
    let moments: Uint16Array | null = null
    if (probes.momentsTile === MOMENTS_TILE && typeof r.moments === 'number' && typeof r.normalBias === 'number' && Number.isFinite(r.normalBias) && r.normalBias > 0) {
      const halves = new Uint16Array((await parser.getDependency('bufferView', r.moments)).slice(0))
      if (halves.length === nx * ny * nz * MOMENTS_TILE * MOMENTS_TILE * 2) moments = halves
    }
    out.push({
      min: new THREE.Vector3(...r.min),
      max: new THREE.Vector3(...r.max),
      count: new THREE.Vector3(nx, ny, nz),
      priority: r.priority,
      blend: new THREE.Vector2(r.blend[0], r.blend[1]),
      base,
      texels,
      skyVis,
      moments,
      momentsBase: moments ? momentsBase : -1,
      normalBias: moments ? r.normalBias : 0,
    })
    base += nx * ny * nz
    if (moments) momentsBase += nx * ny * nz
  }
  return out
}

/**
 * The level's Dynamic Sky light, ready for the shader (Library sky-consumer.md): the five sky
 * colors in the tag's order +Z, +X, -X, +Y, -Y; tint = Sky Tint x Sky Intensity (pvSkyTint);
 * staticTint = Static Tint x Static Tint Intensity (pvStaticLightingTint, the probe multiplier).
 */
export interface SkyLight {
  colors: THREE.Vector3[]
  tint: THREE.Vector3
  staticTint: THREE.Vector3
  /** The level's CVW Light Controls (`readCvw`), null when the map's export carries none. */
  cvw?: CvwControls | null
  /** The deferred pass's camera-distance ramps (`readDepthRamps`), null when the export carries none. */
  ramps?: DepthRamps | null
}

/**
 * One of the Dynamic Sky block's camera-distance ramps (dwsg root +0xC8 sky, +0xD8 probe, +0xEC
 * master; himap ciel_dwsg.go `depthRamps`): `near` up to `nearDistance`, `far` from `farDistance`,
 * linear between, as the deferred pass evaluates them (e3685f08 DXIL 3442-3475, the distance from
 * the camera, line 772; Library sky-consumer.md F2). The CPU copies the tag's fields as they are
 * (Library probe-fill.md Round 5 section 4).
 */
export interface DepthRamp {
  near: number
  far: number
  nearDistance: number
  farDistance: number
}

/** The three ramps: `master` scales the probe bounce and blends the sky visibility toward its bias. */
export interface DepthRamps {
  sky: DepthRamp
  probe: DepthRamp
  master: DepthRamp
}

/**
 * The level's CVW Light Controls (dwsg root +0x17B0, himap cvw_dwsg.go; Library probe-fill.md
 * Round 5 section 4), the indirect half the deferred pass reads (Library indirect-scale.md Round 3;
 * e3685f08 DXIL 6491-6536): on a pixel whose per-part CVW bits pass `mask`, the probe bounce and
 * the sky term are multiplied by ramps of the camera distance. `mask` is the cbuffer's gBufferMask:
 * bit 0 CVW Enabled, bit 1 CVW Enabled For First Person Objects.
 */
export interface CvwControls {
  mask: number
  skyScalar: number
  bounceScalar: number
  indirectNear: number
  indirectFar: number
  indirectNearAmount: number
  indirectFarAmount: number
  bounceShaping: number
  /**
   * "CVW Multiplayer Team Override" (+0x1808): 0 none, 1 only friends, 2 only foes; the game's
   * `pvCvwMode` (Library indirect-scale.md Round 3 section 2). 0 when the export does not carry it.
   */
  teamOverride: number
  /** The direct half (`readCvwDirect`), null when the export carries none of it. */
  direct?: CvwDirect | null
}

/**
 * The CVW direct light (Library indirect-scale.md "CVW direct light", SOLVED 2026-12-03): the
 * deferred local-light compute `9f9792d4:2466-2723` reads cbCVWLightingControls and adds, on a pixel
 * whose CVW bits pass the same mask as the indirect half, an unshadowed light from `direction`
 * (Halo axes, as supplied, not normalized) with color `color` x strength. Strength is
 * `intensityFirstPerson` flat on a first-person pixel (bit 1), else lerp(nearAmount, farAmount, t),
 * t = sat((camera distance - near) / (far - near)). The CPU fills the two amounts as the tag's
 * Direct Light Intensity x its Near/Far Amount (`0x1408e4c64`, Library probe-fill.md section 4,
 * CONFIRMED); the tag root words' mapping to that CPU mirror through the 0x48 shift is INFERRED
 * (the indirect half reads the same block the same way).
 */
export interface CvwDirect {
  direction: [number, number, number]
  color: [number, number, number]
  intensityFirstPerson: number
  near: number
  far: number
  /** Direct Light Intensity x Direct Near Amount. */
  nearAmount: number
  /** Direct Light Intensity x Direct Far Amount. */
  farAmount: number
}

interface CvwExtras {
  lightDirection?: number[]
  lightColor?: number[]
  directIntensity?: number
  directIntensityFirstPerson?: number
  directNear?: number
  directFar?: number
  directNearAmount?: number
  directFarAmount?: number
  teamOverride?: number
  enabled?: number
  firstPerson?: number
  skyScalar?: number
  bounceScalar?: number
  indirectNear?: number
  indirectFar?: number
  indirectNearAmount?: number
  indirectFarAmount?: number
  bounceShaping?: number
}

interface SkyExtras {
  staticTint?: number[]
  staticIntensity?: number
  skyTint?: number[]
  skyIntensity?: number
  skyColors?: number[][]
  axes?: string
  cvw?: CvwExtras
  depthRamps?: Record<string, unknown>
}

/**
 * readDepthRamps reads `levelupSky.depthRamps` ({sky, probe, master} = [near, far, nearDistance,
 * farDistance]); null when absent (a map exported before BuildFormat 109) or when any value is not
 * finite, and the shader then keeps every ramp at 1.
 */
export function readDepthRamps(extras: unknown): DepthRamps | null {
  const e = extras as Record<string, unknown> | null | undefined
  if (!e || typeof e !== 'object') return null
  const ramp = (k: string): DepthRamp | null => {
    const v = e[k]
    if (!Array.isArray(v) || v.length !== 4 || !v.every(x => typeof x === 'number' && Number.isFinite(x))) return null
    return { near: v[0], far: v[1], nearDistance: v[2], farDistance: v[3] }
  }
  const sky = ramp('sky')
  const probe = ramp('probe')
  const master = ramp('master')
  return sky && probe && master ? { sky, probe, master } : null
}

/**
 * readCvw reads `levelupSky.cvw`; null when absent (a map exported before BuildFormat 99) or when
 * a field the indirect half needs is missing or not finite.
 */
export function readCvw(c: CvwExtras | undefined): CvwControls | null {
  if (!c) return null
  const keys = ['enabled', 'firstPerson', 'skyScalar', 'bounceScalar', 'indirectNear', 'indirectFar', 'indirectNearAmount', 'indirectFarAmount', 'bounceShaping'] as const
  if (!keys.every(k => scalar(c[k]))) return null
  return {
    mask: (c.enabled ? 1 : 0) | (c.firstPerson ? 2 : 0),
    skyScalar: c.skyScalar!,
    bounceScalar: c.bounceScalar!,
    indirectNear: c.indirectNear!,
    indirectFar: c.indirectFar!,
    indirectNearAmount: c.indirectNearAmount!,
    indirectFarAmount: c.indirectFarAmount!,
    bounceShaping: c.bounceShaping!,
    teamOverride: scalar(c.teamOverride) ? c.teamOverride : 0,
    direct: readCvwDirect(c),
  }
}

/**
 * readCvwDirect reads the direct half of `levelupSky.cvw` (himap cvw_dwsg.go, exported since
 * BuildFormat 99 with the indirect half); null when a field is missing or not finite.
 */
export function readCvwDirect(c: CvwExtras | undefined): CvwDirect | null {
  if (!c || !triple(c.lightDirection) || !triple(c.lightColor)) return null
  const keys = ['directIntensity', 'directIntensityFirstPerson', 'directNear', 'directFar', 'directNearAmount', 'directFarAmount'] as const
  if (!keys.every(k => scalar(c[k]))) return null
  const [dx, dy, dz] = c.lightDirection
  const [r, g, b] = c.lightColor
  return {
    direction: [dx, dy, dz],
    color: [r, g, b],
    intensityFirstPerson: c.directIntensityFirstPerson!,
    near: c.directNear!,
    far: c.directFar!,
    nearAmount: c.directIntensity! * c.directNearAmount!,
    farAmount: c.directIntensity! * c.directFarAmount!,
  }
}

const triple = (v: unknown): v is number[] => Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x))
const scalar = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * readSkyLight reads `levelupSky` (dwsg Dynamic Sky, himap ciel_dwsg.go); a Forge map's Sky Light
 * and Light Bounce intensities (`levelupForgeLighting`) replace the canvas's, and the canvas tints
 * stay: CONFIRMED in the exe, Light Bounce is a raw weight-1 override of DWS id 0x58 `Indirect
 * Lighting\Static Tint Intensity` (thunk 0x142390884), Sky Light of id 0x51 (0x142390894); see
 * docs/forge-lighting-layers.md section 3. Its Sky Light tint and directional tints (fields 6 and 7,
 * `skyLight.tintRgb`, `.directionalRgb`; forgeMeshRevision fsky1) replace the canvas Sky Tint and
 * sky colors the same way. null when the map carries none.
 */
export function readSkyLight(extras: unknown): SkyLight | null {
  const e = extras as { levelupSky?: SkyExtras; levelupForgeLighting?: { skyLight?: { intensity?: number; tintRgb?: number[]; directionalRgb?: unknown[] }; lightBounce?: { intensity?: number; tintRgb?: number[] } } } | null
  const s = e?.levelupSky
  if (!s || s.axes !== '+Z,+X,-X,+Y,-Y' || !triple(s.staticTint) || !triple(s.skyTint) || !scalar(s.staticIntensity) || !scalar(s.skyIntensity)) return null
  if (!Array.isArray(s.skyColors) || s.skyColors.length !== 5 || !s.skyColors.every(triple)) return null
  const forge = e?.levelupForgeLighting
  const skyIntensity = scalar(forge?.skyLight?.intensity) ? forge.skyLight.intensity : s.skyIntensity
  const staticIntensity = scalar(forge?.lightBounce?.intensity) ? forge.lightBounce.intensity : s.staticIntensity
  // A Forge Sky Light Tint pick replaces the canvas Sky Tint (DWS id 0x56, thunk 0x1423906d4), and
  // each directional pick the canvas sky color of its axis (ids 0x4c..0x50, thunk 0x142390a54);
  // a null entry keeps the canvas color (the game's fallback table is the canvas's own colors).
  const skyTint = triple(forge?.skyLight?.tintRgb) ? forge.skyLight.tintRgb : s.skyTint
  const directional = Array.isArray(forge?.skyLight?.directionalRgb) && forge.skyLight.directionalRgb.length === 5 ? forge.skyLight.directionalRgb : null
  return {
    colors: s.skyColors.map((c, i) => {
      const d = directional?.[i]
      return triple(d) ? new THREE.Vector3(d[0], d[1], d[2]) : new THREE.Vector3(c[0], c[1], c[2])
    }),
    tint: new THREE.Vector3(...skyTint).multiplyScalar(skyIntensity),
    // A Bounce Tint pick replaces the canvas Static Tint (DWS id 0x57, 0x142cac9c0; CONFIRMED).
    staticTint: new THREE.Vector3(...(triple(forge?.lightBounce?.tintRgb) ? forge.lightBounce.tintRgb : s.staticTint)).multiplyScalar(staticIntensity),
    cvw: readCvw(s.cvw),
    ramps: readDepthRamps(s.depthRamps),
  }
}

/**
 * An 11- or 10-bit float (5-bit exponent, bias 15, unsigned) to a half-float: same exponent,
 * mantissa shifted left.
 */
function toHalf(bits: number, mantissa: number): number {
  return ((bits >>> mantissa) << 10) | ((bits & ((1 << mantissa) - 1)) << (10 - mantissa))
}

/**
 * The irradiance atlas, half-float RGBA: a tile's alpha is 1 if the probe is active, 0 if it's
 * buried (all zero). A single texture: the map's layered materials already hold 15 of a
 * shader's 16 texture units. Lamps add their data to this atlas.
 */
export interface BakedAtlas {
  irradiance: THREE.DataTexture
  columns: number
  activeCount: number
  total: number
  /**
   * The texel index (row-major in the atlas) of probe 0's mean irradiance: probe k's mean is texel
   * `means + k`, RGB the solid-angle mean of its octahedron, A 1 active / 0 buried. Absent on an
   * atlas built by hand (tests).
   */
  means?: number
  /**
   * Every region carries its sky visibility: an active probe's texels hold 1 + visibility in A
   * (the stored r8 value, squared in the shader as the game does), a buried one 0; false keeps
   * A at 1 / 0 and the sky term off (`BakedLight`).
   */
  skyVis?: boolean
  /**
   * The first atlas row of the moments tiles (`momentsSlot`), below everything else
   * (`appendMoments`); absent when no region's moments are in the atlas.
   */
  momentsRow?: number
}

/**
 * momentsSlot: where moments slot `m` lives below `momentsRow`. Two probes share each 16 x 16 tile
 * of texels, the even slot in RG and the odd one in BA (half the rows of one probe per tile; each
 * channel pair filters on its own), MOMENTS_COLUMNS tiles per row. The shader's `bakedMoments`
 * addresses the same way.
 */
export function momentsSlot(m: number, momentsRow: number): { x: number; y: number; channel: 0 | 2 } {
  const pair = Math.floor(m / 2)
  return {
    x: (pair % MOMENTS_COLUMNS) * MOMENTS_TILE,
    y: momentsRow + Math.floor(pair / MOMENTS_COLUMNS) * MOMENTS_TILE,
    channel: m % 2 === 0 ? 0 : 2,
  }
}

/**
 * The solid angles of a tile's 6 x 6 octahedral texels, integrated as in the Library's
 * ambient.go, normalized to sum to 1: a probe's mean irradiance over every direction.
 */
export const PROBE_MEAN_WEIGHTS: readonly number[] = (() => {
  const w = Array.from({ length: INNER * INNER }, (_, n) => {
    let sum = 0
    const step = 2 / INNER / 16
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const u = (n % INNER) / (INNER / 2) - 1 + (x + 0.5) * step
      const v = Math.floor(n / INNER) / (INNER / 2) - 1 + (y + 0.5) * step
      const z = 1 - Math.abs(u) - Math.abs(v)
      const a = z < 0 ? 1 - Math.abs(v) : Math.abs(u)
      const b = z < 0 ? 1 - Math.abs(u) : Math.abs(v)
      sum += step * step / Math.pow(a * a + b * b + z * z, 1.5)
    }
    return sum
  })
  const total = w.reduce((s, x) => s + x, 0)
  return w.map(x => x / total)
})()

/**
 * packAtlas packs every region's tiles, X first then Y then Z, in region order, then one mean
 * texel per probe (`BakedAtlas.means`): the level haze interpolates those, eight per region,
 * instead of 36 texels of one cell.
 */
export function packAtlas(regions: readonly RawRegion[]): BakedAtlas {
  const total = regions.reduce((n, r) => n + r.count.x * r.count.y * r.count.z, 0)
  const rows = Math.max(1, Math.ceil(total / ATLAS_COLUMNS))
  const width = ATLAS_COLUMNS * TILE
  const meanRows = Math.ceil(total / width)
  const height = rows * TILE + meanRows
  const pixels = new Uint16Array(width * height * 4)
  const skyVis = regions.length > 0 && regions.every(r => r.skyVis !== null)
  // 1 + v / 255 as half-floats, by byte (the [1, 2] half step is 1/1024, finer than r8).
  const visHalf = Array.from({ length: 256 }, (_, v) => THREE.DataUtils.toHalfFloat(1 + v / 255))
  let activeCount = 0
  for (const r of regions) {
    const [nx, ny, nz] = [r.count.x, r.count.y, r.count.z]
    const rowTexels = nx * TILE
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const k = r.base + x + nx * (y + ny * z)
          const ax = (k % ATLAS_COLUMNS) * TILE
          const ay = Math.floor(k / ATLAS_COLUMNS) * TILE
          let lit = false
          for (let j = 0; j < TILE; j++) {
            for (let i = 0; i < TILE; i++) {
              const p = r.texels[z * rowTexels * ny * TILE + (y * TILE + j) * rowTexels + x * TILE + i]
              if (p !== 0) lit = true
              const o = ((ay + j) * width + ax + i) * 4
              pixels[o] = toHalf(p & 0x7ff, 6)
              pixels[o + 1] = toHalf((p >>> 11) & 0x7ff, 6)
              pixels[o + 2] = toHalf((p >>> 22) & 0x3ff, 5)
            }
          }
          if (lit) {
            activeCount++
            // The whole tile, border included: the game's border texels are its own wrap.
            for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
              const t = z * rowTexels * ny * TILE + (y * TILE + j) * rowTexels + x * TILE + i
              pixels[((ay + j) * width + ax + i) * 4 + 3] = skyVis ? visHalf[r.skyVis![t]] : HALF_ONE
            }
          }
        }
      }
    }
  }
  const means = rows * TILE * width
  for (let k = 0; k < total; k++) {
    const ax = (k % ATLAS_COLUMNS) * TILE
    const ay = Math.floor(k / ATLAS_COLUMNS) * TILE
    const rgb = [0, 0, 0]
    let vis = 0
    for (let n = 0; n < INNER * INNER; n++) {
      const o = ((ay + 1 + Math.floor(n / INNER)) * width + ax + 1 + (n % INNER)) * 4
      for (let c = 0; c < 3; c++) rgb[c] += THREE.DataUtils.fromHalfFloat(pixels[o + c]) * PROBE_MEAN_WEIGHTS[n]
      const v = THREE.DataUtils.fromHalfFloat(pixels[o + 3]) - 1
      vis += v * v * PROBE_MEAN_WEIGHTS[n]
    }
    const o = (means + k) * 4
    for (let c = 0; c < 3; c++) pixels[o + c] = THREE.DataUtils.toHalfFloat(rgb[c])
    // A: 0 buried; else 1 + the probe's mean sky visibility (decoded, squared), 1 without one.
    pixels[o + 3] = pixels[(ay * width + ax) * 4 + 3] === 0 ? 0 : skyVis ? THREE.DataUtils.toHalfFloat(1 + vis) : HALF_ONE
  }
  const irradiance = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
  irradiance.magFilter = irradiance.minFilter = THREE.LinearFilter
  irradiance.generateMipmaps = false
  irradiance.needsUpdate = true
  return { irradiance, columns: ATLAS_COLUMNS, activeCount, total, means, skyVis }
}

/**
 * The tallest atlas the moments may grow it to. Past WebGL2's guaranteed 2048 (the lamp tables keep
 * that budget, `clusteredLights`): the moments are twice the irradiance's rows (Recharge, about
 * 12,400 probes, needs about 1,550), and the viewer's ANGLE D3D11 allows 16384. The headroom left
 * is the occlusion's rows below the atlas (`indirectAo3d.aoRegion`).
 */
const MOMENTS_ATLAS_MAX_HEIGHT = 8192

/** A region as `appendMoments` reads it: its moments slot and, when it has them, its moments. */
type MomentsSource = BakedRegion & { moments?: Uint16Array | null }

/**
 * appendMoments puts every region's moments below everything the atlas already holds (probes,
 * means, lamp tables and gobos), as exported (half floats, the irradiance's frame): probe (x, y, z)
 * of a region is the 16 x 16 tile at texel column x * 16, row block y * 16 of slice z, copied whole,
 * border included, into slot `momentsBase + k` (`momentsSlot`). The lamp data is appended first
 * so its offsets and its row budget stay what they were. Sets `atlas.momentsRow` and answers true;
 * false (the atlas unchanged) when no region has moments or they would not fit, and the shader then
 * keeps its plain path for every region.
 */
export function appendMoments(atlas: BakedAtlas, regions: readonly MomentsSource[]): boolean {
  const sources = regions.filter(r => r.moments && r.momentsBase !== undefined && r.momentsBase >= 0)
  if (!sources.length) return false
  const slots = sources.reduce((n, r) => Math.max(n, r.momentsBase! + r.count.x * r.count.y * r.count.z), 0)
  const image = atlas.irradiance.image as unknown as { data: Uint16Array | Float32Array; width: number; height: number }
  if (image.width !== MOMENTS_COLUMNS * MOMENTS_TILE) return false
  const momentsRow = image.height
  const height = momentsRow + Math.ceil(Math.ceil(slots / 2) / MOMENTS_COLUMNS) * MOMENTS_TILE
  if (height > MOMENTS_ATLAS_MAX_HEIGHT) {
    console.warn(`3D replay: probe moments need ${height} atlas rows (max ${MOMENTS_ATLAS_MAX_HEIGHT}); baked light drawn without the moments test`)
    return false
  }
  const float = image.data instanceof Float32Array
  const data = float ? new Float32Array(image.width * height * 4) : new Uint16Array(image.width * height * 4)
  data.set(image.data)
  for (const r of sources) {
    const [nx, ny, nz] = [r.count.x, r.count.y, r.count.z]
    const rowTexels = nx * MOMENTS_TILE
    const moments = r.moments!
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const at = momentsSlot(r.momentsBase! + x + nx * (y + ny * z), momentsRow)
      for (let j = 0; j < MOMENTS_TILE; j++) for (let i = 0; i < MOMENTS_TILE; i++) {
        const t = (z * rowTexels * ny * MOMENTS_TILE + (y * MOMENTS_TILE + j) * rowTexels + x * MOMENTS_TILE + i) * 2
        const o = ((at.y + j) * image.width + at.x + i) * 4 + at.channel
        data[o] = float ? THREE.DataUtils.fromHalfFloat(moments[t]) : moments[t]
        data[o + 1] = float ? THREE.DataUtils.fromHalfFloat(moments[t + 1]) : moments[t + 1]
      }
    }
  }
  const previous = atlas.irradiance
  const texture = new THREE.DataTexture(data, image.width, height, THREE.RGBAFormat, float ? THREE.FloatType : THREE.HalfFloatType)
  texture.magFilter = previous.magFilter
  texture.minFilter = previous.minFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  previous.dispose()
  atlas.irradiance = texture
  atlas.momentsRow = momentsRow
  return true
}

export { INNER as PROBE_INNER, TILE as PROBE_TILE, MOMENTS_INNER, MOMENTS_TILE, MOMENTS_COLUMNS }
