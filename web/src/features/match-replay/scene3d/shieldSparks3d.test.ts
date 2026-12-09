// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { newPlay, simplexGradient } from './particleGenerators3d'
import { breakParticles } from './shieldSparks3d'
import * as THREE from 'three'

describe('the shield break sparks', () => {
  it("reads the break event's particle generators, none when the library has none", () => {
    const gen = { kind: 'particles', particles: { ints: {}, floats: {} }, delay: [0, 0], duration: [2, 2] }
    expect(breakParticles({ shield_events: { events: { break: { particles: [gen, { kind: 'trail' }] } } } })).toEqual([gen])
    expect(breakParticles({ shield_events: { events: { break: { generators: [] } } } })).toEqual([])
    expect(breakParticles({})).toBeNull()
  })

  it('the noise gradient is finite, deterministic and smooth', () => {
    const p = new THREE.Vector3(16.3, 16.7, 17.1).multiplyScalar(4)
    const g = simplexGradient(p.x, p.y, p.z).clone()
    expect(g.length()).toBeGreaterThan(0)
    expect(Number.isFinite(g.x + g.y + g.z)).toBe(true)
    // Deterministic, and smooth: a tiny step changes it a little.
    expect(simplexGradient(p.x, p.y, p.z).distanceTo(g)).toBe(0)
    expect(simplexGradient(p.x + 1e-4, p.y, p.z).distanceTo(g)).toBeLessThan(0.01)
  })

  it('a play can read its system age over its emission window, and carries its team color', () => {
    const team = new THREE.Color(0.1, 0.4, 1)
    const st = newPlay(new THREE.Vector3(), 1, 7, 1 / 2, team)
    expect(st.ageScale).toBe(0.5)
    expect(st.team).toBe(team)
    expect(newPlay(new THREE.Vector3(), 1, 7).ageScale).toBe(1)
  })
})
