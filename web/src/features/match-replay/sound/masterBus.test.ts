// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * masterBus.test.ts — the game's master compressor: the settings read from the install, the
 * calibration to the viewer's levels, the worklet swapped in once its module loads, and its place
 * in the player (in front of the volume, every sound through it).
 *
 * What breaks silently: a sound wired past the compressor (it plays uncompressed, nothing errs),
 * the compressor after the volume (it works harder the louder the user listens), the pass-through
 * left in place once the worklet is in (both would play).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'

import { flushAudio, installFakeAudio, type FakeContext } from '../test/fakeAudio'
import { compressTrack, GAME_COMPRESSOR_PROCESSOR } from './gameCompressor'
import { GAME_MASTER_COMPRESSOR, MASTER_COMPRESSOR, MASTER_THRESHOLD_DB, masterCompressor, playsOnOwnBus } from './masterBus'
import { FakeAudioBuffer, FakeOfflineAudioContext } from '@/test/fakeOfflineAudio'
import { MIX_SAMPLE_RATE, renderAudioMix, type MixRenderPath } from './mixRender'
import { ReplayAudioPlayer } from './replayAudio'
import { direct2dMatrix } from './panLaw'
import type { MixedSound } from './replayAudioMix'

describe('masterBus — the settings', () => {
  it('moves the game threshold by the bus chain the viewer leaves out', () => {
    expect(GAME_MASTER_COMPRESSOR.thresholdDb).toBe(-17)
    expect(MASTER_THRESHOLD_DB).toBe(-12)
    expect(MASTER_COMPRESSOR).toEqual({ thresholdDb: -12, ratio: 7, attackS: 0, releaseS: 0.5, outputDb: 0.5 })
  })
})

describe('masterBus — in the player', () => {
  let ctx: FakeContext
  beforeEach(() => {
    ctx = installFakeAudio(3).ctx
  })
  afterEach(() => vi.unstubAllGlobals())

  it('every sound feeds a master bus compressor, whose output level feeds the volume', async () => {
    const p = new ReplayAudioPlayer(0.5)
    // volume; world compressor in/out and its master fader; own likewise; the reverb return.
    const [volume, worldIn, worldOut, worldFader, ownIn, ownOut, ownFader, reverbReturn] = ctx.gains
    expect(ctx.compressors).toHaveLength(0)
    // No worklet in the double: each input passes to its output level, then the master's fader.
    expect(worldIn.connections).toEqual([worldOut])
    expect(ownIn.connections).toEqual([ownOut])
    expect(worldOut.connections).toEqual([worldFader])
    expect(ownOut.connections).toEqual([ownFader])
    expect(worldFader.connections).toEqual([volume])
    expect(ownFader.connections).toEqual([volume])
    expect(worldOut.gain.value).toBeCloseTo(10 ** (0.5 / 20), 6)
    p.preload(['/a.ogg'])
    await flushAudio()
    // Each sound goes through its output bus's node (the game's Audio settings) into its master.
    // A mono take leaves its voice through its fold's panner (`panLaw.ts`), then its chain node.
    const chainOf = (voice: { connections: unknown[] }) => {
      const first = voice.connections[0] as { connections: unknown[] }
      return (ctx.panners.includes(first as never) ? first.connections[0] : first) as { connections: unknown[] }
    }
    p.play('/a.ogg')
    const world = ctx.gains[ctx.gains.length - 1]
    const worldChain = chainOf(world)
    expect(worldChain.connections).toContain(worldIn)
    expect(world.connections).not.toContain(volume)
    p.play('/a.ogg', undefined, undefined, undefined, { own: true })
    const own = ctx.gains[ctx.gains.length - 1]
    const ownChain = chainOf(own)
    expect(ownChain.connections).toContain(ownIn)
    expect(ownChain.connections).not.toContain(worldIn)
    // The reverb return goes through the reverb group's node into the world; the buses are the world's.
    expect(p.reverbBus().out).toBe(reverbReturn)
    expect(reverbReturn.connections).toEqual([worldIn])
    expect((p.engineBus(1).out as unknown as { connections: unknown[] }).connections).toContain(worldChain)
  })

  it('the own bus takes the sounds without a place, never the announcer', () => {
    expect(playsOnOwnBus({})).toBe(true)
    expect(playsOnOwnBus({ at: { x: 0, y: 0 } })).toBe(false)
    expect(playsOnOwnBus({ announcer: true })).toBe(false)
  })
})

