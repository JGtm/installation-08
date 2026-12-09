// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * gameCompressorWorklet.test.ts — the processor's gain-reduction reporting to the main thread
 * (soundDebugHook.ts): throttled to about every 100 ms, and only when the value moved enough to
 * matter, with no allocation beyond the one small message.
 */
import { describe, expect, it, vi } from 'vitest'

import { MASTER_COMPRESSOR } from './masterBus'

// The worklet module declares `sampleRate` and `registerProcessor` as AudioWorkletGlobalScope
// globals and extends the ambient `AudioWorkletProcessor`; stub both before importing it.
;(globalThis as unknown as { sampleRate: number }).sampleRate = 48000
let registered: new (options: { processorOptions: typeof MASTER_COMPRESSOR }) => {
  port: { postMessage: (m: unknown) => void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}
;(globalThis as unknown as { registerProcessor: (name: string, ctor: unknown) => void }).registerProcessor = (_name, ctor) => {
  registered = ctor as typeof registered
}
;(globalThis as unknown as { AudioWorkletProcessor: unknown }).AudioWorkletProcessor = class {
  port = { postMessage: () => {} }
  constructor(_options?: unknown) {}
}

describe('GameCompressorProcessor — reporting gain reduction', () => {
  it('posts at about every 100 ms, only when the value changed enough', async () => {
    await import('./gameCompressorWorklet')
    const proc = new registered({ processorOptions: { ...MASTER_COMPRESSOR, thresholdDb: -60 } })
    const post = vi.spyOn(proc.port, 'postMessage')
    const quantum = 128
    const quantaFor100ms = Math.ceil((0.1 * 48000) / quantum)
    const loud = () => [new Float32Array(quantum).fill(1), new Float32Array(quantum).fill(1)]
    // Below 100 ms worth of quanta: no report yet, however loud.
    for (let i = 0; i < quantaFor100ms - 1; i++) proc.process([loud()], [loud()])
    expect(post).not.toHaveBeenCalled()
    // Past 100 ms, with real reduction (threshold -60 dB, signal at 0 dB): one report.
    proc.process([loud()], [loud()])
    expect(post).toHaveBeenCalledTimes(1)
    const [msg] = post.mock.calls[0]
    expect((msg as { reductionDb: number }).reductionDb).toBeLessThan(-0.1)
  })

  it('reports silence as 0 dB reduction once the detector settles', async () => {
    await import('./gameCompressorWorklet')
    const proc = new registered({ processorOptions: { ...MASTER_COMPRESSOR, thresholdDb: -12 } })
    const post = vi.spyOn(proc.port, 'postMessage')
    const quantum = 128
    const quantaFor100ms = Math.ceil((0.1 * 48000) / quantum)
    const silent = () => [new Float32Array(quantum), new Float32Array(quantum)]
    for (let i = 0; i < quantaFor100ms; i++) proc.process([silent()], [silent()])
    for (const [msg] of post.mock.calls) expect((msg as { reductionDb: number }).reductionDb).toBeCloseTo(0, 5)
  })
})
