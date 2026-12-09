// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * gameCompressor.test.ts — the game's compressor as the exe runs it (Library
 * `docs/research/wwise-master-compressor.md`, "For I08", sections 4 and 6): the coefficients at
 * 48 kHz, the 7:1 steady state, the RMS detector's answer to a gunshot's crack (barely touched,
 * where a peak detector with look-ahead cut it by about 14 dB), and the channel link (one detector
 * on the mean power, one gain on every channel).
 */
import { describe, expect, it } from 'vitest'

import { compressLinked, compressorCoefficients, gainReductionDb, newCompressorState } from './gameCompressor'
import { GAME_MASTER_COMPRESSOR, MASTER_COMPRESSOR } from './masterBus'

const FS = 48_000
const dbOf = (amp: number) => 20 * Math.log10(amp)
const rmsDb = (d: Float32Array, from: number, to: number) => {
  let s = 0
  for (let i = from; i < to; i++) s += d[i] * d[i]
  return 10 * Math.log10(s / (to - from))
}
const sine = (n: number, amp: number, hz = 1000, phase0 = 0) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * (i + phase0)) / FS))

describe('gameCompressor — the exe', () => {
  it("the coefficients at 48 kHz are the Library's", () => {
    const k = compressorCoefficients(MASTER_COMPRESSOR, FS)
    expect(k.cRms).toBeCloseTo(0.999103, 4)
    expect(k.cAttack).toBeCloseTo(0.9552, 4)
    expect(k.cRelease).toBeCloseTo(0.99990834, 4)
    expect(k.slope).toBeCloseTo(1 / 7 - 1, 9)
  })

  it('the share set as the Library reads it: channel-linked, LFE processed', () => {
    expect(GAME_MASTER_COMPRESSOR.channelLink).toBe(true)
    expect(GAME_MASTER_COMPRESSOR.processLfe).toBe(true)
  })

  it('a steady sine 10 dB over the threshold settles to the 7:1 level within the release time', () => {
    const t = MASTER_COMPRESSOR.thresholdDb
    // A sine's RMS is its peak - 3.01 dB; the same sine on both channels has that mean power.
    const amp = 10 ** ((t + 10 + 3.0103) / 20)
    const n = Math.round(0.5 * FS)
    const l = sine(n, amp)
    const r = sine(n, amp)
    compressLinked([l, r], newCompressorState(), compressorCoefficients(MASTER_COMPRESSOR, FS), t)
    expect(rmsDb(l, n - 960, n)).toBeCloseTo(t + 10 / 7, 1)
    expect(rmsDb(r, n - 960, n)).toBeCloseTo(t + 10 / 7, 1)
  })

  it("a 10 ms crack at 0 dBFS then a -25 dBFS tail: the RMS detector barely touches the crack's peak", () => {
    const k = compressorCoefficients(MASTER_COMPRESSOR, FS)
    const state = newCompressorState()
    const burstN = Math.round(0.01 * FS)
    const burst = sine(burstN, 1)
    compressLinked([burst], state, k, MASTER_COMPRESSOR.thresholdDb)
    const peak = burst.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
    const reductions: Record<string, number> = { 'burst end': gainReductionDb(state, k) }
    const tailAmp = 10 ** (-25 / 20)
    let done = 0
    for (const ms of [100, 300, 1000]) {
      const n = Math.round((ms / 1000) * FS) - done
      compressLinked([sine(n, tailAmp, 1000, burstN + done)], state, k, MASTER_COMPRESSOR.thresholdDb)
      done += n
      reductions[`${ms} ms after`] = gainReductionDb(state, k)
    }
    process.stdout.write(
      `[gameCompressor] crack peak ${dbOf(peak).toFixed(2)} dB; gain reduction: ` +
        Object.entries(reductions).map(([at, db]) => `${at} ${db.toFixed(2)} dB`).join(', ') +
        '\n',
    )
    expect(dbOf(peak)).toBeGreaterThan(-3)
    // The detector holds the mix down after the crack, then lets it go by the release.
    expect(reductions['100 ms after']).toBeLessThan(0)
    expect(reductions['1000 ms after']).toBeGreaterThan(reductions['100 ms after'])
  })

  it('channel-linked: a loud left-only burst reduces the right channel by the same gain', () => {
    const k = compressorCoefficients(MASTER_COMPRESSOR, FS)
    const n = Math.round(0.2 * FS)
    const rightAmp = 10 ** (-30 / 20)
    const l = sine(n, 1)
    const r = sine(n, rightAmp, 440)
    const lIn = l.slice()
    const rIn = r.slice()
    compressLinked([l, r], newCompressorState(), k, MASTER_COMPRESSOR.thresholdDb)
    // The gain at a frame is out / in on any channel with a sample there: the same on both.
    let worst = 0
    let rightGainDb = 0
    for (let i = n - 480; i < n; i++) {
      if (Math.abs(lIn[i]) < 1e-3 || Math.abs(rIn[i]) < 1e-4) continue
      const gl = l[i] / lIn[i]
      const gr = r[i] / rIn[i]
      worst = Math.max(worst, Math.abs(gl - gr))
      rightGainDb = dbOf(gr)
    }
    // The left channel alone at 0 dBFS peak: mean power over two channels, -6 dB under its own.
    const meanDb = 10 * Math.log10(0.5 / 2)
    const expectedDb = (meanDb - MASTER_COMPRESSOR.thresholdDb) * k.slope
    process.stdout.write(
      `[gameCompressor] left-only 0 dBFS burst: right channel (-30 dBFS) gain ${rightGainDb.toFixed(2)} dB, ` +
        `steady-state expected ${expectedDb.toFixed(2)} dB, max |gL - gR| ${worst.toExponential(1)}\n`,
    )
    expect(worst).toBeLessThan(1e-6)
    expect(rightGainDb).toBeCloseTo(expectedDb, 0)
  })
})