describe('masterBus — the two buses in the export', () => {
  afterEach(() => vi.unstubAllGlobals())

  const tone = (seconds: number, amp: number) => {
    const n = Math.round(seconds * MIX_SAMPLE_RATE)
    const buf = new FakeAudioBuffer(1, n, MIX_SAMPLE_RATE)
    const d = buf.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = amp * Math.sin((2 * Math.PI * 440 * i) / MIX_SAMPLE_RATE)
    return buf as unknown as AudioBuffer
  }
  const buffers = new Map<string, AudioBuffer | null>([
    ['loud', tone(0.5, 0.9)],
    ['quiet', tone(1.5, 0.05)],
  ])
  const sound = (atMs: number, stem: string, own = false): MixedSound => ({
    atMs,
    stem,
    draw: { gainDb: 0, playbackRate: 1 },
    family: 'sfx',
    ...(own ? { own: true } : {}),
  })
  const render = async (sounds: MixedSound[], path: MixRenderPath) => {
    const out = await renderAudioMix({ sounds, engines: [], shields: [] }, buffers, 2000, { volume: 1, distancePercent: 0 }, {}, path)
    if (!out) throw new Error('no render')
    return out.getChannelData(0)
  }

  for (const path of ['just-in-time', 'grouped'] as const) {
    it(`${path}: the own shot never ducks the world (each bus compresses alone, then they add)`, async () => {
      vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext)
      const world = await render([sound(0, 'quiet')], path)
      const own = await render([sound(100, 'loud', true)], path)
      const both = await render([sound(0, 'quiet'), sound(100, 'loud', true)], path)
      let diff = 0
      for (let i = 0; i < both.length; i++) diff = Math.max(diff, Math.abs(both[i] - (world[i] + own[i])))
      expect(diff).toBeLessThan(1e-5)
      // On one bus the loud sound would have ducked the quiet one.
      const shared = await render([sound(0, 'quiet'), sound(100, 'loud')], path)
      let sharedDiff = 0
      for (let i = 0; i < shared.length; i++) sharedDiff = Math.max(sharedDiff, Math.abs(shared[i] - (world[i] + own[i])))
      expect(sharedDiff).toBeGreaterThan(1e-3)
    })

    it(`${path}: the game's Audio settings: Dynamic Mode is uncompressed, Compressed Mode is the live math`, async () => {
      vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext)
      const loud = { ...sound(0, 'loud'), chainGain: 0.5 }
      const renderWith = async (masters: { compress: boolean; gain: number }[]) => {
        const out = await renderAudioMix({ sounds: [loud], engines: [], shields: [] }, buffers, 2000, { volume: 1, distancePercent: 0, masters }, {}, path)
        if (!out) throw new Error('no render')
        return out.getChannelData(0)
      }
      // The first 0.2 s: the hold, before the envelope's end fade. The mono tone without a place is
      // 2D: its left channel carries it at the game's 0.7071 (`panLaw.direct2dMatrix`).
      const [[foldL]] = direct2dMatrix(1)
      const src = (buffers.get('loud') as AudioBuffer).getChannelData(0).slice(0, Math.round(0.2 * MIX_SAMPLE_RATE)).map((v) => v * foldL)
      // Dynamic Mode: both compressors bypassed, the master fader at 0.8: the tone at 0.5 x 0.8.
      const dynamic = await renderWith([{ compress: false, gain: 0.8 }, { compress: false, gain: 0.8 }])
      let dDiff = 0
      for (let i = 0; i < src.length; i++) dDiff = Math.max(dDiff, Math.abs(dynamic[i] - src[i] * 0.5 * 0.8))
      expect(dDiff).toBeLessThan(1e-5)
      // Compressed Mode: the game's compressor over the chain-scaled tone, then the fader.
      const compressed = await renderWith([{ compress: true, gain: 0.8 }, { compress: true, gain: 0.8 }])
      const want = new Float32Array(compressed.length)
      for (let i = 0; i < src.length; i++) want[i] = src[i] * 0.5
      compressTrack([want], MASTER_COMPRESSOR, MIX_SAMPLE_RATE)
      let cDiff = 0
      for (let i = 0; i < src.length; i++) cDiff = Math.max(cDiff, Math.abs(compressed[i] - want[i] * 0.8))
      expect(cDiff).toBeLessThan(1e-4)
      // And the two modes differ (the compressor and its output level act only in Compressed Mode).
      let modeDiff = 0
      for (let i = 0; i < src.length; i++) modeDiff = Math.max(modeDiff, Math.abs(compressed[i] - dynamic[i]))
      expect(modeDiff).toBeGreaterThan(1e-3)
    })
  }
})

