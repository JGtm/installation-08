// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { AK_CONSTANT, AK_LINEAR, evalCurve, layerModulation, velocitySplit } from './vehicleEngineRtpc'

describe('evalCurve — an RTPC curve at x', () => {
  // The Warthog layer 279ced7e's veh_rpm pitch curve (Library, vehicle-engine-sound.md):
  // 0 -> 0, 0.75 -> 1200, 1 -> 1200, linear.
  const pitch: [number, number, number][] = [[0, 0, AK_LINEAR], [0.75, 1200, AK_LINEAR], [1, 1200, AK_LINEAR]]

  it('reads a known curve at three x values, clamped outside', () => {
    expect(evalCurve(pitch, 0)).toBe(0)
    expect(evalCurve(pitch, 0.375)).toBeCloseTo(600, 9)
    expect(evalCurve(pitch, 0.9)).toBe(1200)
    expect(evalCurve(pitch, -1)).toBe(0)
    expect(evalCurve(pitch, 2)).toBe(1200)
  })

  it('a constant segment holds its left point', () => {
    expect(evalCurve([[0, -1, AK_CONSTANT], [1, 0, AK_LINEAR]], 0.5)).toBe(-1)
  })
})

describe('layerModulation — pitch adds in cents, scaling-2 volume is 1 + y', () => {
  it('evaluates only the RTPCs given, by name or id', () => {
    const m = layerModulation(
      [
        { rtpc: 'veh_rpm', rtpcId: '4bc9542c', type: 0, param: 'pitch_cents', scaling: 0, on: 'a', points: [[0, 0, 4], [1, 1200, 4]] },
        { rtpcId: '7ef0f811', type: 0, param: 'volume', scaling: 2, on: 'a', points: [[0, -0.5, 4], [1, 0, 4]] },
        { rtpc: 'veh_gear', rtpcId: '877ddcd4', type: 0, param: 'volume', scaling: 2, on: 'a', points: [[0, -1, 4], [1, -1, 4]] },
      ],
      { veh_rpm: 1, '7ef0f811': 0 },
    )
    expect(m.rate).toBeCloseTo(2, 9)
    expect(m.gain).toBeCloseTo(0.5, 9) // veh_gear has no value: skipped, never guessed
  })
})

describe('velocitySplit — the velocity in the vehicle frame', () => {
  it('a track moving forward along its facing', () => {
    const v = velocitySplit({ t: 0, x: 0, y: 0, h: 0 }, { t: 10, x: 5, y: 0, h: 0 }, 100)
    expect(v.forward).toBeCloseTo(5, 9)
    expect(v.lateral).toBeCloseTo(0, 9)
    expect(v.yawRate).toBe(0)
  })

  it('a track moving sideways (to its left)', () => {
    const v = velocitySplit({ t: 0, x: 0, y: 0, h: 0 }, { t: 10, x: 0, y: 3, h: 0 }, 100)
    expect(v.forward).toBeCloseTo(0, 9)
    expect(v.lateral).toBeCloseTo(3, 9)
    expect(v.magnitude).toBeCloseTo(3, 9)
  })

  it('a track turning, heading wrapped across ±π', () => {
    const v = velocitySplit({ t: 0, x: 0, y: 0, h: Math.PI - 0.1 }, { t: 5, x: 0, y: 0, h: -Math.PI + 0.1 }, 100)
    expect(v.yawRate).toBeCloseTo(0.2 / 0.5, 9)
  })
})
