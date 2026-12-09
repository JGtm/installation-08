// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * panLaw.test.ts — per-side gains of the game's channel fold and pan law (Library
 * wwise-runtime-math.md sections 5 and 7) for mono, stereo and quad, 2D and 3D, at center and at
 * 90 degrees, and that the Web Audio route each matrix is built with gives the same gains.
 */
import { describe, expect, it } from 'vitest'

import {
  balanceFadeMatrix,
  azimuthOf,
  direct2dMatrix,
  foldRoute,
  positioned3dMatrix,
  routeGains,
  stereoPowerSplit,
  voiceMatrix,
  type ChannelMatrix,
} from './panLaw'

const H = Math.SQRT1_2
const RIGHT = Math.PI / 2
const LEFT = -Math.PI / 2

function close(m: ChannelMatrix, want: ChannelMatrix) {
  expect(m.length).toBe(want.length)
  m.forEach(([l, r], c) => {
    expect(l).toBeCloseTo(want[c][0], 6)
    expect(r).toBeCloseTo(want[c][1], 6)
  })
}

describe('2D (direct speaker assignment)', () => {
  it('mono goes 0.7071 to each side', () => close(direct2dMatrix(1), [[H, H]]))
  it('stereo goes straight through', () => close(direct2dMatrix(2), [[1, 0], [0, 1]]))
  it('quad: L = FL + 0.7071 RL, R = FR + 0.7071 RR', () => close(direct2dMatrix(4), [[1, 0], [0, 1], [H, 0], [0, H]]))
})

describe('3D (VBAP in power, 1/n_ch per channel), speaker rule', () => {
  it('mono: 0.7071 each dead ahead, 1 and 0 at 90 degrees', () => {
    close(positioned3dMatrix(1, 0), [[H, H]])
    close(positioned3dMatrix(1, RIGHT), [[0, 1]])
    close(positioned3dMatrix(1, LEFT), [[1, 0]])
  })
  it('stereo: L = R = 0.5 L_in + 0.5 R_in dead ahead; at 90 degrees each channel 0.7071 to that side', () => {
    close(positioned3dMatrix(2, 0), [[0.5, 0.5], [0.5, 0.5]])
    close(positioned3dMatrix(2, RIGHT), [[0, H], [0, H]])
    close(positioned3dMatrix(2, LEFT), [[H, 0], [H, 0]])
  })
  it('quad: each channel power 1/4, so 0.3536 per side dead ahead, 0.5 to one side at 90 degrees', () => {
    const q = Math.sqrt(1 / 8)
    close(positioned3dMatrix(4, 0), [[q, q], [q, q], [q, q], [q, q]])
    close(positioned3dMatrix(4, RIGHT), [[0, 0.5], [0, 0.5], [0, 0.5], [0, 0.5]])
  })
  it('an n-channel 3D voice sits 10 log10(n) dB under 2D in total power', () => {
    for (const n of [1, 2, 4]) {
      const power = (m: ChannelMatrix) => m.reduce((s, [l, r]) => s + l * l + r * r, 0)
      expect(10 * Math.log10(power(positioned3dMatrix(n, 0.3)) / n)).toBeCloseTo(-10 * Math.log10(n), 6)
    }
  })
  it('behind pans over the virtual rear pair: dead behind splits evenly, the 112.5 point is all one side', () => {
    const [l, r] = stereoPowerSplit(Math.PI)
    expect(l).toBeCloseTo(0.5, 6)
    expect(r).toBeCloseTo(0.5, 6)
    expect(stereoPowerSplit((112.5 * Math.PI) / 180)[1]).toBeCloseTo(1, 6)
  })
})

describe('headphone rule', () => {
  it('pR = (0.7071 + 0.5x - 0.2071x^2)^2: 0.5 at center, all one side at x = +/-1', () => {
    expect(stereoPowerSplit(0, 'headphones')[1]).toBeCloseTo(0.5, 6)
    expect(stereoPowerSplit(RIGHT, 'headphones')[1]).toBeCloseTo(1, 6)
    expect(stereoPowerSplit(LEFT, 'headphones')[1]).toBeCloseTo(0, 6)
  })
})

describe('voiceMatrix and the Web Audio route', () => {
  it('a placed voice is 3D at its bearing, a voice without a place 2D', () => {
    close(voiceMatrix(2, undefined), [[1, 0], [0, 1]])
    close(voiceMatrix(2, { gain: 1, pan: 0 }), [[0.5, 0.5], [0.5, 0.5]])
    close(voiceMatrix(1, { gain: 1, pan: 1, ahead: 0 }), [[0, 1]])
  })
  it('azimuth reads the forward component, behind included', () => {
    expect(azimuthOf({ pan: 0, ahead: -1 })).toBeCloseTo(Math.PI, 6)
    expect(azimuthOf({ pan: 1 })).toBeCloseTo(RIGHT, 6)
  })
  it('every route gives back its matrix', () => {
    const cases: Array<[number, ChannelMatrix]> = []
    for (const n of [1, 2, 4]) {
      cases.push([n, direct2dMatrix(n)])
      for (const az of [0, RIGHT, LEFT, 0.4, 2.5]) cases.push([n, positioned3dMatrix(n, az)])
    }
    for (const [n, m] of cases) close(routeGains(foldRoute(m), n), m)
  })
  it('2D stereo needs no node, mono and 3D a panner, 2D quad a matrix', () => {
    expect(foldRoute(direct2dMatrix(2)).kind).toBe('direct')
    const mono = foldRoute(direct2dMatrix(1))
    expect(mono.kind).toBe('pan')
    if (mono.kind === 'pan') {
      expect(mono.pan).toBeCloseTo(0, 9)
      expect(mono.sumGain).toBeCloseTo(1, 9)
    }
    expect(foldRoute(positioned3dMatrix(2, 0))).toMatchObject({ kind: 'pan', channels: [0, 1] })
    expect(foldRoute(direct2dMatrix(4)).kind).toBe('mix')
  })
})

describe('chain positioning (footstep manifest 25)', () => {
  it('a 2D balance-fade stereo take at PAN_LR 0 (the Bandit 2774363f) is 0.70711 per side, -3.01 dB', () => {
    const m = voiceMatrix(2, undefined, 'speakers', { spatial: 'none', panner: 'balance_fade', panFR: 70 })
    expect(m[0][0]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(m[1][1]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(m[0][1]).toBe(0)
    expect(m[1][0]).toBe(0)
    expect(20 * Math.log10(m[0][0])).toBeCloseTo(-3.0103, 3)
    expect(balanceFadeMatrix(100)).toEqual([[0, 0], [0, 1]])
  })
  it('a mono balance-fade take keeps the direct table (OPEN)', () => {
    expect(voiceMatrix(1, undefined, 'speakers', { spatial: 'none', panner: 'balance_fade' })).toEqual(direct2dMatrix(1))
  })
  it('a 3D chain without a place (an own first-person sound) pans dead ahead: stereo L = R = 0.5 (L + R)', () => {
    const m = voiceMatrix(2, undefined, 'speakers', { spatial: 'position_orientation', panner: 'direct' })
    for (const row of m) {
      expect(row[0]).toBeCloseTo(0.5, 6)
      expect(row[1]).toBeCloseTo(0.5, 6)
    }
  })
  it('no chain positioning keeps the old rule', () => {
    expect(voiceMatrix(2, undefined)).toEqual(direct2dMatrix(2))
  })
})