describe('masterBus — the worklet', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads the module once, then puts the worklet between input and output level', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    const addModule = vi.fn(() => Promise.resolve())
    ctx.audioWorklet = { addModule }
    const nodes: { name: string; options: { processorOptions: unknown }; connections: unknown[] }[] = []
    vi.stubGlobal(
      'AudioWorkletNode',
      function AudioWorkletNodeDouble(_ctx: unknown, name: string, options: { processorOptions: unknown }) {
        const node = { name, options, connections: [] as unknown[], connect(n: unknown) { node.connections.push(n) } }
        nodes.push(node)
        return node
      },
    )
    const url = vi.fn(() => Promise.resolve('/assets/worklet.js'))
    const a = masterCompressor(ctx as unknown as BaseAudioContext, url)
    const b = masterCompressor(ctx as unknown as BaseAudioContext, url)
    expect(await a.ready).toBe(true)
    expect(await b.ready).toBe(true)
    expect(url).toHaveBeenCalledTimes(1)
    expect(addModule).toHaveBeenCalledWith('/assets/worklet.js')
    const [inA, outA] = ctx.gains
    expect(nodes[0].name).toBe(GAME_COMPRESSOR_PROCESSOR)
    expect(nodes[0].options.processorOptions).toEqual({ ...MASTER_COMPRESSOR, outputDb: 0 })
    expect(inA.connections).toEqual([nodes[0]])
    expect(nodes[0].connections).toEqual([outA])
  })

  it('dispose stops the processor, closes its port and unhooks the node (or makes none if the module is still loading)', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    ctx.audioWorklet = { addModule: () => Promise.resolve() }
    const made: { port: { onmessage: unknown; postMessage: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }; disconnect: ReturnType<typeof vi.fn> }[] = []
    vi.stubGlobal('AudioWorkletNode', function AudioWorkletNodeDouble() {
      const node = { port: { onmessage: null as unknown, postMessage: vi.fn(), close: vi.fn() }, connect() {}, disconnect: vi.fn() }
      made.push(node)
      return node
    })
    const url = () => Promise.resolve('/x.js')
    const m = masterCompressor(ctx as unknown as BaseAudioContext, url)
    expect(await m.ready).toBe(true)
    expect(typeof made[0].port.onmessage).toBe('function')
    const input = ctx.gains[0] as unknown as { connections: unknown[] }
    expect(input.connections).toContain(made[0])
    const stopped = m.dispose()
    // The input is cut BEFORE the stop: a node still fed stays pending whatever `process` returns.
    expect(input.connections).not.toContain(made[0])
    // Asked to stop; the port stays open until the processor says it has, so its `return false`
    // happens while the context still runs.
    expect(made[0].port.postMessage).toHaveBeenCalledWith({ stop: true })
    expect(made[0].port.close).not.toHaveBeenCalled()
    expect(m.dispose()).toBe(stopped) // twice is the same wait
    ;(made[0].port.onmessage as (ev: { data: unknown }) => void)({ data: { stopped: true } })
    await stopped
    expect(made[0].port.onmessage).toBeNull()
    expect(made[0].port.close).toHaveBeenCalledTimes(1)
    expect(made[0].disconnect).toHaveBeenCalled()
    // Disposed before the module resolved: no node is ever made.
    const early = masterCompressor(ctx as unknown as BaseAudioContext, url)
    await early.dispose()
    expect(await early.ready).toBe(false)
    expect(made).toHaveLength(1)
  })

  it('keeps the pass-through when the module fails to load', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    ctx.audioWorklet = { addModule: () => Promise.reject(new Error('no')) }
    vi.stubGlobal('AudioWorkletNode', function AudioWorkletNodeDouble() {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(await m.ready).toBe(false)
    expect(ctx.gains[0].connections).toEqual([ctx.gains[1]])
    warn.mockRestore()
  })
})

describe('masterBus — the debug hook (soundDebugHook.ts)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reports loading, then worklet, once the module resolves', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    ctx.audioWorklet = { addModule: () => Promise.resolve() }
    vi.stubGlobal(
      'AudioWorkletNode',
      function AudioWorkletNodeDouble() {
        return { connect() {} }
      },
    )
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(m.status()).toBe('loading')
    expect(await m.ready).toBe(true)
    expect(m.status()).toBe('worklet')
    expect(m.error()).toBeUndefined()
  })

  it('reports passthrough with the error when the module rejects', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    ctx.audioWorklet = { addModule: () => Promise.reject(new Error('addModule failed')) }
    vi.stubGlobal('AudioWorkletNode', function AudioWorkletNodeDouble() {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(await m.ready).toBe(false)
    expect(m.status()).toBe('passthrough')
    expect(m.error()).toBe('addModule failed')
    warn.mockRestore()
  })

  it('reports passthrough immediately when the context has no AudioWorklet support', () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(m.status()).toBe('passthrough')
    expect(m.error()).toBeUndefined()
  })

  it('tracks bypass through setBypass', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(m.bypassed()).toBe(false)
    m.setBypass(true)
    expect(m.bypassed()).toBe(true)
  })

  it('tracks the worklet port messages as reductionDb and maxReductionDb', async () => {
    const ctx = installFakeAudio(3).ctx as FakeContext & { audioWorklet?: unknown }
    ctx.audioWorklet = { addModule: () => Promise.resolve() }
    let port: { onmessage?: (ev: { data: { reductionDb: number } }) => void } = {}
    vi.stubGlobal(
      'AudioWorkletNode',
      function AudioWorkletNodeDouble() {
        port = {}
        return { connect() {}, port }
      },
    )
    const m = masterCompressor(ctx as unknown as BaseAudioContext, () => Promise.resolve('/x.js'))
    expect(await m.ready).toBe(true)
    expect(m.reductionDb()).toBe(0)
    expect(m.maxReductionDb()).toBe(0)
    port.onmessage?.({ data: { reductionDb: -3.2 } })
    expect(m.reductionDb()).toBe(-3.2)
    expect(m.maxReductionDb()).toBe(-3.2)
    port.onmessage?.({ data: { reductionDb: -1 } })
    expect(m.reductionDb()).toBe(-1)
    // max stays the most negative seen, not the latest.
    expect(m.maxReductionDb()).toBe(-3.2)
  })
})
