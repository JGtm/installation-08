// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { sameAndStore, touchArrayValue, trackArrayValue, wrapArrayUniform } from './arrayUniformCache3d'

const VEC4 = 0x8b52
const VEC3 = 0x8b51
const MAT4 = 0x8b5c
const SAMPLER_2D = 0x8b5e

function entry(type: number, size: number) {
  const sent: unknown[] = []
  const u = { id: 'u', type, size, setValue: (_gl: WebGL2RenderingContext, v: unknown) => { sent.push(v) } }
  wrapArrayUniform(u)
  const gl = {} as WebGL2RenderingContext
  return { set: (v: unknown) => u.setValue(gl, v), sent }
}

describe('the per-program array uniform check', () => {
  it('uploads a vec4 table once, again only when an element changes in place', () => {
    // Values a float32 copy would round (1 / 4032, 9.64) must still compare equal.
    const table = [new THREE.Vector4(1 / 4032, 9.64, 3, 4), new THREE.Vector4(5, 6, 7, 8)]
    const u = entry(VEC4, 2)
    u.set(table)
    u.set(table)
    u.set(table)
    expect(u.sent).toHaveLength(1)
    table[1].w = 9
    u.set(table)
    expect(u.sent).toHaveLength(2)
    u.set(table)
    expect(u.sent).toHaveLength(2)
  })

  it('uploads on a switch between two different arrays (two materials sharing a program)', () => {
    const a = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8])
    const b = new Float32Array([1, 2, 3, 4, 5, 6, 7, 0])
    const u = entry(VEC4, 2)
    u.set(a); u.set(b); u.set(a); u.set(a)
    expect(u.sent).toEqual([a, b, a])
  })

  it('reads colors, vec3 and matrices', () => {
    const c = entry(VEC3, 2)
    const colors = [new THREE.Color(1, 0, 0), new THREE.Color(0, 1, 0)]
    c.set(colors); c.set(colors)
    expect(c.sent).toHaveLength(1)
    colors[0].g = 0.5
    c.set(colors)
    expect(c.sent).toHaveLength(2)
    const m = entry(MAT4, 2)
    const mats = [new THREE.Matrix4(), new THREE.Matrix4()]
    m.set(mats); m.set(mats)
    expect(m.sent).toHaveLength(1)
    mats[1].makeTranslation(1, 2, 3)
    m.set(mats)
    expect(m.sent).toHaveLength(2)
  })

  it('leaves sampler arrays and unreadable values to three', () => {
    const s = entry(SAMPLER_2D, 2)
    const tex = [new THREE.Texture(), new THREE.Texture()]
    s.set(tex); s.set(tex)
    expect(s.sent).toHaveLength(2)
    const u = entry(VEC4, 2)
    const odd = [{ foo: 1 }, { foo: 2 }]
    u.set(odd); u.set(odd)
    expect(u.sent).toHaveLength(2)
  })

  it('checks a registered table by identity and version, and uploads after a touch', () => {
    const table = trackArrayValue([new THREE.Vector4(1, 2, 3, 4), new THREE.Vector4(5, 6, 7, 8)])
    const other = [new THREE.Vector4(1, 2, 3, 4), new THREE.Vector4(5, 6, 7, 8)]
    const u = entry(VEC4, 2)
    u.set(table); u.set(table)
    expect(u.sent).toHaveLength(1)
    table[0].x = 9
    touchArrayValue(table)
    u.set(table); u.set(table)
    expect(u.sent).toHaveLength(2)
    // An unregistered array with the same content as before still uploads: the program holds `table`.
    u.set(other)
    expect(u.sent).toHaveLength(3)
    u.set(other)
    expect(u.sent).toHaveLength(3)
    // Back to the registered table: the program holds `other` now.
    u.set(table)
    expect(u.sent).toHaveLength(4)
  })

  it('treats NaN as changed and a short object array as unreadable', () => {
    const cache = new Float64Array(8)
    expect(sameAndStore(cache, [Number.NaN, 0, 0, 0], 4, 2)).toBe(false)
    expect(sameAndStore(cache, [Number.NaN, 0, 0, 0], 4, 2)).toBe(false)
    expect(sameAndStore(cache, [new THREE.Vector4()], 4, 2)).toBeNull()
  })
})
