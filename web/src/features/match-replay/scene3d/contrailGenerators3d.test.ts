// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { contrailEmit, contrailStart, contrailUpdate, Contrails, type ContrailMaterial, type ContrailState } from './contrailGenerators3d'
import type { EffectFiles } from './particleDraw3d'

const one = { constant: 1 }
const material = (): ContrailMaterial => ({
  ints: { max_count: 32 },
  floats: { lifetime: [2], max_segment_length: [1], system_center_offset: [0, 0, 0], basis_system_length: [1] },
  properties: {
    system_scale1: one, system_scale2: one, system_alpha: one, segment_width: { constant: 0.5 }, segment_lifetime: one,
    segment_scale1: one, segment_scale2: one, segment_alpha: one, alpha_black_point: { constant: 0 }, alpha_white_point: one,
  },
  functions: [], colors: [[1, 0.5, 0.25]], colorProperties: { system_color: { constant: 0, from: 0, to: 0 } },
  textures: { baseMap: { name: 'baseMap', file: 'b', layers: 1, srgb: true, signed: false, mono: false } },
})
const state = (): ContrailState => ({
  world: new THREE.Vector3(), k: 1, time: 0, age: 0, seed: 1, chain: 0, sysRand: 0, segs: [], laid: 0, last: new THREE.Vector3(),
  total: 0, scale: 1, step: 0, width: 0, color: [1, 1, 1], alpha: 1, points: [0, 1],
})

describe('contrail replay', () => {
  it('lays segments max_segment_length apart toward the emitter, newest last, and drops them by age', () => {
    const m = material(), st = state()
    contrailStart(m, st, new THREE.Vector3())
    expect(st.segs).toHaveLength(2)
    const E = new THREE.Vector3(3, 0, 0)
    contrailEmit(m, st, E, 0.01)
    contrailUpdate(m, st, E, 0.01)
    expect(st.segs.map((s) => s.pos.x)).toEqual([0, 1, 2, 3])
    expect(st.segs.map((s) => s.u)).toEqual([0, 1, 2, 3])
    // d15a1738 L2018: min(|E - P|, maxLen) + maxLen x (count - 1 - gap), then each new step (the program's sum, not the strip's length).
    expect(st.total).toBe(4)
    expect(st.segs[1].width).toBe(0.5)
    contrailUpdate(m, st, E, 1.1)
    contrailEmit(m, st, E, 0.01)
    expect(st.segs).toHaveLength(0)
  })

  it('keeps the head on a slow emitter until it is a max_segment_length from the last laid point', () => {
    const m = material(), st = state()
    contrailStart(m, st, new THREE.Vector3())
    const E = new THREE.Vector3(0.4, 0, 0)
    contrailEmit(m, st, E, 0.01)
    contrailUpdate(m, st, E, 0.01)
    expect(st.segs.map((s) => s.pos.x)).toEqual([0, 0.4])
    expect(st.segs[1].attached).toBe(true)
  })

  it('keeps a strip with the plays\' program key, outside the scene', () => {
    const tex = new THREE.Texture(); tex.image = { width: 1, height: 1 }
    const contrails = new Contrails(new THREE.Group())
    contrails.setFiles({ texture: () => tex } as unknown as EffectFiles)
    contrails.begin()
    expect(contrails.play('one', { kind: 'contrail', blend: 3, contrail: material() }, new THREE.Matrix4(), 0, 1)).toBe(true)
    const drawn = (contrails as unknown as { plays: Map<string, { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> }> }).plays.get('one')!.mesh.material
    const key = (m: THREE.ShaderMaterial) => [m.vertexShader, m.fragmentShader, JSON.stringify(m.defines), m.transparent, m.side, m.forceSinglePass, m.blending]
    expect(key(contrails.keeper.material)).toEqual(key(drawn))
    expect(contrails.keeper.parent).toBeNull()
    contrails.end()
    contrails.begin(); contrails.end()
    expect((contrails as unknown as { plays: Map<string, unknown> }).plays.size).toBe(0)
    contrails.dispose()
  })
})
