// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * kindVariant3d.ts — ONE MATERIAL INSTANCE PER KIND OF OBJECT IT IS DRAWN ON.
 *
 * three r170's `setProgram` keeps, per material, the program inputs of its last draw and compares
 * them with the object drawn now: skinning, instancing (its color, its morph texture), batching (its
 * color texture), morph targets. One material drawn in turn on a plain mesh and a skinned (or
 * instanced, or batched) one flips `needsProgramChange` at every switch, and three re-runs
 * `getParameters` and the program-key join to land on the program it already has for that kind:
 * every draw. A material per kind keeps each instance's inputs constant, so the check passes.
 *
 * NO NEW PROGRAM: three caches programs by key (`WebGLPrograms.getProgramCacheKey`): the shader id
 * (a ShaderMaterial's ids come from its source text, `WebGLShaderCache`), the defines, the program
 * parameters and `customProgramCacheKey()` (by default `onBeforeCompile.toString()`). A clone with
 * the same source, defines, fields and compile hooks has the same key for the same kind of object:
 * it finds the program the shared material already linked. Its first draw (or the warm-up's
 * compile) runs `getParameters` once for it, no link.
 */
import * as THREE from 'three'

/**
 * drawKindOf: the program inputs `setProgram` reads from object `o` itself (not its material):
 * batching and its color texture, instancing and its color and morph texture, skinning, and the
 * geometry's morph attributes. Two objects of one kind never flip a material's program check.
 */
export function drawKindOf(o: THREE.Object3D): string {
  let kind: string
  const batched = o as unknown as { isBatchedMesh?: boolean; colorTexture?: THREE.DataTexture | null }
  const instanced = o as THREE.InstancedMesh
  if (batched.isBatchedMesh) kind = batched.colorTexture ? 'batched+color' : 'batched'
  else if (instanced.isInstancedMesh) kind = `instanced${instanced.instanceColor ? '+color' : ''}${instanced.morphTexture ? '+morph' : ''}`
  else if ((o as THREE.SkinnedMesh).isSkinnedMesh) kind = 'skinned'
  else kind = 'mesh'
  const morphs = (o as THREE.Mesh).geometry?.morphAttributes
  if (morphs) {
    const count = (morphs.position ?? morphs.normal ?? morphs.color)?.length ?? 0
    if (count > 0) kind += `|morph${morphs.position ? 'p' : ''}${morphs.normal ? 'n' : ''}${morphs.color ? 'c' : ''}${count}`
  }
  return kind
}

/** Each base material's instances by kind; the base itself serves the first kind asked for. */
const VARIANTS = new WeakMap<THREE.Material, Map<string, THREE.Material>>()

/**
 * kindVariant: `base`'s instance for objects of `o`'s kind (`drawKindOf`). The first kind asked
 * for gets `base` itself; another gets a clone made once, with the same fields, defines and compile
 * hooks, and, for a ShaderMaterial, `base`'s own uniforms object: a value set on `base` reaches every
 * instance. A material drawn only through `kindVariant` never changes kind between draws.
 * Anything that would change the program (`needsUpdate`, a define) goes through `eachVariant`.
 */
export function kindVariant<M extends THREE.Material>(base: M, o: THREE.Object3D): M {
  const kind = drawKindOf(o)
  let byKind = VARIANTS.get(base)
  if (!byKind) {
    byKind = new Map([[kind, base]])
    VARIANTS.set(base, byKind)
    return base
  }
  let m = byKind.get(kind)
  if (!m) {
    m = cloneSharing(base)
    byKind.set(kind, m)
  }
  return m as M
}

/** eachVariant calls `fn` on `base` and on every instance made from it. */
export function eachVariant(base: THREE.Material, fn: (m: THREE.Material) => void): void {
  const byKind = VARIANTS.get(base)
  if (!byKind) { fn(base); return }
  for (const m of byKind.values()) fn(m)
}

/** disposeVariants disposes `base`'s instances (not `base` itself) and forgets them. */
export function disposeVariants(base: THREE.Material): void {
  const byKind = VARIANTS.get(base)
  if (!byKind) return
  for (const m of byKind.values()) if (m !== base) m.dispose()
  VARIANTS.delete(base)
}

/** cloneSharing: a copy of `base` with its compile hooks and (a ShaderMaterial's) uniforms object shared. */
function cloneSharing<M extends THREE.Material>(base: M): M {
  // `clone` copies `userData` through JSON (a material's textures can live there): kept by reference.
  const saved = base.userData
  base.userData = {}
  let m: M
  try { m = base.clone() as M } finally { base.userData = saved }
  m.userData = saved
  m.onBeforeCompile = base.onBeforeCompile
  m.customProgramCacheKey = base.customProgramCacheKey
  const shader = base as unknown as THREE.ShaderMaterial
  if (shader.isShaderMaterial) (m as unknown as THREE.ShaderMaterial).uniforms = shader.uniforms
  return m
}
