// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleEnginePlayer.ts — THE REAL-TIME PLAYBACK of the vehicle engines, and nothing else.
 *
 * The event player (`replayAudio.ts`) plays envelopped one-shots; an engine is a
 * CONTINUOUS STATE (cf. the header of `vehicleEngineSound.ts`, which carries the plan and the
 * contract of the bank). This module holds the Web Audio sources of this state:
 *
 *  - CONTINUOUS ENTRY (the playback crosses T0, the seat gate's rising edge): eng_start fires and
 *    the loop starts with it, as the game's graph does.
 *  - SEEK, RESUME OR FOLLOW SWITCH INTO A RIDE: resume DIRECTLY on the loop, never eng_start
 *    (an engine start that did not take place would be a lie).
 *  - EXIT (the playback crosses T1, the falling edge): the loop fades over 150 ms and eng_stop
 *    fires whole.
 *  - THE FOLLOWED DRIVER: the vehicle he drives plays its first-person event on the own bus; a
 *    change of driver or of follow crosses to the other event at the same loop phase.
 *  - LONG STOP mid-episode (phase `arret`, unused by the seat plan): the loop fades out
 *    (`ENGINE_STOP_FADE_S`) and the chain stays open WITHOUT a voice; on the resume, a new
 *    loop rises in a fade (`ENGINE_RESTART_FADE_S`).
 *  - PAUSE / CUT / UNMOUNT: short ramp (`ENGINE_STOP_RAMP_S`, 20 ms) — the anti-click
 *    of a stop that the timeline does not narrate, not a musical envelope.
 *  - PLAYBACK SPEED ≠ 1: the BOUNDS follow the timeline (T0/T1 are detected on the ms
 *    of the replay), but the files play at NATURAL SPEED — never a `playbackRate`,
 *    therefore never a "chipmunk" engine. Beyond `SOUND_MAX_SPEED`, the wiring
 *    (`useReplaySound`) stops calling `sync` and calls `stopAll`: same silence as the
 *    rest of the track, same "sound cut by speed" message.
 *
 * THE ENGINES DO NOT COUNT IN `SOUND_MAX_VOICES`: that ceiling arbitrates equivalent one-shots
 * of a melee; cutting an engine in favor of a shot would narrate that a vehicle
 * went silent without reason. Two or three simultaneous engines are the realistic maximum of a match,
 * and the bus at 0.85 keeps them in restraint.
 */
import {
  driverAt,
  ENGINE_CROSSFADE_S,
  ENGINE_RESTART_FADE_S,
  ENGINE_STOP_FADE_S,
  ENGINE_STOP_RAMP_S,
  enginePhaseAt,
  equalPowerCurves,
  shotTakes,
  type EngineEpisode,
  type EngineLayerStem,
  type EnginePhase,
  type EnginePlan,
  type EngineShot,
} from './vehicleEngineSound'
import { rtpcAt } from './vehicleEngineGraph'
import { layerModulation } from './vehicleEngineRtpc'
import { reverbSendOf } from './zoneReverb'
import { emitterPlacementAt, wireEmitterChain, EMITTER_SMOOTH_S } from './ambienceBed'
import type { AmbienceEmitter, AmbienceFalloff } from './ambienceZones'
import { channelsOf } from './panLaw'
import type { SoundListener } from './soundSpatial'

/**
 * Timeline jump beyond which a forward move is no longer a continuous playback: same value and
 * same reason as `SOUND_RESYNC_JUMP_MS` (replaySoundCursor.ts) — but here the reseeding does
 * not SKIP sounds, it reconciles a state (cut what should no longer sound, resume the
 * loop of what should).
 */
export const ENGINE_RESYNC_JUMP_MS = 1_000

/** What the engine player asks of its host: the context, the engine buses, the buffers. */
export interface EngineAudioPort {
  ctx: BaseAudioContext
  /** The engine bus (gain 0.85 set by the host), plugged on the world master of the player. */
  out: AudioNode
  /**
   * The engine bus on the OWN master (`masterBus.playsOnOwnBus`: the followed player's own sounds),
   * for the first-person event of the vehicle he drives; absent = `out`.
   */
  ownOut?: AudioNode
  /** Decoded buffer of a stem, `null`/`undefined` = absent or not yet loaded: silence. */
  bufferOf: (stem: string) => AudioBuffer | null | undefined
  /**
   * The zone reverb's send (`ReplayAudioPlayer.engineBus().send`, at the engine bus gain). Each
   * layer and one-shot take feeds it at its own exported send (`reverbSendOf(reverbDb)`): a layer
   * whose chain leaves the game-defined aux sends off carries no `reverbDb` and stays dry (the
   * Warthog's engine loop container 000f7b50 is ON at +5 dB). Absent = every engine dry.
   */
  send?: AudioNode
}

/** A source in flight: the node, its gain, and what to turn it off cleanly. */
interface EngineVoice {
  src: AudioBufferSourceNode
  gain: GainNode
  /** The voice's post-fade reverb send (its layers' sends sum into it); absent when every layer is dry. */
  wet?: GainNode
  /** A vehicle's own engine: its other layers, started and stopped with `src`. */
  extra?: AudioBufferSourceNode[]
  /** A vehicle's own engine: every layer's source, level node, authored level and RTPC curves. */
  layers?: { src: AudioBufferSourceNode; level: GainNode; base: number; rtpcs?: EngineLayerStem['rtpcs'] }[]
  /** A third-person voice's placed layers and takes: each one's falloff nodes (gain, pan, filters). */
  placed?: PlacedNodes[]
  /** The loop plays the first-person (player) event, on the own bus. */
  own?: boolean
  /** Context time at which the loop's phase 0 sits (a switch of event keeps the phase). */
  phase0?: number
}

/** One placed layer's distance nodes (ambienceBed.wireEmitterChain) and the falloff they follow. */
interface PlacedNodes {
  f: AmbienceFalloff
  channels: number
  gain: GainNode
  pan: StereoPannerNode | null
  lp: BiquadFilterNode | null
  hp: BiquadFilterNode | null
}

/**
 * placeNodes sets each placed layer's falloff gain, pan and filter cutoffs for the vehicle at pos and
 * the listener, by the game's attenuation of that layer (vehiclesounds manifest 14). Without a
 * listener (2D view) or a position a placed layer is silent, like every positional cue.
 */
function placeNodes(nodes: readonly PlacedNodes[], pos: { x: number; y: number; z: number } | null, listener: SoundListener | null, now: number, smoothS: number): void {
  for (const n of nodes) {
    const e = { position: pos ? [pos.x, pos.y, pos.z] : [0, 0, 0] } as AmbienceEmitter
    const p = emitterPlacementAt(e, n.f, pos ? listener : null, n.channels)
    if (p.cutoffs) {
      if (n.lp && p.cutoffs.lowpassHz !== null) n.lp.frequency.setTargetAtTime(p.cutoffs.lowpassHz, now, smoothS)
      if (n.hp && p.cutoffs.highpassHz !== null) n.hp.frequency.setTargetAtTime(p.cutoffs.highpassHz, now, smoothS)
    }
    if (n.pan) n.pan.pan.setTargetAtTime(p.pan, now, smoothS)
    n.gain.gain.setTargetAtTime(p.gain, now, smoothS)
  }
}

/** How fast a layer follows its RTPC-driven level and rate, seconds (a de-zipper, not game data). */
const RTPC_GLIDE_S = 0.05

/** applyRtpcs sets each layer's level and playback rate from the RTPC values at this moment. */
function applyRtpcs(voice: EngineVoice, values: Readonly<Record<string, number>>, now: number): void {
  for (const l of voice.layers ?? []) {
    if (!l.rtpcs || l.rtpcs.length === 0) continue
    const m = layerModulation(l.rtpcs, values)
    l.level.gain.setTargetAtTime(l.base * m.gain, now, RTPC_GLIDE_S)
    l.src.playbackRate.setTargetAtTime(m.rate, now, RTPC_GLIDE_S)
  }
}

/** fadeParams -- the voice's fade gains: the dry one, and the reverb send's, which mirrors it. */
function fadeParams(voice: EngineVoice): AudioParam[] {
  return voice.wet ? [voice.gain.gain, voice.wet.gain] : [voice.gain.gain]
}

/** stopVoice stops a voice's source and every extra layer at `at`. */
function stopVoice(voice: EngineVoice, at: number): void {
  voice.src.stop(at)
  for (const s of voice.extra ?? []) s.stop(at)
}

/** The state of an episode in the process of sounding. */
interface EngineChain {
  phase: EnginePhase
  /** The HELD voice (the loop), `null` during a stop. The one-shots turn off by themselves. */
  held: EngineVoice | null
  /** Context time before which no loop swap is allowed (a fade in progress). */
  holdUntil: number
}

const CURVES = equalPowerCurves()

export class VehicleEnginePlayer {
  private port: EngineAudioPort
  private plans: EnginePlan[] = []
  /** key `plan:episode` -> chain in flight. */
  private chains = new Map<string, EngineChain>()
  /**
   * The ONE-SHOTS in flight (eng_start, eng_stop): they are not the held voice of anyone, but a
   * PAUSE must turn them off too — an engine that finishes its start while the playback is stopped
   * would be a sound without an image.
   */
  private tails = new Set<EngineVoice>()
  /** Last moment served, or `null` = the next `sync` is a silent reseeding. */
  private lastMs: number | null = null
  /** The followed player's xuid: the vehicle he drives plays its first-person event. */
  private followed: string | null = null
  /** The listener of the last sync (the 3D camera), null in the 2D view. */
  private listener: SoundListener | null = null
  /** The film time of the last sync, where a one-shot is placed. */
  private nowMs = 0

  constructor(port: EngineAudioPort) {
    this.port = port
  }

  /** setPlans replaces the plan (document change). Everything that sounds stops. */
  setPlans(plans: EnginePlan[]): void {
    this.stopAll()
    this.plans = plans
  }

  /** setFollowed names the followed player; the next `sync` switches the loops it concerns. */
  setFollowed(xuid: string | null): void {
    this.followed = xuid
  }

  /**
   * sync makes the state of the engines follow the moment `ms` of the replay. To call at each
   * audible beat; a jump (scrub, resume) is detected here and reconciled in silence.
   */
  sync(ms: number, listener: SoundListener | null = null): void {
    this.listener = listener
    this.nowMs = ms
    const continuous =
      this.lastMs !== null && ms >= this.lastMs && ms - this.lastMs <= ENGINE_RESYNC_JUMP_MS
    const last = this.lastMs
    this.lastMs = ms
    this.forEachEpisode((key, plan, ep, n) => {
      const chain = this.chains.get(key)
      const phase = enginePhaseAt(ep, ms)
      const own = this.isOwn(plan, ms)
      if (!continuous || last === null) {
        // A seek, a resume, a follow switch landing mid-ride: the loop in its state, never eng_start.
        this.reconcile(key, plan, chain, phase, own)
        return
      }
      // ENTRY: the playback CROSSES T0 (the seat gate's rising edge) — the only path that fires eng_start.
      if (!chain && last < ep.t0Ms && ms >= ep.t0Ms && phase !== null) {
        this.startEnter(key, plan, phase, n, own)
        return
      }
      // EXIT: the playback CROSSES T1 (the falling edge) — the loop stops and eng_stop fires.
      if (chain && last < ep.t1Ms && ms >= ep.t1Ms) {
        this.startExit(key, plan, chain, n, chain.held?.own ?? own)
        return
      }
      // RUNNING <-> STOP mid-episode, once a fade has settled.
      if (chain && phase !== null && chain.phase !== phase && this.port.ctx.currentTime >= chain.holdUntil) {
        this.swapHeld(plan, chain, phase, own)
        return
      }
      // The driver became (or stopped being) the followed player: switch the loop's event.
      if (chain?.held && !!chain.held.own !== own && this.port.ctx.currentTime >= chain.holdUntil) {
        this.switchOwn(plan, chain, own)
        return
      }
      // Episode entered by a non-continuous path covered above? Reconciliation by default.
      if (!chain && phase !== null) this.startHeld(key, plan, phase, own)
    })
    this.driveRtpcs(ms)
    this.placeVoices(ms)
  }

  /** placeVoices -- every held third-person voice follows its vehicle's position and the listener. */
  private placeVoices(ms: number): void {
    const now = this.port.ctx.currentTime
    this.forEachEpisode((key, plan) => {
      const held = this.chains.get(key)?.held
      if (held?.placed && !held.own) placeNodes(held.placed, plan.at?.(ms) ?? null, this.listener, now, EMITTER_SMOOTH_S)
    })
  }

  /** isOwn -- the plan's vehicle is driven by the followed player at `ms` and has a first-person event. */
  private isOwn(plan: EnginePlan, ms: number): boolean {
    return this.followed !== null && !!plan.stems.own && driverAt(plan, ms) === this.followed
  }

  /** driveRtpcs -- every held voice of a plan with film-driven RTPCs follows them at `ms`. */
  private driveRtpcs(ms: number): void {
    const now = this.port.ctx.currentTime
    this.forEachEpisode((key, plan) => {
      if (!plan.rtpcs) return
      const held = this.chains.get(key)?.held
      if (held?.layers) applyRtpcs(held, rtpcAt(plan.rtpcs, ms), now)
    })
  }

  /** stopAll turns everything off by the short ramp. The next `sync` will be a reseeding. */
  stopAll(): void {
    for (const chain of this.chains.values()) this.release(chain)
    this.chains.clear()
    const t0 = this.port.ctx.currentTime
    for (const tail of this.tails) this.fadeOutVoice(tail, t0, ENGINE_STOP_RAMP_S)
    this.tails.clear()
    this.lastMs = null
  }

  dispose(): void {
    this.stopAll()
  }

  private forEachEpisode(fn: (key: string, plan: EnginePlan, ep: EngineEpisode, n: number) => void): void {
    for (let p = 0; p < this.plans.length; p++) {
      const plan = this.plans[p]
      for (let e = 0; e < plan.episodes.length; e++) fn(`${p}:${e}`, plan, plan.episodes[e], e)
    }
  }

  /** reconcile — the wanted state WITHOUT history: direct loop in, silence out. */
  private reconcile(
    key: string,
    plan: EnginePlan,
    chain: EngineChain | undefined,
    phase: EnginePhase,
    own: boolean,
  ): void {
    if (chain && (phase === null || chain.phase !== phase || (chain.held && !!chain.held.own !== own))) {
      this.release(chain)
      this.chains.delete(key)
      chain = undefined
    }
    if (phase !== null && !chain) this.startHeld(key, plan, phase, own)
  }

  /**
   * startHeld opens the chain WITHOUT eng_start (the seek path): the direct loop in running,
   * no voice during a stop.
   */
  private startHeld(key: string, plan: EnginePlan, phase: Exclude<EnginePhase, null>, own: boolean): void {
    if (phase === 'arret') {
      this.chains.set(key, { phase, held: null, holdUntil: 0 })
      return
    }
    const held = this.spawnLoop(plan, this.port.ctx.currentTime, 0, own)
    if (!held) return
    this.chains.set(key, { phase, held, holdUntil: 0 })
  }

  /**
   * startEnter -- the seat gate's rising edge: eng_start fires and the loop starts at once, as the
   * game's graph does (both on the gate's RisingOut). WRAITH and BANSHEE: the game fires their
   * eng_start on the hatch / canopy (`wraith_driver_closing`, `banshee_open_close`), which the film
   * does not carry; here it fires on the seat edge like the others (INFERRED stand-in for that
   * timing, the sound is the vehicle's own).
   */
  private startEnter(key: string, plan: EnginePlan, phase: Exclude<EnginePhase, null>, n: number, own: boolean): void {
    this.fireShot((own ? plan.stems.own : plan.stems)?.start, n, own, plan)
    this.startHeld(key, plan, phase, own)
  }

  /** startExit -- the falling edge: the loop fades out and eng_stop fires (same Wraith / Banshee note). */
  private startExit(key: string, plan: EnginePlan, chain: EngineChain, n: number, own: boolean): void {
    this.fadeOutHeld(chain, this.port.ctx.currentTime, ENGINE_CROSSFADE_S)
    this.chains.delete(key)
    this.fireShot((own ? plan.stems.own : plan.stems)?.stop, n, own, plan)
  }

  /** fireShot plays a one-shot's layers once, each one take (`shotTakes`), at its authored level. */
  private fireShot(shot: EngineShot | undefined, n: number, own: boolean, plan: EnginePlan): void {
    const t0 = this.port.ctx.currentTime
    for (const take of shotTakes(shot, n)) {
      const buf = this.port.bufferOf(take.stem)
      if (!buf) continue
      const v = this.spawnVoice(buf, false, t0, take.gain, this.outOf(own), take.reverbDb, own ? undefined : take.falloff)
      if (v.placed) placeNodes(v.placed, plan.at?.(this.nowMs) ?? null, this.listener, t0, 0.001)
      this.trackTail(v)
    }
  }

  /**
   * switchOwn -- the loop changes event (the followed player took or left the wheel, or the follow
   * switched): the other event's layers start at the SAME loop phase and the two cross over the
   * engine's own 150 ms equal-power junction (`ENGINE_CROSSFADE_S`, the crossfade this module
   * already uses between engine clips).
   */
  private switchOwn(plan: EnginePlan, chain: EngineChain, own: boolean): void {
    const old = chain.held
    if (!old) return
    const t0 = this.port.ctx.currentTime
    const next = this.spawnLoop(plan, t0, ENGINE_CROSSFADE_S, own, old.phase0 ?? t0)
    if (!next) return
    this.fadeOutVoice(old, t0, ENGINE_CROSSFADE_S)
    chain.held = next
    chain.holdUntil = t0 + ENGINE_CROSSFADE_S
  }

  /** trackTail follows a one-shot in flight so that `stopAll` can turn it off too. */
  private trackTail(voice: EngineVoice): void {
    this.tails.add(voice)
    const inner = voice.src.onended
    voice.src.onended = (ev) => {
      this.tails.delete(voice)
      if (inner) (inner as (this: AudioScheduledSourceNode, ev: Event) => void).call(voice.src, ev)
    }
  }

  /** fadeOutVoice — short ramp then stop of any voice. */
  private fadeOutVoice(voice: EngineVoice, at: number, fadeS: number): void {
    try {
      for (const g of fadeParams(voice)) {
        g.cancelScheduledValues(at)
        g.setValueCurveAtTime(scaledFadeOut(g.value), at, fadeS)
      }
    } catch (err) {
      // A fade ALREADY IN PROGRESS overlaps the stop curve: the browser refuses the programming. A
      // pause that throws an exception would leave the engine running; we therefore cut outright
      // (a click is better than an engine idling on a stopped frame), and the cause is said.
      console.warn("[replay-audio] stop fade refused, hard cut:", err)
      stopVoice(voice, at)
      return
    }
    stopVoice(voice, at + fadeS)
  }

  /** swapHeld — running -> stop: the loop fades out; stop -> running: it rises. */
  private swapHeld(plan: EnginePlan, chain: EngineChain, phase: Exclude<EnginePhase, null>, own: boolean): void {
    const t0 = this.port.ctx.currentTime
    if (phase === 'arret') {
      this.fadeOutHeld(chain, t0, ENGINE_STOP_FADE_S)
    } else {
      const next = this.spawnLoop(plan, t0, ENGINE_RESTART_FADE_S, own)
      if (!next) return
      chain.held = next
    }
    chain.phase = phase
  }

  /**
   * spawnLoop creates the HELD voice: the loop of the event (`own`: first person), optional input
   * fade; `phase0` places the loop's phase (a switch of event), else it starts at its head.
   */
  private spawnLoop(plan: EnginePlan, at: number, fadeS: number, own: boolean, phase0?: number): EngineVoice | null {
    const layers = own ? plan.stems.own?.layers : plan.stems.layers
    const out = this.outOf(own)
    const offset = phase0 === undefined ? 0 : Math.max(at - phase0, 0)
    const voice = layers ? this.spawnLayers(layers, at, fadeS > 0 ? 0 : 1, out, offset, !own) : null
    if (layers && !voice) return null
    const buf = voice ? null : this.port.bufferOf(plan.stems.loop)
    if (!voice && !buf) return null
    const v = voice ?? this.spawnVoice(buf as AudioBuffer, true, at, fadeS > 0 ? 0 : 1, out)
    if (fadeS > 0) for (const g of fadeParams(v)) g.setValueCurveAtTime(CURVES.fadeIn, at, fadeS)
    v.own = own
    if (v.placed) placeNodes(v.placed, plan.at?.(this.nowMs) ?? null, this.listener, at, 0.001)
    v.phase0 = phase0 ?? Math.max(at, this.port.ctx.currentTime)
    return v
  }

  /** outOf -- the bus a voice plays on: the own master's engine bus for the first-person event. */
  private outOf(own: boolean): AudioNode {
    return own ? (this.port.ownOut ?? this.port.out) : this.port.out
  }

  /**
   * spawnLayers -- a vehicle's own engine (manifest version 7): every layer loops together, each
   * through its own gain at its authored level, into ONE voice gain the fades act on. The voice's
   * `src` is the first layer; the others are `extra`, stopped with it. Layers not yet decoded are
   * left out; no layer decoded is `null` (silence, as a late buffer). `offset` (seconds into the
   * loop) starts each layer at that phase of its own buffer.
   */
  private spawnLayers(layers: readonly EngineLayerStem[], at: number, gain0: number, out: AudioNode, offset = 0, place = false): EngineVoice | null {
    const ctx = this.port.ctx
    const srcs: { src: AudioBufferSourceNode; offset: number }[] = []
    const nodes: NonNullable<EngineVoice['layers']> = []
    const placed: PlacedNodes[] = []
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(gain0, at)
    // The reverb send, post-fade: made only when a layer sends (its gain mirrors `gain`'s fades).
    let wet: GainNode | undefined
    for (const l of layers) {
      const buf = this.port.bufferOf(l.stem)
      if (!buf) continue
      const lg = ctx.createGain()
      lg.gain.value = l.gain
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.loop = true
      src.connect(lg)
      // A third-person layer with a falloff goes through its distance nodes (filters, fold, gain).
      const pn = place && l.falloff ? this.placedChain(lg, l.falloff, channelsOf(buf), at) : null
      if (pn) placed.push(pn)
      const post: AudioNode = pn ? pn.gain : lg
      post.connect(gain)
      const ls = this.layerSend(post, l.reverbDb, () => {
        if (!wet) {
          wet = ctx.createGain()
          wet.gain.setValueAtTime(gain0, at)
        }
        return wet
      })
      src.onended = () => {
        src.disconnect()
        lg.disconnect()
        pn?.gain.disconnect()
        ls?.disconnect()
      }
      srcs.push({ src, offset: buf.duration > 0 ? offset % buf.duration : 0 })
      nodes.push({ src, level: lg, base: l.gain, rtpcs: l.rtpcs })
    }
    if (srcs.length === 0) {
      wet?.disconnect()
      return null
    }
    gain.connect(out)
    if (wet && this.port.send) wet.connect(this.port.send)
    const t = Math.max(at, ctx.currentTime)
    for (const s of srcs) s.src.start(t, s.offset)
    const first = srcs[0].src
    const inner = first.onended
    first.onended = (ev) => {
      if (inner) (inner as (this: AudioScheduledSourceNode, ev: Event) => void).call(first, ev)
      gain.disconnect()
      wet?.disconnect()
    }
    return { src: first, gain, wet, extra: srcs.slice(1).map((s) => s.src), layers: nodes, ...(placed.length > 0 ? { placed } : {}) }
  }

  /**
   * layerSend -- feeds `from` into the reverb send (`wetOf()`: a looping voice's post-fade send,
   * made on first use, or the port's send) at the layer's own exported send (`reverbSendOf`);
   * nothing at all when it is dry or there is no send.
   */
  private layerSend(from: AudioNode, reverbDb: number | undefined, wetOf: () => AudioNode): GainNode | null {
    const level = reverbSendOf(reverbDb)
    if (level <= 0 || !this.port.send) return null
    const ls = this.port.ctx.createGain()
    ls.gain.value = level
    from.connect(ls)
    ls.connect(wetOf())
    return ls
  }

  /** spawnVoice — source + gain plugged on a bus (and the reverb send at `reverbDb`), cleaned at the end of the source. */
  private spawnVoice(buf: AudioBuffer, loop: boolean, at: number, gain0: number, out: AudioNode = this.port.out, reverbDb?: number, falloff?: AmbienceFalloff): EngineVoice {
    const ctx = this.port.ctx
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(gain0, at)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = loop
    const pn = falloff ? this.placedChain(gain, falloff, channelsOf(buf), at) : null
    src.connect(gain)
    const post: AudioNode = pn ? pn.gain : gain
    post.connect(out)
    // A one-shot's send taps its own gain node, so it already follows the voice's level and fades.
    const ls = this.layerSend(post, reverbDb, () => this.port.send as AudioNode)
    src.onended = () => {
      src.disconnect()
      gain.disconnect()
      pn?.gain.disconnect()
      ls?.disconnect()
    }
    src.start(Math.max(at, ctx.currentTime))
    return pn ? { src, gain, placed: [pn] } : { src, gain }
  }

  /** placedChain -- a layer's distance nodes after from (ambienceBed.wireEmitterChain), silent until placed. */
  private placedChain(from: AudioNode, f: AmbienceFalloff, channels: number, at: number): PlacedNodes {
    const c = wireEmitterChain(this.port.ctx, from, f, channels, at)
    return { f, channels, gain: c.gain, pan: c.pan, lp: c.lp, hp: c.hp }
  }

  /** fadeOutHeld turns off the held voice by a fade, then stops it. */
  private fadeOutHeld(chain: EngineChain, at: number, fadeS: number): void {
    if (!chain.held) return
    this.fadeOutVoice(chain.held, at, fadeS)
    chain.held = null
  }

  /** release — the emergency stop (pause, cut): 20 ms ramp, never a click. */
  private release(chain: EngineChain): void {
    const t0 = this.port.ctx.currentTime
    this.fadeOutHeld(chain, t0, ENGINE_STOP_RAMP_S)
  }
}

/** The output curve, rescaled to the current gain (a fade that starts from where we are). */
function scaledFadeOut(from: number): Float32Array {
  const base = CURVES.fadeOut
  const out = new Float32Array(base.length)
  for (let i = 0; i < base.length; i++) out[i] = base[i] * from
  return out
}
