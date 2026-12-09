// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests of the real-time engine player (vehicleEnginePlayer.ts): eng_start / eng_stop fire only on
 * a real edge during playback, a seek resumes the loop without them, and the followed driver's
 * vehicle plays its first-person event on the own bus, switched at the same loop phase.
 */
import { describe, expect, it } from 'vitest'

import { VehicleEnginePlayer } from './vehicleEnginePlayer'
import type { EnginePlan } from './vehicleEngineSound'

interface Started {
  stem: string
  loop: boolean
  offset: number
  out: string
}

interface FakeNode {
  name: string
  next: FakeNode | null
}

/** A recording stand-in for the Web Audio context: each started source names its stem and bus. */
function fakePort() {
  const started: Started[] = []
  const node = (name: string) => {
    const n = {
      name,
      next: null as FakeNode | null,
      gain: { value: 1, setValueAtTime() {}, setValueCurveAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
      connect(to: FakeNode) {
        n.next = to
      },
      disconnect() {},
    }
    return n
  }
  const fake = {
    currentTime: 10,
    createGain: () => node(''),
    createBufferSource: () => {
      const src = {
        ...node(''),
        buffer: null as { stem: string; duration: number } | null,
        loop: false,
        onended: null as unknown,
        playbackRate: { setTargetAtTime() {} },
        start(_t: number, offset = 0) {
          // The source's gain chain is wired before it starts: follow it to the bus.
          let n: FakeNode | null = src.next
          while (n && n.name === '') n = n.next
          started.push({ stem: src.buffer?.stem ?? '?', loop: src.loop, offset, out: n?.name ?? '?' })
        },
        stop() {},
      }
      src.connect = (to: FakeNode) => {
        src.next = to
      }
      return src
    },
  }
  const port = {
    ctx: fake as unknown as BaseAudioContext,
    out: node('world') as unknown as AudioNode,
    ownOut: node('own') as unknown as AudioNode,
    bufferOf: (stem: string) => ({ stem, duration: 4 }) as unknown as AudioBuffer,
  }
  return { port, started, ctx: fake }
}

const shot = (stem: string) => ({ layers: [[{ stem, gain: 1 }]] })

const PLAN: EnginePlan = {
  family: 'warthog',
  stems: {
    loop: 'np_loop',
    layers: [{ stem: 'np_loop', gain: 1 }],
    start: shot('np_start'),
    stop: shot('np_stop'),
    own: { layers: [{ stem: 'p_loop', gain: 1 }], start: shot('p_start'), stop: shot('p_stop') },
  },
  episodes: [{ t0Ms: 1_000, t1Ms: 5_000, arrets: [] }],
  drivers: [{ t0Ms: 800, xuid: 'me' }],
}

describe('VehicleEnginePlayer — eng_start / eng_stop on the seat edges', () => {
  it('a real rising edge fires eng_start with the loop; the falling edge fires eng_stop', () => {
    const { port, started } = fakePort()
    const p = new VehicleEnginePlayer(port)
    p.setPlans([PLAN])
    p.sync(900)
    p.sync(1_050)
    expect(started.map((s) => s.stem)).toEqual(['np_start', 'np_loop'])
    for (let ms = 1_100; ms <= 5_000; ms += 100) p.sync(ms)
    expect(started.map((s) => s.stem)).toEqual(['np_start', 'np_loop', 'np_stop'])
  })

  it('a seek into the middle of a ride resumes the loop without eng_start', () => {
    const { port, started } = fakePort()
    const p = new VehicleEnginePlayer(port)
    p.setPlans([PLAN])
    p.sync(900)
    p.sync(3_000) // a 2.1 s jump: not continuous
    expect(started.map((s) => s.stem)).toEqual(['np_loop'])
  })
})

/** A context whose nodes record every connection (a node may feed several), with gain values. */
function graphPort() {
  interface GNode { name: string; outs: GNode[]; gain: { value: number; setValueAtTime(v: number): void; setValueCurveAtTime(): void; cancelScheduledValues(): void; setTargetAtTime(): void } }
  const node = (name: string): GNode & { connect(to: GNode): void; disconnect(): void } => {
    const n = {
      name,
      outs: [] as GNode[],
      gain: { value: 1, setValueAtTime(v: number) { n.gain.value = v }, setValueCurveAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
      connect(to: GNode) { n.outs.push(to) },
      disconnect() {},
    }
    return n
  }
  const sources: { stem: string; node: GNode }[] = []
  const ctx = {
    currentTime: 10,
    createGain: () => node(''),
    createBufferSource: () => {
      const src = { ...node(''), buffer: null as { stem: string } | null, loop: false, onended: null as unknown, playbackRate: { setTargetAtTime() {} }, start() { sources.push({ stem: src.buffer?.stem ?? '?', node: src }) }, stop() {} }
      src.connect = (to: GNode) => { src.outs.push(to) }
      return src
    },
  }
  const send = node('send')
  const port = {
    ctx: ctx as unknown as BaseAudioContext,
    out: node('world') as unknown as AudioNode,
    send: send as unknown as AudioNode,
    bufferOf: (stem: string) => ({ stem, duration: 4 }) as unknown as AudioBuffer,
  }
  /** The product of the gains on the path from a stem's source to `send`, or null when none reaches it. */
  const sendOf = (stem: string): number | null => {
    const s = sources.find((x) => x.stem === stem)
    const walk = (n: GNode, g: number): number | null => {
      if (n === send) return g
      for (const o of n.outs) {
        const r = walk(o, g * (o === send ? 1 : o.gain.value))
        if (r !== null) return r
      }
      return null
    }
    return s ? walk(s.node, 1) : null
  }
  return { port, sendOf }
}

describe('VehicleEnginePlayer — each layer feeds the zone reverb at its own game send', () => {
  // The Warthog's third-person engine loop container 000f7b50 uses the game-defined aux sends (ON,
  // +5 dB, vehiclesounds manifest 12); a layer without `reverbDb` is OFF in the data: dry.
  const plan: EnginePlan = {
    family: 'warthog',
    stems: {
      loop: 'loop_on',
      layers: [{ stem: 'loop_on', gain: 1, reverbDb: 5 }, { stem: 'loop_off', gain: 1 }],
      start: { layers: [[{ stem: 'start_on', gain: 1, reverbDb: 5 }], [{ stem: 'start_off', gain: 1 }]] },
    },
    episodes: [{ t0Ms: 1_000, t1Ms: 5_000, arrets: [] }],
    drivers: [],
  }

  it('an ON layer and one-shot take send at reverbSendOf(reverbDb); an OFF one is dry', () => {
    const { port, sendOf } = graphPort()
    const p = new VehicleEnginePlayer(port)
    p.setPlans([plan])
    p.sync(900)
    p.sync(1_050)
    const want = 10 ** (5 / 20)
    expect(sendOf('loop_on')).toBeCloseTo(want, 6)
    expect(sendOf('start_on')).toBeCloseTo(want, 6)
    expect(sendOf('loop_off')).toBeNull()
    expect(sendOf('start_off')).toBeNull()
  })
})

describe('VehicleEnginePlayer — the followed driver hears the first-person event', () => {
  it('plays the player event on the own bus, and switches at the same loop phase on a follow change', () => {
    const { port, started, ctx } = fakePort()
    const p = new VehicleEnginePlayer(port)
    p.setPlans([PLAN])
    p.setFollowed('me')
    p.sync(900)
    p.sync(1_050)
    expect(started.map((s) => [s.stem, s.out])).toEqual([['p_start', 'own'], ['p_loop', 'own']])
    ctx.currentTime += 1.5
    p.setFollowed('someone else')
    p.sync(1_100)
    const last = started[started.length - 1]
    expect(last.stem).toBe('np_loop')
    expect(last.out).toBe('world')
    expect(last.offset).toBeCloseTo(1.5, 6)
  })
})
