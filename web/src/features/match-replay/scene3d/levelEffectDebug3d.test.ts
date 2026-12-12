// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { effectDebug, effectDebugReset, effectDebugTarget } from './effectDebug3d'
import { haloOf, LEVEL_DEBUG_PARTICLES_MAX, materialFacts, meshFacts, particleRows } from './levelEffectDebug3d'
import type { LiveParticle } from './weaponIdleEffects3dModel'

function particle(over: Partial<LiveParticle> = {}): LiveParticle {
  return {
    x: 0, y: 0, z: 0, dir: [0, 0, 1], size: 0.1, scaleX: 1, scaleY: 8, angle: 0, life: 2, intensity: 35,
    r: 0, g: 0.445, b: 1, alpha: 0.5, alphaRaw: 0.5, alphaBlack: 0, alphaWhite: 1,
    palette: 0, frame: 0, age: 0.25, rand0: 0, rand1: 0, mirror: 0, ...over,
  }
}

describe('levelEffectDebug3d', () => {
  it('haloOf undoes toThree (x, z, -y)', () => {
    expect(haloOf(10.2, 3.33, 13.8)).toEqual([10.2, -13.8, 3.33])
  })

  it('particleRows reads each instance from the pool buffers it was written to', () => {
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(0, 0.8, 0), new THREE.Vector3(0, 0, 0.1)).setPosition(10.2, 3.33, 13.8)
    const matrix = new Float32Array(32)
    m.toArray(matrix, 16)
    const bill = new Float32Array([0, 0, 0, 0, 0.1, 0.8, 0, 0])
    const rows = particleRows([particle({ life: Infinity })], matrix, bill, 1)
    expect(rows).toHaveLength(1)
    const r = rows[0]
    expect(r.halo[0]).toBeCloseTo(10.2, 4)
    expect(r.halo[1]).toBeCloseTo(-13.8, 4)
    expect(r.halo[2]).toBeCloseTo(3.33, 4)
    // The instance's Y column (view up) is Halo +Z.
    expect(r.axisY[2]).toBeCloseTo(0.8, 4)
    expect(r.half).toEqual([0.1, 0.8])
    expect(r.intensity).toBe(35)
    expect(r.life).toBeNull()
    expect(JSON.parse(JSON.stringify(rows))).toEqual(rows)
  })

  it('particleRows lists at most LEVEL_DEBUG_PARTICLES_MAX', () => {
    const n = LEVEL_DEBUG_PARTICLES_MAX + 5
    const rows = particleRows(Array.from({ length: n }, () => particle()), new Float32Array(16 * n), new Float32Array(4 * n), 0)
    expect(rows).toHaveLength(LEVEL_DEBUG_PARTICLES_MAX)
  })

  it('materialFacts and meshFacts are plain values', () => {
    const mat = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, defines: { LIT_SHADER: '' } })
    const f = materialFacts(mat)
    expect(f.blending).toBe('additive')
    expect(f.depthWrite).toBe(false)
    expect(f.defines).toEqual(['LIT_SHADER'])
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(), mat, 4)
    mesh.count = 2
    mesh.frustumCulled = false
    expect(meshFacts(mesh)).toMatchObject({ visible: true, frustumCulled: false, renderOrder: 0, count: 2 })
    // A GLB xy plane is a Halo xz plane: up on Halo z.
    expect(meshFacts(mesh).bounds).toEqual([[-0.5, 0, -0.5], [0.5, 0, 0.5]])
  })

  it('effectDebugTarget is the effect last named while armed', () => {
    effectDebugReset()
    expect(effectDebugTarget()).toBeNull()
    effectDebug('091b7d6f')
    expect(effectDebugTarget()).toBe('091b7d6f')
    effectDebug()
    expect(effectDebugTarget()).toBe('091b7d6f')
    effectDebugReset()
    expect(effectDebugTarget()).toBeNull()
  })
})
