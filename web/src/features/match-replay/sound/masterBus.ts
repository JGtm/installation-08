// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * masterBus.ts — THE GAME'S MASTER COMPRESSOR, in front of the volume control.
 *
 * READ from the install (2026-11-19, `docs/design/zone-reverb.md`, "Mix buses"): both of the
 * game's master audio buses (`44148a3c`, the world, third-person weapons and foley; `624ab2d3`,
 * the player's own first-person sounds and more) carry the same effect share set `480f6a5a`, a
 * Wwise Compressor (plugin `0x006C0003`): threshold -17 dB, ratio 7:1, attack 0 s, release 0.5 s,
 * output level +0.5 dB, process LFE 1, channel link 1. The Library now reads the share set itself
 * (`libtool wwise-init -fx 480f6a5a`, main e33a64a5; bytes `000088c1 0000e040 00000000 0000003f
 * 0000003f 01 01`), in the parameter order of the struct offsets the exe reads. Our earlier read
 * had channel link 0.
 *
 * DECODED from the exe (2026-12-07, the Library's `docs/research/wwise-master-compressor.md`,
 * CONFIRMED there unless marked): the parameter offsets and the whole process routine. It is an
 * RMS compressor (23.2 ms mean square, no look-ahead, hard knee), channel-linked (the mean power of
 * the channels feeds one detector, CONFIRMED; its one gain on every channel, INFERRED), run sample
 * for sample by
 * `gameCompressor.ts`: in an AudioWorklet in the live player (`gameCompressorWorklet.ts`), over the
 * summed track in the export's offline render (`mixRender.ts`). It replaces the browser's
 * `DynamicsCompressorNode`, a PEAK detector with look-ahead (Chromium's source): that one pushed a
 * shot's 5 to 20 ms crack down about 14 dB and left its tail and the other players' shots alone,
 * so the tails sounded huge and a teammate's shot landed about 2 dB under the own shot (Jordan,
 * 2026-12-07: "way too much reverb ... some other peoples' shots are coming through just as loud").
 * The RMS detector barely moves on a 10 ms crack and holds the whole mix down after it instead.
 *
 * HDR is NOT used on any bus (the Library: flag byte 0x02 on all 247 buses, the HDR bit clear), so
 * nothing here models it.
 *
 * LEVEL CALIBRATION. The threshold acts on the game's level at the master. The gains the viewer
 * plays leave out the bus chain the game routes the sound through, which is -5 dB for nearly every
 * sound (master -2, category bus -3; 18,689 of the sounds sit on one such chain, and the large
 * shot, foley and first-person buses all sum to -5): the viewer's mix sits 5 dB above the game's,
 * so the threshold moves up by the same 5 dB.
 *
 * Two compressors, one per master bus, as the game has (`playsOnOwnBus`).
 */
import { GAME_COMPRESSOR_PROCESSOR, type CompressorSettings } from './gameCompressor'

/**
 * The game's master compressor (`480f6a5a`), as read (by us, and by the Library). `channelLink`
 * and `processLfe` are what `gameCompressor.ts` implements: one linked detector, every channel.
 */
export const GAME_MASTER_COMPRESSOR = {
  thresholdDb: -17,
  ratio: 7,
  attackS: 0,
  releaseS: 0.5,
  outputDb: 0.5,
  processLfe: true,
  channelLink: true,
} as const

/**
 * The bus chain the threshold is set against (see the header). Since 2026-12-02 the extraction
 * reads each sound's own path to the master bus (`busDb`, `internal/wwise` BusPath): -5.0 on every
 * path checked (BR75 shots, Shock Rifle reload, the zone ambience). The families the extraction
 * does not read a path for yet (announcer, event, UI and end-match voice sounds, which carry no
 * level at all, the shipped weapon files and the music) still sit on this one; until they carry
 * their own, the threshold stays in the viewer's level domain and each sound that has a path plays
 * its difference from this chain (`busPathDb`).
 */
export const GAME_BUS_CHAIN_DB = -5

/**
 * busPathDb is what a sound's own bus path changes against `GAME_BUS_CHAIN_DB`: 0 without one (the
 * sound keeps the chain the threshold assumes).
 */
export function busPathDb(busDb: number | undefined): number {
  return busDb === undefined ? 0 : busDb - GAME_BUS_CHAIN_DB
}

/** The threshold in the viewer's level domain. */
export const MASTER_THRESHOLD_DB = GAME_MASTER_COMPRESSOR.thresholdDb - GAME_BUS_CHAIN_DB

