// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The placed level effects' rows for the effect instrument (`window.__it3dEffectDebug`,
 * effectDebug3d). `LevelEffects3dLayer` records them only while the instrument is armed and only for
 * the effect id last asked for by name (`effectDebugTarget`), so nothing is spent otherwise:
 *
 *   __it3dEffectDebug('091b7d6f')   // arms, names the effect
 *   __it3dEffectDebug('091b7d6f')   // the last frame's rows: one per placement and system
 *
 * Each row's `level` holds plain numbers and strings only (no three.js objects): the system's draw
 * path (CPU pool, GPU pool, or skipped and why), its material's blending and depth state, its mesh's
 * visible/frustumCulled/renderOrder, and up to LEVEL_DEBUG_PARTICLES_MAX live particles, each with
 * its drawn center in Halo axes (the map's root space, `toThree` undone), its quad's drawn axes,
 * size, half sides, color at intensity, alphas, age and lifespan.
 */
import type * as THREE from 'three'
import type { LiveParticle } from './weaponIdleEffects3dModel'

/** The most particles one row lists (the rest are counted in `particles`). */
export const LEVEL_DEBUG_PARTICLES_MAX = 24

type V3 = [number, number, number]

/** One live particle as drawn this frame. */
export interface LevelParticleRow {
  /** The drawn center (the pool's instance translation: center offset included), Halo axes. */
  halo: V3
  /** The instance matrix's X and Y columns (Halo axes): a 'perpendicular' or mesh instance's drawn axes, its size in their lengths; identity for a camera-facing quad. */
  axisX: V3
  axisY: V3
  size: number
  scaleX: number
  scaleY: number
  /** The pool's written half sides (aBill x, y: anchor scale and sprite rect included). */
  half: [number, number]
  /** Linear color at the game's intensity (`emissionLevel` applied), and the intensity property. */
  rgb: V3
  intensity: number | null
  /** The alpha the draw takes (intensity-alpha bit applied), alpha x alpha2, and the black/white points. */
  alpha: number
  alphaRaw: number
  alphaBW: [number, number]
  age: number
  /** Lifespan (s); null: forever. */
  life: number | null
}

/** A system's draw path this frame. */
export type LevelDrawPath = 'cpu' | 'gpu' | 'skipped'

export interface LevelMaterialFacts {
  name: string
  blending: string
  blendSrc: number
  blendDst: number
  transparent: boolean
  depthTest: boolean
  depthWrite: boolean
  side: number
  /** The program's define names (the variant it links). */
  defines: string[]
}

export interface LevelMeshFacts {
  name: string
  visible: boolean
  frustumCulled: boolean
  renderOrder: number
  /** Instances drawn (an InstancedMesh's `count`, the last frame's); null for a plain mesh. */
  count: number | null
  /** The drawn geometry's own bounds (mesh file axes turned back to Halo: x, -z, y), [min, max]: which axis a mesh particle is long on. */
  bounds: [V3, V3] | null
}

export interface LevelSystemDebug {
  placement: number
  /** The placement's origin, Halo axes. */
  origin: V3
  particle: string
  shader: string
  program: string | null
  billboard: number
  model: string | null
  path: LevelDrawPath
  /** Why the system drew nothing this frame (skipped or culled); null when it played. */
  skipped: string | null
  /** The pool's mode ('perpendicular', 'facing', 'mesh', ...); null without a CPU pool. */
  mode: string | null
  /** The pool's prt3 center offset (`Pool.centerOffset`) and sprite rect halves. */
  centerOffset: [number, number] | null
  rectHalf: [number, number] | null
  ready: boolean | null
  material: LevelMaterialFacts | null
  mesh: LevelMeshFacts | null
  /** A GPU pool's play rows this frame and its capacity. */
  gpuPlays: number | null
  gpuCapacity: number | null
  list: LevelParticleRow[]
}

const BLENDING: Readonly<Record<number, string>> = { 0: 'none', 1: 'normal', 2: 'additive', 3: 'subtractive', 4: 'multiply', 5: 'custom' }

/** r4: rounded to 4 decimals (small JSON). */
export function r4(v: number): number {
  // + 0 turns -0 into 0 (JSON writes both as 0).
  return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 + 0 : v
}

/** haloOf: a point or vector in the map root's space (GLB axes, `toThree`'s output) in Halo axes. */
export function haloOf(x: number, y: number, z: number): V3 {
  return [r4(x), r4(-z), r4(y)]
}

/** materialFacts: the material's blend and depth state as plain values. */
export function materialFacts(m: THREE.Material): LevelMaterialFacts {
  const defines = (m as THREE.ShaderMaterial).defines
  return {
    name: m.name || m.type,
    blending: BLENDING[m.blending] ?? String(m.blending),
    blendSrc: m.blendSrc,
    blendDst: m.blendDst,
    transparent: m.transparent,
    depthTest: m.depthTest,
    depthWrite: m.depthWrite,
    side: m.side,
    defines: defines ? Object.keys(defines) : [],
  }
}

/** meshFacts: the mesh's draw flags as plain values. */
export function meshFacts(mesh: THREE.Mesh): LevelMeshFacts {
  const count = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : null
  const g = mesh.geometry
  // Once per geometry (three.js keeps it); a particle mesh is small.
  if (g && !g.boundingBox && g.getAttribute('position')) g.computeBoundingBox()
  const b = g?.boundingBox ?? null
  // Halo y is -GLB z, so the GLB max z gives the Halo min y.
  const bounds: [V3, V3] | null = b ? [haloOf(b.min.x, b.min.y, b.max.z), haloOf(b.max.x, b.max.y, b.min.z)] : null
  return { name: mesh.name, visible: mesh.visible, frustumCulled: mesh.frustumCulled, renderOrder: mesh.renderOrder, count, bounds }
}

/**
 * particleRows lists the particles written to a pool this frame, instances [from, from +
 * particles.length): `matrix` the pool's instance matrices (16 floats each, root space), `bill` its
 * aBill (4 floats each). At most LEVEL_DEBUG_PARTICLES_MAX.
 */
export function particleRows(particles: readonly LiveParticle[], matrix: ArrayLike<number>, bill: ArrayLike<number>, from: number): LevelParticleRow[] {
  const out: LevelParticleRow[] = []
  const n = Math.min(particles.length, LEVEL_DEBUG_PARTICLES_MAX)
  for (let k = 0; k < n; k++) {
    const p = particles[k]
    const i = from + k
    const e = (j: number) => matrix[16 * i + j] ?? 0
    out.push({
      halo: haloOf(e(12), e(13), e(14)),
      axisX: haloOf(e(0), e(1), e(2)),
      axisY: haloOf(e(4), e(5), e(6)),
      size: r4(p.size),
      scaleX: r4(p.scaleX),
      scaleY: r4(p.scaleY),
      half: [r4(bill[4 * i] ?? 0), r4(bill[4 * i + 1] ?? 0)],
      rgb: [r4(p.r), r4(p.g), r4(p.b)],
      intensity: p.intensity === undefined ? null : r4(p.intensity),
      alpha: r4(p.alpha),
      alphaRaw: r4(p.alphaRaw),
      alphaBW: [r4(p.alphaBlack), r4(p.alphaWhite)],
      age: r4(p.age),
      life: p.life === undefined || !Number.isFinite(p.life) ? null : r4(p.life),
    })
  }
  return out
}
