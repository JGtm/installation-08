// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * sharedResources3d.guard.test.ts — NO GPU RESOURCE KEPT AT MODULE LEVEL OUTSIDE `sharedResource`.
 *
 * A geometry, material, texture or render target held by a module variable outlives every scene; the
 * first renderer that draws it leaves its `dispose` listener on it, and with it the renderer, its
 * WebGL context and the scene it drew, after the session is released. Such a resource is declared
 * with `sharedResource(make)` (`sharedResources3d.ts`), which `releaseSceneSession` disposes. This
 * guard reads every source of the web app and refuses a module-level declaration that makes one
 * (`const X = new THREE.SphereGeometry(...)`) or holds one (`let x: THREE.ShaderMaterial | null`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** The three.js classes that own GPU memory (and so receive a renderer's `dispose` listener). */
const GPU_CLASS = String.raw`THREE\.[A-Za-z0-9]*(?:Geometry|Material|Texture|RenderTarget|Mesh|Points|Sprite|Line|LineSegments)\b`
const MAKES = new RegExp(String.raw`^(?:export\s+)?(?:const|let|var)\s+\w+(?:\s*:[^=]+)?\s*=\s*new\s+${GPU_CLASS}`)
const HOLDS = new RegExp(String.raw`^(?:export\s+)?(?:let|var)\s+\w+\s*:[^=]*${GPU_CLASS}`)

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

/** offenders lists `file:line` for each module-level line that makes or holds a GPU resource. */
export function offenders(files: readonly { name: string; text: string }[]): string[] {
  const out: string[] = []
  for (const { name, text } of files) {
    text.split(/\r?\n/).forEach((line, i) => {
      if (MAKES.test(line) || HOLDS.test(line)) out.push(`${name}:${i + 1}`)
    })
  }
  return out
}

describe('module-level GPU resources', () => {
  it('recognizes a resource made or held at module level, and leaves the rest alone', () => {
    const file = (text: string) => offenders([{ name: 'f.ts', text }])
    expect(file('const UNIT = new THREE.SphereGeometry(1, 8, 6)')).toEqual(['f.ts:1'])
    expect(file('let material: THREE.ShaderMaterial | null = null')).toEqual(['f.ts:1'])
    expect(file('export const QUAD = new THREE.Mesh(g, m)')).toEqual(['f.ts:1'])
    expect(file('const UP = new THREE.Vector3(0, 1, 0)')).toEqual([])
    expect(file('const unitSphere = sharedResource(() => new THREE.SphereGeometry(1, 8, 6))')).toEqual([])
    expect(file('  const m = new THREE.ShaderMaterial({})')).toEqual([])
  })

  it('none in the web app: they go through sharedResource', () => {
    const files = sources(SRC).map((full) => ({ name: path.relative(SRC, full), text: fs.readFileSync(full, 'utf8') }))
    expect(files.length).toBeGreaterThan(100)
    expect(offenders(files)).toEqual([])
  })
})
