// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { hasFilterCurves, listenerDistance, voiceCutoffsAt } from './layerFilters'
import { soundLayersOf } from './layeredSound'

// Attenuation 16f83323 (Frag layers 0 and 3, Plasma layers 1 and 2) and 1bd15630 (the grenade
// bounces) as the installed game's events.json 27 has them.
const HP_16F83323 = [[0, 0, 9], [0.54762, 0, 4], [15, 10, 4]] as const
const LP_1BD15630 = [[0, 0, 9], [2.06127, 0, 2], [5.06807, 30, 4], [10.09834, 40, 4], [25, 45, 4]] as const

describe('voiceCutoffsAt — a layer\'s own filters at the listener distance', () => {
  it('reads the Frag/Plasma blast high-pass (16f83323): bypassed near, 21.9 Hz at 5 u, 39.8 Hz from 15 u', () => {
    expect(voiceCutoffsAt({ highPass: HP_16F83323 }, 0.5)).toEqual({ lowpassHz: null, highpassHz: null })
    // value at 5 u: 10 * (5 - 0.54762) / (15 - 0.54762) = 3.08 -> f(96.92)
    expect(voiceCutoffsAt({ highPass: HP_16F83323 }, 5).highpassHz!).toBeCloseTo(21.9, 1)
    expect(voiceCutoffsAt({ highPass: HP_16F83323 }, 17).highpassHz!).toBeCloseTo(39.8, 1)
  })
  it('reads a low-pass curve: 1bd15630 at 5.06807 u is value 30, 7000 Hz', () => {
    expect(voiceCutoffsAt({ lowPass: LP_1BD15630 }, 5.06807).lowpassHz!).toBeCloseTo(7000, 0)
    expect(voiceCutoffsAt({ lowPass: LP_1BD15630 }, 1).lowpassHz).toBeNull()
  })
  it('knows which layers carry a curve', () => {
    expect(hasFilterCurves({})).toBe(false)
    expect(hasFilterCurves({ highPass: HP_16F83323 })).toBe(true)
  })
  it('reads distance in 3D when both ends have a height', () => {
    expect(listenerDistance({ x: 0, y: 0, heading: 0, z: 0 }, { x: 3, y: 0, z: 4 })).toBe(5)
    expect(listenerDistance({ x: 0, y: 0, heading: 0 }, { x: 3, y: 0, z: 4 })).toBe(3)
  })
})

describe('soundLayersOf — a layer takes its attenuation\'s low-pass curve too', () => {
  it('carries lowPass next to highPass', () => {
    const raw = {
      sounds: { bounce_frag: { layers: [{ file: 'bounce_frag__l0_t0.ogg', offsetMs: 0, gainDb: 0, falloff: '1bd15630' }] } },
      falloffs: { '1bd15630': { volume: [[0, -0.369043, 9], [25, -1, 4]], highPass: HP_16F83323, lowPass: LP_1BD15630 } },
    }
    const [layer] = soundLayersOf(raw).get('bounce_frag')!
    expect(layer.lowPass).toEqual(LP_1BD15630)
    expect(layer.highPass).toEqual(HP_16F83323)
  })
})
