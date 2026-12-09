// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * reverbMix.test.ts — the export's zone reverb gives the live player's numbers: the same room at
 * the same listener position, the same switch and crossfade, the same return level.
 */
import { describe, expect, it, vi } from 'vitest'

import type { AmbienceLayout } from './ambienceZones'
import { mixRoomReturnGain, planReverbRooms, reverbFilesNeeded, wireReverbRooms, type MixReverb } from './reverbMix'
import { AMBIENCE_MIX_STEP_S } from './ambienceMix'
import { REVERB_CROSSFADE_S, REVERB_SWITCH_HOLD_S, ZoneReverbPlayer, reverbReturnDb, type ReverbBus } from './zoneReverb'

function zoneLayout(): AmbienceLayout {
  return {
    fallback: '', files: {}, fallbackReverb: 'hall',
    reverbs: { hall: { file: 'hall.wav', wetDb: -6, returnDb: -2 }, room: { file: 'room.wav', wetDb: -12 } },
    zones: [
      { zone: 1, loop: '', reverb: 'room', floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
    ],
  }
}

/** The live player on a recording bus: its rooms' wet gains and its current room. */
async function livePlayer() {
  const gains: { gain: { value: number; setValueAtTime: () => void; linearRampToValueAtTime: () => void; cancelScheduledValues: () => void }; connect: () => void }[] = []
  const ctx = {
    currentTime: 0,
    createGain: () => {
      const node = { gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }
      gains.push(node)
      return node
    },
    createConvolver: () => ({ normalize: true, buffer: null, connect: vi.fn(), disconnect: vi.fn() }),
    decodeAudioData: vi.fn(async () => ({}) as AudioBuffer),
  }
  const bus = { ctx, send: { connect: vi.fn() }, out: {} } as unknown as ReverbBus
  const player = new ZoneReverbPlayer(bus, (f) => f, async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) as Response)
  player.setLayout(zoneLayout())
  await vi.waitFor(() => expect(gains).toHaveLength(4))
  return { player, ctx, gains }
}

const inside = { x: 10, y: 10, heading: 0 }
const outside = { x: 50, y: 50, heading: 0 }

describe('planReverbRooms — the live room switch over film time', () => {
  it('picks the room the live player picks at the same listener position, 2D included', async () => {
    const { player, ctx } = await livePlayer()
    for (const pos of [inside, outside, null]) {
      // Live, held past the switch hold.
      player.setListener(pos)
      ctx.currentTime += REVERB_SWITCH_HOLD_S + 0.01
      player.setListener(pos)
      ctx.currentTime += 1
      const plans = planReverbRooms(zoneLayout(), 5, () => pos)
      expect(plans.filter((p) => p.initial === 1).map((p) => p.room)).toEqual([player.current()])
    }
    // A 2D export (no listener) keeps the catch-all room, as the 2D view.
    expect(planReverbRooms(zoneLayout(), 5, () => null)).toEqual([{ room: 'hall', initial: 1, ramps: [] }])
  })

  it('holds a new room for the live hold, then crossfades over the live crossfade', () => {
    // The listener walks into the room at 1 s.
    const plans = planReverbRooms(zoneLayout(), 4, (tS) => (tS < 1 ? outside : inside))
    const hall = plans.find((p) => p.room === 'hall')!
    const room = plans.find((p) => p.room === 'room')!
    expect(hall.initial).toBe(1)
    expect(room.initial).toBe(0)
    const switchAt = hall.ramps[0].atS
    // The first step whose hold reaches REVERB_SWITCH_HOLD_S after 1 s (steps of AMBIENCE_MIX_STEP_S).
    expect(switchAt).toBeGreaterThanOrEqual(1 + REVERB_SWITCH_HOLD_S - 1e-9)
    expect(switchAt).toBeLessThan(1 + REVERB_SWITCH_HOLD_S + AMBIENCE_MIX_STEP_S)
    expect(hall.ramps).toEqual([{ atS: switchAt, from: 1, to: 0 }])
    expect(room.ramps).toEqual([{ atS: switchAt, from: 0, to: 1 }])
  })

  it('serves only the rooms the clip uses', () => {
    const plans = planReverbRooms(zoneLayout(), 4, () => outside)
    expect([...reverbFilesNeeded(zoneLayout(), plans)]).toEqual([['hall', 'hall.wav']])
  })
})

describe('the return level — the same as live', () => {
  it('each room returns at its live wet gain times the reverb return bus', async () => {
    const { gains } = await livePlayer()
    const layout = zoneLayout()
    // Live: [input, wet] per room in load order; the return bus (`reverbReturn`) multiplies after.
    const liveWet = [gains[1].gain.value, gains[3].gain.value]
    const returnBus = 0.7
    expect(mixRoomReturnGain(layout.reverbs!.hall, returnBus)).toBeCloseTo(liveWet[0] * returnBus, 12)
    expect(mixRoomReturnGain(layout.reverbs!.room, returnBus)).toBeCloseTo(liveWet[1] * returnBus, 12)
    expect(liveWet[0]).toBeCloseTo(10 ** (reverbReturnDb(layout.reverbs!.hall) / 20), 12)
  })

  it('wires one convolver per room, unnormalized, its input automated by its plan', () => {
    const nodes: { kind: string; gain?: { value: number; calls: unknown[][] }; connections: unknown[]; normalize?: boolean; buffer?: unknown }[] = []
    const make = (kind: string) => {
      const calls: unknown[][] = []
      const n = {
        kind,
        connections: [] as unknown[],
        gain: { value: 1, calls, setValueAtTime: (...a: unknown[]) => calls.push(['set', ...a]), linearRampToValueAtTime: (...a: unknown[]) => calls.push(['ramp', ...a]) },
        normalize: true,
        buffer: null as unknown,
        connect(to: unknown) {
          this.connections.push(to)
        },
      }
      nodes.push(n)
      return n
    }
    const ctx = { createGain: () => make('gain'), createConvolver: () => make('conv') } as unknown as BaseAudioContext
    const ir = {} as AudioBuffer
    const reverb: MixReverb = {
      rooms: [{ id: 'hall', ir, wetGain: 0.5 }],
      plans: [{ room: 'hall', initial: 1, ramps: [{ atS: 2, from: 1, to: 0 }] }],
      returnGain: 0.8,
    }
    const send = make('send')
    const dest = make('dest')
    wireReverbRooms(ctx, send as unknown as AudioNode, dest as unknown as AudioNode, reverb)
    const [input, conv, wet] = nodes.slice(2)
    expect(send.connections).toEqual([input])
    expect(input.gain!.calls).toEqual([['set', 1, 0], ['set', 1, 2], ['ramp', 0, 2 + REVERB_CROSSFADE_S]])
    expect(conv.normalize).toBe(false)
    expect(conv.buffer).toBe(ir)
    expect(wet.gain!.value).toBeCloseTo(0.4, 12)
    expect(wet.connections).toEqual([dest])
  })
})
