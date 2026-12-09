// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { trailEmit, trailStart, trailUpdate, Trails } from './trailGenerators3d'

const inputs = { scaleA: 1, scaleB: 1 }
const material = () => ({ ints: { max_count: 32 }, floats: { lifetime: [1], maxSegmentLength: [1], maxTrailLength: [100], initialSegmentWidth: [1] }, properties: {}, functions: [], colors: [], uv: 'distance', textures: { baseMap: { file: 'test', layers: 1 } } })

describe('trail replay', () => {
  it('lays segments along the emitter path and kills them by age', () => {
    const m = material(), st: any = { seed: 1, age: 0 }
    trailStart(m, st, new THREE.Vector3(), inputs)
    trailUpdate(m, st, 0, inputs)
    trailEmit(m, st, new THREE.Vector3(3, 0, 0), inputs)
    expect(st.segs.map((s: any) => s.pos.x)).toEqual([3, 2, 1, 0])
    trailUpdate(m, st, 1.1, inputs)
    trailUpdate(m, st, 0, inputs)
    expect(st.segs.every((s: any) => s.age > 1)).toBe(true)
  })

  it('restarts at the emitter on a backward seek or a large jump', () => {
    const tex = new THREE.Texture(); tex.image = { width: 1, height: 1 }
    const trails = new Trails(new THREE.Group(), { texture: () => tex })
    const gen = { trail: material(), blend: 0 }
    const play = (x: number, t: number) => trails.play('one', gen, new THREE.Matrix4().makeTranslation(x, 0, 0), t, inputs, 1)
    play(0, 1); play(3, 1.1)
    expect((trails as any).plays.get('one').st.segs.length).toBeGreaterThan(2)
    play(10, 0.5)
    expect((trails as any).plays.get('one').st.segs).toHaveLength(2)
    play(20, 1)
    expect((trails as any).plays.get('one').st.segs).toHaveLength(2)
    trails.dispose()
  })

  it('keeps a strip with the plays\' program key, outside the scene, after every play has ended', () => {
    const tex = new THREE.Texture(); tex.image = { width: 1, height: 1 }
    const root = new THREE.Group()
    const trails = new Trails(root, { texture: () => tex })
    trails.begin()
    trails.play('one', { trail: material(), blend: 0 }, new THREE.Matrix4(), 1, inputs, 1)
    const drawn = (trails as any).plays.get('one').mesh.material as THREE.ShaderMaterial
    const k = trails.keeper.material
    // What three's program key reads off these materials: the same for both.
    const key = (m: THREE.ShaderMaterial) => [m.vertexShader, m.fragmentShader, JSON.stringify(m.defines), m.transparent, m.side, m.forceSinglePass, m.blending]
    expect(key(k)).toEqual(key(drawn))
    expect(trails.keeper.parent).toBeNull()
    let disposed = false
    k.addEventListener('dispose', () => { disposed = true })
    trails.begin(); trails.end() // the play is not seen: it ends, its material is disposed
    expect((trails as any).plays.size).toBe(0)
    expect(disposed).toBe(false)
    trails.dispose()
    expect(disposed).toBe(true)
  })
})