/** The compressor the viewer runs: the game's, its threshold in the viewer's level domain. */
export const MASTER_COMPRESSOR: CompressorSettings = {
  thresholdDb: MASTER_THRESHOLD_DB,
  ratio: GAME_MASTER_COMPRESSOR.ratio,
  attackS: GAME_MASTER_COMPRESSOR.attackS,
  releaseS: GAME_MASTER_COMPRESSOR.releaseS,
  outputDb: GAME_MASTER_COMPRESSOR.outputDb,
}

/**
 * THE TWO MASTER BUSES. The game has two, each with its own instance of this compressor:
 * `624ab2d3` (the player's own first-person sounds and more) and `44148a3c` (the world:
 * third-person weapons, foley). The viewer gives each its own compressor, so the own shot no longer
 * ducks the world nor the reverse.
 *
 * Which bus a sound takes: INFERRED, not read. The extraction knows each sound's master bus
 * (`internal/wwise` BusPath.Master) but no manifest exports it yet (the shot and foley families
 * live in `internal/footstepsounds`). Until it does, a sound WITHOUT A PLACE in the world (no
 * `at`: the followed player's own shot, steps, reload, and the event and UI sounds with no source)
 * takes the own bus, everything placed takes the world's, and so do the buses (engines, shields,
 * ambience) and the zone reverb's return (no source read for that: an aux bus routes to its parent,
 * INFERRED under the world master). The announcer and the conclusions stay on the world bus too.
 */
export function playsOnOwnBus(e: { at?: unknown; announcer?: boolean }): boolean {
  return e.at === undefined && e.announcer !== true
}

/** The URL of the bundled worklet module (Vite builds it self-contained under `assets/`). */
export type WorkletUrlLoader = () => Promise<string>

const bundledWorkletUrl: WorkletUrlLoader = () =>
  import('./gameCompressorWorklet.ts?worker&url').then((m: { default: string }) => m.default)

/** One module load per context, whatever the number of compressors placed in it. */
const moduleLoads = new WeakMap<BaseAudioContext, Promise<void>>()

/** How long `dispose` waits for the processor to say it stopped (a render quantum is under 3 ms;
 *  a suspended context never answers). */
const STOP_WAIT_MS = 250

/** What `masterCompressor` places: its input and output, and when the worklet is in. */
export interface MasterCompressor {
  input: AudioNode
  output: AudioNode
  /** True once the game's compressor runs; false when this context cannot run it (it passes). */
  ready: Promise<boolean>
  /**
   * setBypass bypasses the compressor (input straight to output, no output level) or runs it: the
   * game's Dynamic Range drives the master buses' BypassFX1 (`gameAudioSettings.compressorRuns`:
   * Dynamic Mode bypasses, Compressed Mode runs). The bypass drops the share set's +0.5 dB output
   * level with the effect (INFERRED: it is the effect's own parameter).
   */
  setBypass(bypass: boolean): void
  /** 'loading' until `ready` settles, then 'worklet' (running) or 'passthrough' (no compressor). */
  status(): 'loading' | 'worklet' | 'passthrough'
  /** Set once `status()` becomes 'passthrough' because the worklet module failed to load. */
  error(): string | undefined
  /** Whether Dynamic Mode currently bypasses this compressor. */
  bypassed(): boolean
  /** The compressor's last-reported gain reduction in dB (0 outside the worklet, or idle). */
  reductionDb(): number
  /** The most negative `reductionDb` seen since this compressor was created. */
  maxReductionDb(): number
  /** dispose stops the worklet (its processor returns false, then its port closes) and unhooks the
   *  nodes; the context may close only once it resolves, or the node keeps the whole player alive. */
  dispose(): Promise<void>
}

/**
 * masterCompressor wires the game's master compressor into the live context `ctx`: input ->
 * worklet -> output level -> output. The worklet module loads asynchronously (`addModule`); until
 * it resolves, a few milliseconds after the sound click and before any manifest has loaded, input
 * feeds the output level directly. A context without `audioWorklet` (a test double) keeps that
 * pass-through. The export's offline render does not come here: it runs the same math over its
 * summed track (`mixRender.ts`).
 */
