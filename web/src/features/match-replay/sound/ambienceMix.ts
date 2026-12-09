// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ambienceMix.ts — THE MAP'S AMBIENCE IN THE FILM EXPORT: the zone bed, the Forge sweetener and the
 * placed emitters (Forge FX loops and scenario point emitters), as the live beds play them
 * (`ambienceBed.ts`), stepped over film time instead of wall-clock time.
 *
 * Every decision is the live player's own pure part, not a copy: the loop level
 * (`ambienceLoopLevel`), the zone switch hold (`stepBedSwitch`), the emitter budget
 * (`emitterLevelAt` + `pickEmitterVoices`, `AMBIENCE_EMITTER_CAP`), each emitter's placement
 * (`emitterPlacementAt`: falloff, pan by the game's 3D fold, LPF/HPF) and its node chain and
 * automation (`wireEmitterChain`, `applyEmitterPlacement`). The fades and the loops' remembered
 * offsets (`bedOffsetS`) are the live ones too. The output bus gain (`AMBIENCE_BUS_GAIN` x the
 * loop's bus chain under the game's Audio settings and live states) multiplies each loop's level,
 * as the live bus and chain node do.
 *
 * THE STEP. The live beat moves the listener once per animation frame; the export reads it every
 * `AMBIENCE_MIX_STEP_S` of film. Each move is itself smoothed over `EMITTER_SMOOTH_S` (live and
 * here), so the two agree to within that smoothing (INFERRED, not measured).
 *
 * WITHOUT A LISTENER (a 2D export, like the 2D view): the bed is the layout's fallback loop and no
 * emitter sounds (`emitterPlacementAt` and the live `startEmitters` both go silent).
 *
 * Deterministic: no random pick anywhere in the ambience.
 *
 * THE ZONE REVERB SEND (`reverbMix.ts`): a loop the layout's `sends` names feeds the render's send
 * bus, a bed or the sweetener at scale 1 after its gain, an emitter at its placement's level, as
 * live; its bus chain gain sits after the tap, as the live chain node does.
 */
import {
  AMBIENCE_BUS_GAIN,
  AMBIENCE_CROSSFADE_S,
  AMBIENCE_EMITTER_CAP,
  AMBIENCE_FADE_IN_S,
  AMBIENCE_FADE_OUT_S,
  ambienceLoopLevel,
  applyEmitterPlacement,
  bedFold,
  bedOffsetS,
  emitterLevelAt,
  emitterPlacementAt,
  pickEmitterVoices,
  stepBedSwitch,
  wireEmitterChain,
  type BedSwitch,
  type EmitterPlacement,
} from './ambienceBed'
import { ambienceLoopAt, prepareAmbienceZones, type AmbienceEmitter, type AmbienceLayout } from './ambienceZones'
import type { MixSend, MixSource } from './mixRender'
import { reverbSendOf } from './zoneReverb'
import { shiftedTime } from './mixTime'
import { channelsOf } from './panLaw'
import { falloffFrom, type SoundFalloff, type SoundListener } from './soundSpatial'

/** How often the export reads the listener for the bed switch and the emitter budget, in film seconds. */
export const AMBIENCE_MIX_STEP_S = 0.1

/** What the export's ambience reads: the match's layout, the clip's range and listener, the bus gains. */
export interface AmbienceMixInput {
  layout: AmbienceLayout
  /** The clip's range on the film axis (ms). */
  bounds: { startMs: number; endMs: number }
  listenerAt?: (ms: number) => SoundListener | null
  /** A loop's output bus chain gain below the master (`chainGainBelowMaster`); absent: 1. */
  chainGainOf?: (busId: string | undefined) => number
}

/** One bed or sweetener voice: a loop played from `startS` (clip s), faded in, and stopped at `stopS`. */
export interface BedSegment {
  loop: string
  startS: number
  fadeInS: number
  /** When its fade-out starts (clip s); absent, it plays to the end of the track. */
  stopS?: number
  fadeOutS: number
}

/** One emitter voice: from its start to its stop, with its placement at every step. */
export interface EmitterSegment {
  index: number
  emitter: AmbienceEmitter
  startS: number
  offsetS: number
  stopS?: number
  points: { tS: number; p: EmitterPlacement; fadeIn: boolean }[]
}

/** The listener at a clip moment (s). */
function listenerAtClip(input: AmbienceMixInput, tS: number): SoundListener | null {
  return input.listenerAt?.(input.bounds.startMs + tS * 1000) ?? null
}

/** The clip's step times, 0 included, up to its duration. */
function steps(durationS: number): number[] {
  const out: number[] = []
  for (let k = 0; k * AMBIENCE_MIX_STEP_S < durationS; k++) out.push(k * AMBIENCE_MIX_STEP_S)
  return out
}

/**
 * planBeds — the bed voices over the clip: the listener's zone loop at the start (fading in over
 * the live fade), then every zone switch the live hold rule (`stepBedSwitch`) takes, crossfaded over
 * `AMBIENCE_CROSSFADE_S`; the sweetener (when the variant has one) under the whole clip.
 */
export function planBeds(input: AmbienceMixInput): BedSegment[] {
  const { layout, bounds } = input
  const durationS = (bounds.endMs - bounds.startMs) / 1000
  const prepared = prepareAmbienceZones(layout)
  const sw: BedSwitch = { target: ambienceLoopAt(prepared, listenerAtClip(input, 0)), candidate: null, candidateSince: 0 }
  const out: BedSegment[] = [{ loop: sw.target as string, startS: 0, fadeInS: AMBIENCE_FADE_IN_S, fadeOutS: AMBIENCE_CROSSFADE_S }]
  for (const t of steps(durationS)) {
    if (t === 0) continue
    if (!stepBedSwitch(sw, ambienceLoopAt(prepared, listenerAtClip(input, t)), t)) continue
    out[out.length - 1].stopS = t
    out.push({ loop: sw.target as string, startS: t, fadeInS: AMBIENCE_CROSSFADE_S, fadeOutS: AMBIENCE_CROSSFADE_S })
  }
  const sweet = layout.sweetener
  if (sweet && layout.files[sweet]) out.push({ loop: sweet, startS: 0, fadeInS: AMBIENCE_FADE_IN_S, fadeOutS: AMBIENCE_FADE_OUT_S })
  return out
}

/** The emitter loops the clip can play: none without a listener (a 2D export). */
export function emitterLoopsNeeded(input: AmbienceMixInput): string[] {
  if (!input.listenerAt) return []
  return [...new Set((input.layout.emitters ?? []).filter((e) => !!input.layout.files[e.loop]).map((e) => e.loop))]
}

/**
 * planEmitters — the emitter voices over the clip: at every step, the live budget (the emitters
 * whose loop decoded and whose level at the listener is not silent, loudest first, at most
 * `AMBIENCE_EMITTER_CAP`) starts the new ones (fading in) and stops the dropped ones (fading out,
 * their loop's place remembered for their next start); the sounding ones are placed again.
 */
export function planEmitters(input: AmbienceMixInput, bufferOf: (loop: string) => AudioBuffer | null | undefined): EmitterSegment[] {
  const { layout, bounds } = input
  const emitters = (layout.emitters ?? []).filter((e) => !!layout.files[e.loop])
  if (emitters.length === 0 || !input.listenerAt) return []
  const durationS = (bounds.endMs - bounds.startMs) / 1000
  const curves = new Map<string, SoundFalloff | null>()
  const curveOf = (loop: string) => {
    let c = curves.get(loop)
    if (c === undefined) {
      c = falloffFrom(layout.falloffs?.[loop]) ?? null
      curves.set(loop, c)
    }
    return c
  }
  const out: EmitterSegment[] = []
  const active = new Map<number, EmitterSegment>()
  const offsets = new Map<number, number>()
  const stop = (i: number, seg: EmitterSegment, t: number) => {
    seg.stopS = t
    offsets.set(i, bedOffsetS(offsets.get(i) ?? 0, t - seg.startS, bufferOf(seg.emitter.loop)?.duration ?? 0))
    active.delete(i)
  }
  for (const t of steps(durationS)) {
    const listener = listenerAtClip(input, t)
    if (!listener) {
      for (const [i, seg] of [...active]) stop(i, seg, t)
      continue
    }
    const levels = emitters.map((e) => (bufferOf(e.loop) ? emitterLevelAt(e, ambienceLoopLevel(layout, e.loop), curveOf(e.loop), listener) : 0))
    const want = new Set(pickEmitterVoices(levels, AMBIENCE_EMITTER_CAP))
    for (const [i, seg] of [...active]) if (!want.has(i)) stop(i, seg, t)
    for (const i of want) {
      const e = emitters[i]
      const p = emitterPlacementAt(e, layout.falloffs?.[e.loop], listener, channelsOf(bufferOf(e.loop)))
      const seg = active.get(i)
      if (seg) {
        seg.points.push({ tS: t, p, fadeIn: false })
        continue
      }
      const fresh: EmitterSegment = { index: i, emitter: e, startS: t, offsetS: offsets.get(i) ?? 0, points: [{ tS: t, p, fadeIn: true }] }
      active.set(i, fresh)
      out.push(fresh)
    }
  }
  return out
}

/** A loop's level on the ambience bus: its own level x the ambience bus (its bus chain gain comes after, `chainOut`). */
function loopLevel(input: AmbienceMixInput, loop: string): number {
  return ambienceLoopLevel(input.layout, loop) * AMBIENCE_BUS_GAIN
}

/**
 * chainOut — a voice's dry into the world master through its bus chain gain (the live chain node,
 * after the send tap: the send never carries it). No node when the gain is 1. Returns the node
 * made, if any; nothing is connected when the reverb asks for the send only.
 */
function chainOut(ctx: BaseAudioContext, from: AudioNode, destination: AudioNode, chain: number, reverb: MixSend | undefined): AudioNode[] {
  if (reverb && !reverb.dry) return []
  if (chain === 1) {
    from.connect(destination)
    return []
  }
  const c = ctx.createGain()
  c.gain.value = chain
  from.connect(c)
  c.connect(destination)
  return [c]
}

/** A loop's send gain node fed from `from` at `scale` x `reverbSendOf` of its summed game aux send volume (live `sendOf`); null when dry. */
function loopSend(ctx: BaseAudioContext, input: AmbienceMixInput, loop: string, from: AudioNode, scale: number, reverb: MixSend | undefined): GainNode | null {
  const db = input.layout.sends?.[loop]
  if (!reverb || db === undefined) return null
  const g = ctx.createGain()
  // The live send then rides the ambience bus's send (`engineBus().send`, at the bus gain); here the
  // bus gain is already in the level the send is tapped after (`loopLevel`).
  g.gain.value = scale * reverbSendOf(db)
  from.connect(g)
  g.connect(reverb.send)
  return g
}

/** The gain a voice holds at `atS` while its fade-in from silence (to `level` by `startS + fadeS`) runs. */
function heldDuringFade(level: number, startS: number, fadeS: number, atS: number): number {
  return fadeS > 0 ? level * Math.min(1, Math.max(0, (atS - startS) / fadeS)) : level
}

/**
 * bedSources — the bed and sweetener voices as mix sources, each loop from where the live player
 * would resume it (`bedOffsetS` of what it already played), into the world master at its level.
 * The sweetener takes the bed's output bus when it names none, as live.
 */
export function bedSources(input: AmbienceMixInput, segments: readonly BedSegment[], bufferOf: (loop: string) => AudioBuffer | null | undefined): MixSource[] {
  const { layout } = input
  const offsets = new Map<string, number>()
  const out: MixSource[] = []
  for (const seg of segments) {
    const buf = bufferOf(seg.loop)
    if (!buf) continue
    const offsetS = offsets.get(seg.loop) ?? 0
    if (seg.stopS !== undefined) offsets.set(seg.loop, bedOffsetS(offsetS, seg.stopS - seg.startS, buf.duration))
    const busId = layout.busIds?.[seg.loop] ?? (seg.loop === layout.sweetener ? layout.busIds?.[layout.fallback] : undefined)
    const level = loopLevel(input, seg.loop)
    const chain = input.chainGainOf?.(busId) ?? 1
    const endS = seg.stopS !== undefined ? seg.stopS + seg.fadeOutS : Infinity
    out.push({
      startS: seg.startS,
      endS,
      ...(layout.sends?.[seg.loop] !== undefined ? { wet: true } : {}),
      wire: (ctx, destination, originS, reverb) => {
        const at = (t: number) => shiftedTime(t, originS, ctx.sampleRate)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0, at(seg.startS))
        gain.gain.linearRampToValueAtTime(level, at(seg.startS + seg.fadeInS))
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.loop = true
        bedFold(ctx, src, buf).out.connect(gain)
        const nodes: AudioNode[] = [gain, ...chainOut(ctx, gain, destination, chain, reverb)]
        // Its zone reverb send rides its gain at scale 1, as live (`AmbienceZonesPlayer.sendOf`).
        const send = loopSend(ctx, input, seg.loop, gain, 1, reverb)
        if (send) nodes.push(send)
        src.start(at(seg.startS), offsetS)
        if (seg.stopS !== undefined) {
          gain.gain.cancelScheduledValues(at(seg.stopS))
          gain.gain.setValueAtTime(heldDuringFade(level, seg.startS, seg.fadeInS, seg.stopS), at(seg.stopS))
          gain.gain.linearRampToValueAtTime(0, at(seg.stopS + seg.fadeOutS))
          src.stop(at(seg.stopS + seg.fadeOutS))
        }
        return nodes
      },
    })
  }
  return out
}

