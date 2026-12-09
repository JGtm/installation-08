// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { parseTranslocatorScreen, screenStateAt, TranslocatorScreenPass, type TranslocatorScreenEntry } from './translocatorScreen3d'

const tex = (file: string, signed = false) => ({ file, srgb: !signed, signed })

/** The library's entry for sefc 0d2f4837 (mat 86fdd6cb), as the gamefiles test reads it. */
const ENTRY = {
  effect: '86f92e61',
  screen: '0d2f4837',
  values: {
    Alpha_Pow: [1.25], Final_Mult: [0], Tex_01_UV_Dist: [0.033], Texture01_Pow: [1], Texture01_color: [0, 0.165, 0.913], Texture01_mult: [0],
    Texture02_color: [1, 0.397, 0.0865], Texture02_mult: [0], UV_Center: [0.5, 0.5], Vignette_Mask_Mult: [0.33], Vignette_Mask_Pow: [1], alpha_mult: [12],
  },
  flags: { Albedo_Mult_Vignette: false, Tex01_UVDistortion: true, Text01_PolarUVs: true, Text02_PolarUVs: true },
  textures: {
    Texture01_texture: tex('fx-0349ff8d.png'), Texture02_texture: tex('fx-1dbe0429.png'),
    UV_Distort_01_texture: tex('fx-81ce3b99.png', true), Texture_Alpha_texture: tex('fx-6fed7fbe.png'),
  },
  transforms: { Texture01_texture: [17, 0.85, 0, 0], Texture02_texture: [7, 0.5, 0, 0], UV_Distort_01_texture: [3.5, 0.33, 0, 0], Texture_Alpha_texture: [1, 1, 0, 0] },
  functions: [
    { target: 'Texture01_texture', kind: 6, period: 1, function: { input: 0, rangeInput: 0, type: 3, min: 0, max: -1, periodic: [{ onde: 6, frequence: 0.4, phase: 0, min: 0, max: 1 }] } },
    { target: 'UV_Distort_01_texture', kind: 5, period: 1, function: { input: 0, rangeInput: 0, type: 3, min: 0, max: 1, periodic: [{ onde: 6, frequence: 0.025, phase: 0, min: 0, max: 1 }] } },
    { target: 'Texture02_mult', kind: 0, input: '847274c8', period: 1, function: { input: 0, rangeInput: 0, type: 8, min: 0, max: 0.65, curves: [[{ end: 3.4e38, coefs: [0.9230752, 0.0769248, 0, 0] }]] } },
    { target: 'Texture01_mult', kind: 0, input: '847274c8', period: 1, function: { input: 0, rangeInput: 0, type: 0, min: 0, max: 3.5 } },
    { target: 'Final_Mult', kind: 0, input: '847274c8', period: 1, function: { input: 0, rangeInput: 0, type: 8, min: 0, max: 0.7, curves: [[{ end: 0.135, coefs: [-812.8843, 164.60913, 0, 0] }, { end: 3.4e38, coefs: [0, 0, 0, 1] }]] } },
    { target: 'Texture01_color', kind: 1, period: 1, function: { input: 0, rangeInput: 0, type: 3, min: 0, max: 1, periodic: [{ onde: 2, frequence: 1, phase: 0, min: 0, max: 1 }], colors: [[0.381, 0, 1], [0, 0.165, 0.913]] } },
  ],
}

describe('parseTranslocatorScreen', () => {
  it('keeps a whole entry and refuses one without its textures', () => {
    expect(parseTranslocatorScreen(ENTRY)?.screen).toBe('0d2f4837')
    expect(parseTranslocatorScreen({ ...ENTRY, textures: {} })).toBeNull()
    expect(parseTranslocatorScreen(null)).toBeNull()
  })
})

describe('screenStateAt', () => {
  const e = parseTranslocatorScreen(ENTRY) as TranslocatorScreenEntry

  it('writes the object-driven multipliers at the active value 1', () => {
    const s = screenStateAt(e, 0)
    expect(s.values.Texture02_mult[0]).toBeCloseTo(0.65)
    expect(s.values.Texture01_mult[0]).toBeCloseTo(3.5)
    expect(s.values.Final_Mult[0]).toBeCloseTo(0.7)
    // The stored values stay: the function wrote a copy.
    expect(e.values.Final_Mult[0]).toBe(0)
  })

  it('reaches the Final_Mult plateau at 0.135 of the active value', () => {
    expect(screenStateAt(e, 0, 0.135).values.Final_Mult[0]).toBeCloseTo(0.7, 2)
    expect(screenStateAt(e, 0, 0).values.Final_Mult[0]).toBeCloseTo(0)
  })

  it('scrolls the transforms over time and leaves their scales', () => {
    const s = screenStateAt(e, 1.25)
    expect(s.transforms.Texture01_texture[0]).toBe(17)
    expect(s.transforms.Texture01_texture[3]).toBeCloseTo(-0.5) // slide at 0.4 Hz: half way, 0 to -1
    expect(s.transforms.UV_Distort_01_texture[2]).toBeCloseTo(0.03125)
  })

  it('cycles Texture01_color between its two gradient stops', () => {
    const a = screenStateAt(e, 0).values.Texture01_color
    const b = screenStateAt(e, 0.5).values.Texture01_color
    expect(a.length).toBe(3)
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])).toBeGreaterThan(0.1)
  })
})

describe('TranslocatorScreenPass', () => {
  it('is hidden until shown, and draws last, unculled', () => {
    const p = new TranslocatorScreenPass()
    expect(p.mesh.visible).toBe(false)
    expect(p.mesh.frustumCulled).toBe(false)
    p.show(null)
    expect(p.mesh.visible).toBe(false)
    p.dispose()
  })

  it('draws nothing at a Full Screen Effects strength of 0', () => {
    const p = new TranslocatorScreenPass()
    p.show({ look: null as never, gameTime: 0 }, 0)
    expect(p.mesh.visible).toBe(false)
    p.dispose()
  })
})
