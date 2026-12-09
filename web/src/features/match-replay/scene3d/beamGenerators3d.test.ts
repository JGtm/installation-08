// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { Beams, beamMaterial, beamSeconds, beamStart, beamUpdate, type BeamEntry, type BeamMaterial, type BeamPlay } from './beamGenerators3d'
import { warmDrawn } from './compileReady3d'

const tex = { file: 'fx-test.png', layers: 1, srgb: true, name: 'baseMap', signed: false }

/** A tether-like beam: 8 segments, constant width, no displacement, intensity 10 at input 0 = 0 falling to 0 at 1. */
function material(extra: Partial<BeamMaterial> = {}): BeamMaterial {
  return {
    ints: { beamShape: 0, beamNumSides: 2, max_count: 8, min_count: 8, initialCount: 4 },
    floats: { lifetime: [1], segmentsPerWU: [1], fadeFeathering: [1] },
    properties: {
      segmentWidth: { constant: 0.1 }, segmentWidth2: { constant: 1 }, baseFade: { constant: 1 },
      headFade: { constant: 0 }, tailFade: { constant: 0 }, intensity: { input: 0, function: 0 },
    },
    colorProperties: { tint1: { constant: 0, from: 0, to: 0 }, tint2: { constant: 0, from: 0, to: 0 } },
    functions: [{ type: 4, domainMax: 1e30, rangeMin: 10, rangeMax: 0, flags: 0, exclusionMin: 0, exclusionMax: 0, coefs: [1, 0, 0, 0, 0, 0, 0, 0] }],
    colors: [[1, 1, 1]],
    textures: { baseMap: tex, alphaMap: { ...tex, name: 'alphaMap' } },
    ...extra,
  }
}

const entry = (m = material()): BeamEntry => ({ kind: 'beam', name: '0c9507ce', shader: '77cd5bb3', blend: 9, maxLifetime: 1, delay: [0, 0], duration: [2, 2], beam: m })
const files = () => {
  const t = new THREE.Texture()
  t.image = { width: 4, height: 4 }
  return { texture: () => t }
}
const play = (): BeamPlay => ({ world: new THREE.Vector3(), k: 1, age: 0, rng: { x: 1 }, sysRand: 0.5, p0: new THREE.Vector3(), p1: new THREE.Vector3(),
  c0: new THREE.Vector3(), c1: new THREE.Vector3(), len: 0, n: 0, width: 0, intensity: 0, frame: 0, color: [1, 1, 1], overrideMode: 0, segs: [] })
const inputs = { scaleA: 1, scaleB: 1, cameraDistance: 0 }
const X = new THREE.Vector3(1, 0, 0)