/**
 * emitterSources — the emitter voices as mix sources: the live chain (`wireEmitterChain`), placed at
 * every step by the live automation (`applyEmitterPlacement`), faded out over the live fade at
 * their stop. With the zone reverb, each sends at its live level (`applyEmitterPlacement`).
 */
export function emitterSources(input: AmbienceMixInput, segments: readonly EmitterSegment[], bufferOf: (loop: string) => AudioBuffer | null | undefined): MixSource[] {
  const { layout } = input
  const out: MixSource[] = []
  for (const seg of segments) {
    const loop = seg.emitter.loop
    const buf = bufferOf(loop)
    if (!buf) continue
    const level = loopLevel(input, loop)
    const chainGain = input.chainGainOf?.(layout.busIds?.[loop]) ?? 1
    out.push({
      startS: seg.startS,
      endS: seg.stopS !== undefined ? seg.stopS + AMBIENCE_FADE_OUT_S : Infinity,
      ...(layout.sends?.[loop] !== undefined ? { wet: true } : {}),
      wire: (ctx, destination, originS, reverb) => {
        const at = (t: number) => shiftedTime(t, originS, ctx.sampleRate)
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.loop = true
        const chain = wireEmitterChain(ctx, src, layout.falloffs?.[loop], channelsOf(buf), at(seg.startS))
        // Its send is fed before the dry gain, at its own level (live `startEmitter`), set with its placement.
        const send = loopSend(ctx, input, loop, chain.preGain, 0, reverb)
        const nodes = { gain: chain.gain, pan: chain.pan, lp: chain.lp, hp: chain.hp, send }
        for (const pt of seg.points) applyEmitterPlacement(nodes, pt.p, level, layout.sends?.[loop], at(pt.tS), pt.fadeIn, at(seg.startS))
        const released: AudioNode[] = [chain.preGain, chain.gain, ...chainOut(ctx, chain.gain, destination, chainGain, reverb)]
        if (send) released.push(send)
        src.start(at(seg.startS), seg.offsetS)
        if (seg.stopS !== undefined) {
          const last = seg.points[seg.points.length - 1]
          chain.gain.gain.cancelScheduledValues(at(seg.stopS))
          chain.gain.gain.setValueAtTime(heldDuringFade(level * last.p.gain, seg.startS, AMBIENCE_FADE_IN_S, seg.stopS), at(seg.stopS))
          chain.gain.gain.linearRampToValueAtTime(0, at(seg.stopS + AMBIENCE_FADE_OUT_S))
          src.stop(at(seg.stopS + AMBIENCE_FADE_OUT_S))
        }
        return released
      },
    })
  }
  return out
}
