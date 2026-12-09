// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * reverbMix.ts — THE ZONE REVERB IN THE FILM EXPORT, as the live player plays it (`zoneReverb.ts`).
 *
 * Every decision is the live one, called, not copied: the room is the LISTENER's
 * (`prepareReverbZones` + `ambienceLoopAt`; without a listener, a 2D export as the 2D view, the
 * catch-all room), the switch holds `REVERB_SWITCH_HOLD_S` and crossfades the send into the old and
 * the new room over `REVERB_CROSSFADE_S` (`stepReverbSwitch`), each room's return is its wet level
 * (`reverbWetGain`, `REVERB_IR_LEVEL_DB` included) times the reverb return bus
 * (`chainGainBelowMaster(SFX_STAND_IN)`, the live `reverbReturn`), into the world master BEFORE its
 * compressor (live: `reverbReturn` -> `mix`, the world compressor's input). Each voice's send level
 * is `replayAudio.voiceSendOf` (event voices) or the beds' own (`ambienceBed.applyEmitterPlacement`,
 * `reverbSendOf` at scale 1 for a bed).
 *
 * THE GRAPH: ONE convolver per room the clip uses (never per voice), every sending voice feeding
 * one send bus, each room's input gain automated over film time. The live beat reads the listener
 * every frame; the export reads it every `AMBIENCE_MIX_STEP_S` (the beds' step), so a switch lands
 * up to one step later (INFERRED, within 0.1 s).
 *
 * Deterministic: no random pick (the impulse responses are the server's fixed files).
 */
import { AMBIENCE_MIX_STEP_S } from './ambienceMix'
import { ambienceLoopAt, prepareReverbZones, type AmbienceLayout } from './ambienceZones'
import type { SoundListener } from './soundSpatial'
import { REVERB_CROSSFADE_S, reverbWetGain, stepReverbSwitch, type ReverbSwitch } from './zoneReverb'

/** One room's send input over the clip (clip seconds): its gain at 0, then each crossfade ramp. */
export interface RoomInputPlan {
  room: string
  initial: number
  ramps: { atS: number; from: number; to: number }[]
}

/** The export's zone reverb: the rooms the clip uses with their responses, their inputs, the return bus. */
export interface MixReverb {
  rooms: { id: string; ir: AudioBuffer; wetGain: number }[]
  plans: RoomInputPlan[]
  /** The reverb return bus gain (live `reverbReturn`: `chainGainBelowMaster(SFX_STAND_IN)`); 1 without settings. */
  returnGain: number
}

/** A room's input gain at `tS` under its plan (the live linear ramp, read where a new one starts). */
function inputAt(p: RoomInputPlan, tS: number): number {
  const r = p.ramps[p.ramps.length - 1]
  if (!r || tS < r.atS) return p.initial
  if (tS >= r.atS + REVERB_CROSSFADE_S) return r.to
  return r.from + ((r.to - r.from) * (tS - r.atS)) / REVERB_CROSSFADE_S
}

/**
 * planReverbRooms — each room's send input over the clip: the listener's room at the clip's start
 * at full input (the steady state the live player is in by then), then every switch the live rule
 * takes (`stepReverbSwitch`), the old room ramped to 0 and the new one to 1 over
 * `REVERB_CROSSFADE_S` from the value each holds then. Only rooms the clip uses are returned; the
 * empty room ('': no reverb there) never is.
 */
export function planReverbRooms(layout: AmbienceLayout, durationS: number, listenerAt: (tS: number) => SoundListener | null): RoomInputPlan[] {
  if (!layout.reverbs) return []
  const prepared = prepareReverbZones(layout)
  const sw: ReverbSwitch = { target: ambienceLoopAt(prepared, listenerAt(0)), candidate: null, candidateSince: 0 }
  const plans = new Map<string, RoomInputPlan>()
  const planOf = (room: string) => {
    let p = plans.get(room)
    if (!p) {
      p = { room, initial: 0, ramps: [] }
      plans.set(room, p)
    }
    return p
  }
  if (sw.target) planOf(sw.target).initial = 1
  for (let k = 1; k * AMBIENCE_MIX_STEP_S < durationS; k++) {
    const t = k * AMBIENCE_MIX_STEP_S
    const from = sw.target
    if (!stepReverbSwitch(sw, ambienceLoopAt(prepared, listenerAt(t)), t)) continue
    for (const [room, to] of [[from, 0], [sw.target, 1]] as const) {
      if (!room) continue
      const p = planOf(room)
      p.ramps.push({ atS: t, from: inputAt(p, t), to })
    }
  }
  return [...plans.values()].filter((p) => !!layout.reverbs?.[p.room])
}

/** The rooms of `plans` whose response a layout serves, as files to decode (room id -> file). */
export function reverbFilesNeeded(layout: AmbienceLayout, plans: readonly RoomInputPlan[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const p of plans) {
    const r = layout.reverbs?.[p.room]
    if (r) out.set(p.room, r.file)
  }
  return out
}

/** The return gain of a room in the export: its wet level times the reverb return bus (live: two nodes, one product). */
export function mixRoomReturnGain(r: { wetDb: number; returnDb?: number }, returnBusGain: number): number {
  return reverbWetGain(r) * returnBusGain
}

/**
 * wireReverbRooms — the send bus `send` into one convolver per room (normalize off, as live), each
 * behind its input gain automated by its plan (clip seconds = context seconds), each returned at
 * its gain into `destination`. Returns the nodes made.
 */
export function wireReverbRooms(ctx: BaseAudioContext, send: AudioNode, destination: AudioNode, reverb: MixReverb): AudioNode[] {
  const nodes: AudioNode[] = []
  for (const room of reverb.rooms) {
    const plan = reverb.plans.find((p) => p.room === room.id)
    if (!plan) continue
    const input = ctx.createGain()
    input.gain.setValueAtTime(plan.initial, 0)
    for (const r of plan.ramps) {
      input.gain.setValueAtTime(r.from, r.atS)
      input.gain.linearRampToValueAtTime(r.to, r.atS + REVERB_CROSSFADE_S)
    }
    const conv = ctx.createConvolver()
    conv.normalize = false
    conv.buffer = room.ir
    const wet = ctx.createGain()
    wet.gain.value = room.wetGain * reverb.returnGain
    send.connect(input)
    input.connect(conv)
    conv.connect(wet)
    wet.connect(destination)
    nodes.push(input, conv, wet)
  }
  return nodes
}
