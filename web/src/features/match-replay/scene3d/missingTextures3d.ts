// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * missingTextures3d.ts — a glTF texture that failed to load is skipped and recorded, never fatal.
 *
 * three's GLTFParser resolves `getDependency('texture', i)` to null when the image fails (its
 * `loadTextureImage` catches every error and returns null, with no log). A caller that then set a
 * property on it threw, and one texture failed the whole map: Live Fire on 0.2.0-rc.7, after three
 * other opens in one session, "map load: TypeError: Cannot set properties of null (setting
 * 'colorSpace')" (load reports mxfhel7z-ft37hs, mxfhgagl-2u73ff; layeredMaterial.ts `load`).
 *
 * `loadTextureOrSkip` is the one place the map's texture readers go through: a null (or a rejected
 * load) is noted with where it was wanted, warned once per place, and handed back as null so the
 * material draws without that map. `missingTexturesSince` gives the load report its list
 * (`loadProfile3d`), so a skipped texture is never a silent drop.
 */
import type * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

/** One texture a load wanted and did not get. */
export interface MissingTexture {
  /** performance.now() when it was noted. */
  at: number
  /** What wanted it: the reader and the material or object name. */
  where: string
  /** The glTF texture index. */
  index: number
  /** The rejection's text, or 'null' when GLTFParser resolved null. */
  reason: string
}

/** The notes kept (the newest): enough for any one load's report. */
const KEPT = 200

const notes: MissingTexture[] = []
const warned = new Set<string>()

/** noteMissingTexture records one texture `where` wanted and did not get, and warns once per `where`. */
export function noteMissingTexture(where: string, index: number, reason = 'null'): void {
  notes.push({ at: typeof performance !== 'undefined' ? performance.now() : 0, where, index, reason })
  if (notes.length > KEPT) notes.splice(0, notes.length - KEPT)
  if (warned.has(where)) return
  warned.add(where)
  console.warn(`3D replay: texture ${index} for ${where} did not load (${reason}); drawn without it`)
}

/**
 * loadTextureOrSkip: glTF texture `index` of `parser`, or null (recorded, `noteMissingTexture`)
 * when the parser could not load it. Never throws for a failed image.
 */
export async function loadTextureOrSkip(parser: GLTFParser, index: number, where: string): Promise<THREE.Texture | null> {
  try {
    const t = (await parser.getDependency('texture', index)) as THREE.Texture | null
    if (!t) noteMissingTexture(where, index)
    return t ?? null
  } catch (error) {
    noteMissingTexture(where, index, error instanceof Error ? error.message : String(error))
    return null
  }
}

/** missingTexturesSince: the notes taken at or after `t0` (performance.now()), oldest first. */
export function missingTexturesSince(t0: number): MissingTexture[] {
  return notes.filter((n) => n.at >= t0)
}

/** Test seam: forget every note and warning. */
export function resetMissingTexturesForTests(): void {
  notes.length = 0
  warned.clear()
}
