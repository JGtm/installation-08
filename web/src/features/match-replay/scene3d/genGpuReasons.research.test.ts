// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// Research: why the shipped weapon generators stay on the CPU pool (genGpuReasons), read from the
// local build's data/weapons/index.json (never committed; skipped when absent).
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GeneratorParticles } from './particleGenerators3d'
import { genGpuReasons } from './genGpuStep3d'

// The checkout's data, or the main checkout's when this runs in a worktree (.worktrees/<name>).
const INDEX = ['../../../../../data/weapons/index.json', '../../../../../../../data/weapons/index.json'].map((p) => resolve(__dirname, p)).find(existsSync) ?? ''

function generators(v: unknown, out: Map<string, GeneratorParticles>): void {
  if (Array.isArray(v)) { for (const x of v) generators(x, out); return }
  if (!v || typeof v !== 'object') return
  const o = v as { kind?: string; particles?: GeneratorParticles; name?: string; shader?: string }
  if (o.kind === 'particles' && o.particles) out.set(`${o.name}:${o.shader}:${JSON.stringify(o.particles).length}`, o.particles)
  for (const x of Object.values(o)) generators(x, out)
}

describe.skipIf(!INDEX)('genGpuReasons over the weapon generators', () => {
  it('counts each reason', () => {
    const all = new Map<string, GeneratorParticles>()
    generators(JSON.parse(readFileSync(INDEX, 'utf8')), all)
    const first: Record<string, number> = {}, any: Record<string, number> = {}
    let gpu = 0
    for (const pg of all.values()) {
      const why = genGpuReasons(pg)
      if (!why.length) { gpu++; continue }
      first[why[0]] = (first[why[0]] ?? 0) + 1
      for (const w of why) any[w] = (any[w] ?? 0) + 1
    }
    console.info(JSON.stringify({ generators: all.size, gpu, first, any }))
    expect(all.size).toBeGreaterThan(0)
  })
})
