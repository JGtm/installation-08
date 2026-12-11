// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'

import { effectDebug, effectDebugReset, effectDebugTarget, registerEffectDebug, systemRow, type EffectDebugSystem } from './effectDebug3d'
import { IDLE_DEBUG_PARTICLES_MAX, idleSkipped, idleSystemDebug } from './idleEffectDebug3d'
import { ParticlePools, POOL_CAPACITY, type EffectFiles } from './particleDraw3d'
import type { IdleSystem, LiveParticle } from './weaponIdleEffects3dModel'

const files = { texture: () => new THREE.Texture() } as unknown as EffectFiles

/** A first-person-only facing sprite (camera mode 1), standing in for the Oddball's flames 029c944c. */
function flames(): IdleSystem {
  return {
    location: 'fx', event: 0, eventFlags: 0, eventDuration: [1, 1], coordinateSystem: 0, cameraMode: 1, flags: 0, sizeScale: 1,
    particle: '029c944c', nearFade: [0.1, 0.2], cameraOffset: -0.05,
    emitter: { flags: 0, appearance: 0, particleFlags: 0, shape: 1, axisScale: [1, 1, 1], direction: [1, 0, 0], startingInterpolant: [0, 0, 0], billboard: 0, properties: {} },
    render: {
      appearance: 0, blendMode: 9, shader: 'd6b89d52', program: 'heat', constants: {},
      textures: ['baseTexture', 'alphaMap', 'paletteTexture', 'heatMap', 'heatPaletteTexture'].map((name) => ({ name, file: `fx-${name}.png`, layers: 1, srgb: false, signed: false })),
    },
  } as IdleSystem
}

function particle(x: number, age: number): LiveParticle {
  return {
    x, y: 0, z: 0, dir: [0, 0, 1], size: 0.1, scaleX: 1, scaleY: 2, angle: 0, r: 2, g: 1, b: 0.5, alpha: 0.8, alphaRaw: 0.8, alphaBlack: 0, alphaWhite: 1,
    palette: 0.25, frame: 0, age, life: 2, intensity: 2, rand0: 0, rand1: 0, mirror: 0,
  }
}

afterEach(() => effectDebugReset())

describe('idleSystemDebug', () => {
  it('lists a first-person pool with k, its half sides after every scale, offsets and the gating state', () => {
    const root = new THREE.Object3D()
    const pools = new ParticlePools(root, 'test', null, false, false, true)
    const s = flames()
    const pool = pools.poolOf('oddball:0:0', s, files)!
    // The rig's frame: k = 0.5, the marker at (1, 2, 3).
    const anchor = new THREE.Matrix4().compose(new THREE.Vector3(1, 2, 3), new THREE.Quaternion(), new THREE.Vector3(0.5, 0.5, 0.5))
    const ps = [particle(0, 0.5), particle(0.2, 1)]
    pools.begin()
    const from = pool.n
    for (const p of ps) pools.write(pool, p, anchor, new THREE.Matrix4())
    const d = idleSystemDebug(s, true, pool, from, ps, anchor, anchor, root.matrixWorld, new THREE.Vector3(1, 2, 5), { scaleA: 1, scaleB: 0.3 })
    expect(d).toMatchObject({ particle: '029c944c', cameraMode: 1, view: 'fp', draw: 'sprite', mode: 'facing', poolExists: true, squished: true, drawn: 2, poolCount: 2, capacity: POOL_CAPACITY, alive: 2, k: 0.5, scaleB: 0.3, rootScale: 1, cameraOffsetTimesK: false, skipped: null })
    expect(d.emitter).toEqual([1, 2, 3])
    expect(d.cameraDistance).toBe(2)
    expect(d.cameraOffset).toBeCloseTo(-0.05)
    expect(d.material?.nearFar).toEqual([0.1, 0.2, 0, 0])
    expect(d.material?.depthWrite).toBe(false)
    expect(d.list).toHaveLength(2)
    const [a, b] = d.list
    // A facing sprite's half sides are aBill: size x scale x k (rect 1).
    expect(a.half).toEqual([0.05, 0.1])
    expect(a.age).toBe(0.25)
    expect(a.intensity).toBe(2)
    expect(a.rgb).toEqual([1, 0.5, 0.25])
    expect(a.rgbWritten).toEqual([2, 1, 0.5])
    expect(a.paletteV).toBe(0.25)
    // The second particle sits 0.2 out in the marker frame: 0.1 in the scene at k 0.5.
    expect(b.local).toEqual([0.2, 0, 0])
    expect(b.offset).toEqual([0.1, 0, 0])
    expect(JSON.parse(JSON.stringify(d))).toEqual(d)
  })

  it('caps the particle list and keeps a skipped row small', () => {
    const root = new THREE.Object3D()
    const pools = new ParticlePools(root, 'test', null, false, false, true)
    const s = flames()
    const pool = pools.poolOf('oddball:0:0', s, files)!
    const ps = Array.from({ length: 20 }, (_, i) => particle(i * 0.01, 0.1))
    pools.begin()
    for (const p of ps) pools.write(pool, p, new THREE.Matrix4(), new THREE.Matrix4())
    const d = idleSystemDebug(s, true, pool, 0, ps, new THREE.Matrix4(), new THREE.Matrix4(), root.matrixWorld, null, { scaleA: 1, scaleB: 1 })
    expect(d.list).toHaveLength(IDLE_DEBUG_PARTICLES_MAX)
    expect(JSON.stringify(d).length).toBeLessThan(3000)
    const skipped = idleSkipped(s, false, 'not shown: camera mode 1 in 3p', null, 1, { scaleA: 1, scaleB: 1 })
    expect(skipped).toMatchObject({ poolExists: false, skipped: 'not shown: camera mode 1 in 3p', view: '3p' })
  })
})

describe('__it3dEffectDebug by particle id', () => {
  it('names the target and matches a row by its particle as well as its effect', () => {
    const pools = new ParticlePools(new THREE.Object3D(), 'test')
    const pool = pools.poolOf('x', flames(), files)!
    const material = pool.mesh.material as THREE.ShaderMaterial
    const rows: EffectDebugSystem[] = []
    const off = registerEffectDebug(() => rows)
    try {
      effectDebug('029c944c')
      expect(effectDebugTarget()).toBe('029c944c')
      const row = (sys: number, particle: string) => ({ ...systemRow('bfcde6cd', sys, 'idle-fp', [], new THREE.Matrix4(), null, NaN, 0, true, material), particle })
      rows.push(row(0, '029c944c'), row(1, '0330b15f'))
      expect(effectDebug('029c944c').systems.map((r) => r.system)).toEqual([0])
      expect(effectDebug('bfcde6cd').systems.map((r) => r.system)).toEqual([0, 1])
    } finally {
      off()
    }
  })
})
