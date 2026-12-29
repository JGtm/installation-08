// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// @vitest-environment node
/**
 * What goes into the host's package: the same three patch as the app, and not the draw thread.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { expect, it } from 'vitest'

import embedConfig from '../../vite.embed.config.ts'

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const names = (plugins: unknown): string[] => [plugins].flat(3).map((p) => (p as { name: string }).name)

it('patches three for the page and for the workers', () => {
  expect(names(embedConfig.plugins)).toContain('it3d-three-internals')
  expect(embedConfig.worker?.format).toBe('es')
  expect(names(embedConfig.worker?.plugins?.())).toContain('it3d-three-internals')
})

/** The source file `spec` names from `from`, or null for a package or a file that is no script. */
function resolveSource(from: string, spec: string): string | null {
  const bare = spec.split('?')[0]
  const base = bare.startsWith('@/') ? path.join(src, bare.slice(2)) : bare.startsWith('.') ? path.resolve(path.dirname(from), bare) : null
  if (base === null) return null
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((f) => /\.tsx?$/.test(f) && fs.existsSync(f)) ?? null
}

/** Every source the package's entry reaches: what it imports and the workers it starts. Types pull nothing in. */
function reached(entry: string): Set<string> {
  const seen = new Set<string>()
  const queue = [entry]
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const workers = [...code.matchAll(/new URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url/g)].map((m) => m[1])
    for (const spec of [...ts.preProcessFile(code, true, true).importedFiles.map((f) => f.fileName), ...workers]) {
      const next = resolveSource(file, spec)
      if (next) queue.push(next)
    }
  }
  return seen
}

it('keeps the draw thread and its view out of the package', () => {
  const files = [...reached(path.join(src, 'embed/entry.ts'))].map((f) => path.basename(f))
  // The walk does reach the scene and the workers it starts.
  expect(files).toEqual(expect.arrayContaining(['replayScene3d.ts', 'cullAnswerWorker3d.ts', 'ragdollWorker3d.ts', 'surfaceCasterWorker3d.ts']))
  for (const out of ['drawWorker.ts', 'drawSession.ts', 'drawClient.ts', 'DrawThread3DView.tsx']) expect(files).not.toContain(out)
}, 60_000)