describe('beam generators', () => {
  it('lays the segments along the straight spline from the emitter to the goal', () => {
    const m = material(), st = play()
    beamStart(m, st, new THREE.Vector3(), new THREE.Vector3(7, 0, 0), X, X, [0, st.sysRand, 0, 1, 1])
    expect(st.n).toBe(8) // min(max_count 8, max(min_count 8, floor(1 x 7)))
    beamUpdate(m, st, 0, new THREE.Vector3(), inputs)
    // Zero tensions put both control points on the ends: the cubic Bezier eases, x = 7 (3u² - 2u³).
    st.segs.slice(0, st.n).forEach((s, i) => {
      const u = i / 7
      expect(s.pos.x).toBeCloseTo(7 * (3 * u * u - 2 * u * u * u))
    })
    expect(st.segs.every((s) => s.pos.y === 0 && s.pos.z === 0)).toBe(true)
    expect(st.width).toBeCloseTo(0.1)
  })

  it('reads the system state properties at the system age (d753b777 input 0)', () => {
    const m = material(), st = play()
    beamStart(m, st, new THREE.Vector3(), new THREE.Vector3(7, 0, 0), X, X, [0, st.sysRand, 0, 1, 1])
    expect(st.intensity).toBeCloseTo(10)
    beamStart(m, st, new THREE.Vector3(), new THREE.Vector3(7, 0, 0), X, X, [0.5, st.sysRand, 0, 1, 1])
    expect(st.intensity).toBeCloseTo(5)
  })

  it('lives its lifetime within its event', () => {
    expect(beamSeconds(entry())).toBe(1)
    expect(beamSeconds({ ...entry(), duration: [0.5, 0.5] })).toBe(0.5)
  })

  it('lives its event when neither its lifetime nor its max lifetime is set (the Sentinel Beam 47e3fdc4)', () => {
    const m = material({ floats: { lifetime: [0], segmentsPerWU: [1] } })
    expect(beamSeconds({ ...entry(m), maxLifetime: 0, duration: [0.06, 0.06] })).toBeCloseTo(0.06)
  })

  it('takes the alpha from the base map when the shader declares no alpha map (b3afcad4, 9d266e7e)', () => {
    const own = beamMaterial(entry(), files())!
    expect(own.uniforms.uMode.value.z).toBe(0)
    const m = material({ missing: ['alphaMap_texture_transform', 'alphaTextureBlackPoint'] })
    m.textures = { baseMap: tex, paletteMap: { ...tex, name: 'paletteMap' } }
    const sentinel = beamMaterial({ ...entry(m), shader: 'b3afcad4' }, files())!
    expect(sentinel.uniforms.uMode.value.x).toBe(1)
    expect(sentinel.uniforms.uMode.value.y).toBe(0)
    expect(sentinel.uniforms.uMode.value.z).toBe(1)
  })

  it('samples a palette only when the shader declares one, and remaps the alpha only when it declares the black point', () => {
    const a = beamMaterial(entry(), files())!
    expect(a.uniforms.uMode.value.x).toBe(0)
    expect(a.uniforms.uMode.value.y).toBe(0)
    const m = material({ floats: { lifetime: [1], alphaTextureBlackPoint: [0.01], alphaTextureWhitePoint: [1] } })
    m.textures = { ...m.textures, paletteMap: { ...tex, name: 'paletteMap' } }
    const b = beamMaterial(entry(m), files())!
    expect(b.uniforms.uMode.value.x).toBe(1)
    expect(b.uniforms.uMode.value.y).toBe(1)
    expect(b.blending).toBe(THREE.CustomBlending)
    expect(b.blendDst).toBe(THREE.OneFactor) // blend 9: additive
    // 773643c4 declares its black point at 0: still remapped (1bd1626f).
    const c = beamMaterial(entry(material({ floats: { lifetime: [1], alphaTextureBlackPoint: [0], alphaTextureMidPoint: [0.5], alphaTextureWhitePoint: [1] } })), files())!
    expect(c.uniforms.uMode.value.y).toBe(1)
  })

  it('makes the strip at load, draws it from the emitter to the goal, and gives it back when the play ends', () => {
    const root = new THREE.Group()
    const beams = new Beams(root)
    const gen = entry()
    const f = files()
    beams.prepare(gen, f)
    const [strip] = beams.strips() as THREE.Mesh<THREE.BufferGeometry>[]
    expect(strip.parent).toBe(root)
    expect(strip.visible).toBe(false)
    expect(warmDrawn.has(strip)).toBe(true)
    expect(strip.geometry.drawRange.count).toBe(6) // the warm-up's degenerate quad
    const from = new THREE.Matrix4().makeTranslation(0, 0, 0), to = new THREE.Matrix4().makeTranslation(7, 0, 0)
    beams.begin()
    expect(beams.play('one', gen, f, from, to, 0.25, inputs, 1)).toBe(true)
    beams.end()
    expect(beams.strips()).toHaveLength(1) // the prepared strip, no other
    expect(strip.visible).toBe(true)
    expect(strip.geometry.drawRange.count).toBe(7 * 6)
    const center = strip.geometry.getAttribute('aCenter')
    expect(center.getX(14)).toBeCloseTo(7) // the last segment at the goal (three axes: x stays x)
    // A second beam at once gets its own strip; past its life a play draws nothing.
    beams.begin()
    beams.play('one', gen, f, from, to, 0.3, inputs, 1)
    beams.play('two', gen, f, from, to, 0.1, inputs, 2)
    beams.end()
    expect(beams.strips()).toHaveLength(2)
    beams.begin()
    expect(beams.play('one', gen, f, from, to, 1.5, inputs, 1)).toBe(false)
    beams.end()
    expect(strip.visible).toBe(false)
    beams.dispose()
    expect(strip.parent).toBeNull()
  })
})