export function masterCompressor(ctx: BaseAudioContext, workletUrl: WorkletUrlLoader = bundledWorkletUrl): MasterCompressor {
  const input = ctx.createGain()
  const output = ctx.createGain()
  const level = 10 ** (MASTER_COMPRESSOR.outputDb / 20)
  output.gain.value = level
  input.connect(output)
  let node: AudioNode | null = null
  let bypassed = false
  let status: 'loading' | 'worklet' | 'passthrough' = 'loading'
  let errorMsg: string | undefined
  let reduction = 0
  let maxReduction = 0
  let disposed = false
  let workerPort: MessagePort | null = null
  // The worklet node stays a pending activity while its port listens and its processor runs, and
  // a closed context does not end that: it kept every match's whole player (the AudioContext and
  // every decoded sound, 0.6 to 0.75 GB per open) alive for the page's life (0.2.0-rc.7, heap
  // snapshot 2026-12-08: native AudioContext <- AudioWorkletNode <- Pending activities).
  // The processor must return false WHILE the context still runs (a closed context never calls it
  // again, and its node then stays pending for good): `dispose` asks it to stop and resolves once it
  // says it has (or after `STOP_WAIT_MS`); only then may the caller close the context.
  let disposing: Promise<void> | null = null
  const dispose = (): Promise<void> => {
    if (disposing) return disposing
    disposed = true
    const port = workerPort
    workerPort = null
    const unhook = () => {
      node?.disconnect()
      node = null
      input.disconnect()
      output.disconnect()
    }
    if (!port) {
      unhook()
      disposing = Promise.resolve()
      return disposing
    }
    // Nothing may feed the node when its processor returns false: a node with a connected input
    // stays a pending activity whatever `process` returns (probe on the app, 2026-12-08), and the
    // caller closes the context right after. So the input is cut FIRST, then the stop is asked.
    input.disconnect()
    disposing = new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        port.onmessage = null
        port.close()
        unhook()
        // One more render quantum (128 frames, under 3 ms) before the caller may close the
        // context, so the audio thread sees the node inactive while it still runs.
        setTimeout(resolve, 20)
      }
      port.onmessage = (ev: MessageEvent<{ stopped?: boolean }>) => {
        if (ev.data?.stopped) finish()
      }
      try { port.postMessage({ stop: true }) } catch { finish() }
      setTimeout(finish, STOP_WAIT_MS)
    })
    return disposing
  }
  const wire = () => {
    input.disconnect()
    if (node && !bypassed) input.connect(node)
    else input.connect(output)
    output.gain.value = bypassed ? 1 : level
  }
  const setBypass = (bypass: boolean) => {
    if (bypass === bypassed) return
    bypassed = bypass
    wire()
  }
  const debugMethods = {
    status: () => status,
    error: () => errorMsg,
    bypassed: () => bypassed,
    reductionDb: () => reduction,
    maxReductionDb: () => maxReduction,
    dispose,
  }
  const worklet = (ctx as Partial<BaseAudioContext>).audioWorklet
  if (!worklet || typeof AudioWorkletNode !== 'function') {
    status = 'passthrough'
    return { input, output, ready: Promise.resolve(false), setBypass, ...debugMethods }
  }
  let load = moduleLoads.get(ctx)
  if (!load) {
    load = workletUrl().then((url) => worklet.addModule(url))
    moduleLoads.set(ctx, load)
  }
  const ready = load
    .then(() => {
      // Disposed while the module loaded: no node is made.
      if (disposed) return false
      // Built before the pass-through is cut: if it throws, the pass-through stays.
      const worker = new AudioWorkletNode(ctx, GAME_COMPRESSOR_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        // The output level stays on `output`, so the pass-through and the worklet play it alike.
        processorOptions: { ...MASTER_COMPRESSOR, outputDb: 0 },
      })
      // The processor posts its gain reduction at a low rate (gameCompressorWorklet.ts); kept here
      // for the debug hook (soundDebugHook.ts) and never allocated on the audio thread beyond it.
      // Guarded: test doubles for AudioWorkletNode may not carry a `port`.
      const port = (worker as unknown as { port?: MessagePort }).port
      if (port) {
        port.onmessage = (ev: MessageEvent<{ reductionDb: number }>) => {
          reduction = ev.data.reductionDb
          if (reduction < maxReduction) maxReduction = reduction
        }
        workerPort = port
      }
      worker.connect(output)
      node = worker
      status = 'worklet'
      wire()
      return true
    })
    .catch((err: unknown) => {
      console.warn('[sound] the game master compressor did not load; the mix plays uncompressed', err)
      status = 'passthrough'
      errorMsg = err instanceof Error ? err.message : String(err)
      return false
    })
  return { input, output, ready, setBypass, ...debugMethods }
}
