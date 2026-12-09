// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * gameCompressorWorklet.ts — the AudioWorklet processor of the game's master compressor
 * (`gameCompressor.ts`). Loaded by `masterBus.ts` through Vite's `?worker&url`, which bundles this
 * module and what it imports into one self-contained file under `assets/`.
 *
 * Its options (`processorOptions`) are the compressor's settings; the output level stays with the
 * node after it (`masterBus.ts`). One linked detector for all the channels (the share set's channel
 * link is 1), its state kept across render quanta.
 */
import {
  compressLinked,
  compressorCoefficients,
  GAME_COMPRESSOR_PROCESSOR,
  gainReductionDb,
  newCompressorState,
  type CompressorCoefficients,
  type CompressorSettings,
} from './gameCompressor'

// The AudioWorkletGlobalScope, which the DOM library does not declare.
declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  constructor(options?: unknown)
  readonly port: MessagePort
}

/** How often the processor reports its gain reduction to the main thread (soundDebugHook.ts). */
const REPORT_INTERVAL_MS = 100
/** The smallest change worth a message (no allocation beyond this one small object per report). */
const REPORT_THRESHOLD_DB = 0.1

class GameCompressorProcessor extends AudioWorkletProcessor {
  private readonly settings: CompressorSettings
  private readonly k: CompressorCoefficients
  private readonly state = newCompressorState()
  private lastReportedDb = 0
  private msSinceReport = 0

  /** Set by the node's `{ stop: true }` (masterBus `dispose`): `process` then returns false, so the
   *  node stops being a pending activity and its context and player can be collected. */
  private stopped = false

  constructor(options: { processorOptions: CompressorSettings }) {
    super(options)
    this.settings = options.processorOptions
    this.k = compressorCoefficients(this.settings, sampleRate)
    this.port.onmessage = (ev: MessageEvent<{ stop?: boolean }>) => {
      if (ev.data?.stop) this.stopped = true
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.stopped) {
      // Said once: the node may now close its port and its context (masterBus `dispose`).
      this.port.postMessage({ stopped: true })
      return false
    }
    const input = inputs[0] ?? []
    const output = outputs[0] ?? []
    for (let c = 0; c < output.length; c++) {
      const src = input[c]
      // No input connected: silence, still run through the detector so its state releases.
      if (src) output[c].set(src)
      else output[c].fill(0)
    }
    compressLinked(output, this.state, this.k, this.settings.thresholdDb)
    this.msSinceReport += ((output[0]?.length ?? 128) / sampleRate) * 1000
    if (this.msSinceReport >= REPORT_INTERVAL_MS) {
      this.msSinceReport = 0
      const db = gainReductionDb(this.state, this.k)
      if (Math.abs(db - this.lastReportedDb) > REPORT_THRESHOLD_DB) {
        this.lastReportedDb = db
        this.port.postMessage({ reductionDb: db })
      }
    }
    return true
  }
}

registerProcessor(GAME_COMPRESSOR_PROCESSOR, GameCompressorProcessor)
