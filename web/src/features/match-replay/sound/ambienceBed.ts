// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ambienceBed.ts — THE MAP'S AMBIENT BEDS ("room tone"): one long loop per acoustic zone, played
 * quietly under the replay so the scene never goes dead silent.
 *
 * WHAT IT IS. The server (`internal/ambience`) extracts, per map, the background sound of each
 * acoustic zone: quad Wwise Vorbis loops of 16 to 78 s, written to repeat end to end, served for
 * a match as a layout (`/api/matches/<id>/ambience.json`) and one file per loop. The game plays
 * the bed of the zone the listener stands in; this player follows that rule (`ambienceZones.ts`):
 * the containing zone with the smallest volume (area x height) wins, the `fallback` loop when no
 * zone contains the listener or there is none (2D view). Web Audio downmixes the quad to stereo.
 *
 * WHY IT IS LAZY. A decoded 78 s stereo loop is ~30 MB, and a map can carry many zones: a loop's
 * file is fetched and decoded only when it becomes the target, at most `AMBIENCE_MAX_DECODED`
 * decoded buffers are kept, and the least recently used one that is not sounding is evicted.
 *
 * WHY THE SWITCH IS HELD. The camera crosses a doorway in a frame or two; switching beds on every
 * crossing would flap. A new target must hold for `AMBIENCE_SWITCH_HOLD_S` of audio clock before
 * it takes effect; the old voice then crossfades out over `AMBIENCE_CROSSFADE_S` while the new
 * one ramps in. Each loop remembers its own offset (`bedOffsetS`), so coming back to a zone
 * resumes that loop where it left off. While the new target is still loading, the current loop
 * keeps playing; when it lands, it crossfades in only if it is still the target.
 *
 * WHEN IT SOUNDS (`ambienceAudible`): while the replay PLAYS, with sound on, at a speed that keeps
 * sound. The pause fades it out like every other sound of the viewer (`stopAll`), and the resume
 * picks it up where it stopped, so a pause does not restart the loop from its head.
 *
 * WHERE IT GOES: a bus of its own on the player's master (`engineBus`), so the volume setting,
 * the mute, the distance chain and the recording faucet all apply without this file knowing them.
 * The film export plays the same beds, sweetener and emitters (`ambienceMix.ts`) through the pure
 * parts below: the loop level, the zone switch hold, the emitter budget, placement and chain.
 *
 * THE SWEETENER. A Forge variant can layer a Base Air Sweetener over its bed (the layout's
 * sweetener, ambience manifest 8, internal/ambience/forge.go): one more loop, fetched and
 * decoded when the layout lands (never at first play), kept out of the beds' eviction, played
 * everywhere at its own bank chain level into its own output bus (the bed's when it names none),
 * and started, paused and stopped with the bed.
 *
 * THE PLACED EMITTERS. A Forge variant's placed objects whose effect starts a looping sound
 * (the layout's emitters, ambience manifest 10, internal/ambience/forge_fx.go) each play that loop
 * at their position: decoded when the layout lands, at the loop's bank chain level into its own
 * output bus, through the loop's own Wwise attenuation (volume, LPF and HPF over distance, the
 * event sounds' curves), panned by bearing, and started, paused and stopped with the bed. Without a
 * listener (2D view) they are silent, like every positional cue. A map's scenario point emitters
 * (manifest 14, internal/ambience/level.go pointEmitters; Live Fire places 448 on 79 loops) are the
 * same emitters on the same path. Every distinct loop is decoded once at load; a voice sounds only
 * while its emitter is inside its falloff, loudest first, at most AMBIENCE_EMITTER_CAP at once
 * (`startEmitters`), started and faded out as the listener moves.
 */
import { prepareAmbienceZones, ambienceLoopAt, type AmbienceEmitter, type AmbienceFalloff, type AmbienceLayout, type PreparedAmbience } from './ambienceZones'
import { busPathDb } from './masterBus'
import { listenerDistance, voiceCutoffsAt } from './layerFilters'
import { falloffFrom, falloffGain, gameAuxGain, spatialOf, type SoundFalloff, type SoundListener } from './soundSpatial'
import { reverbSendOf, type ZoneReverbPlayer } from './zoneReverb'
import { azimuthOf, channelsOf, direct2dMatrix, foldRoute, positioned3dMatrix, wireVoiceFold, type FoldContext, type WiredFold } from './panLaw'

/**
 * Unity: each loop's level is the game's own, the summed Wwise volume of its sound and every
 * container above it (the layout's `gains`, in dB; Streets' main bed -17 dB, Live Fire's -29 dB),
 * plus its own path to the master bus (`buses`, `masterBus.busPathDb`; -5 dB on the zone loop
 * checked, the chain the master threshold already assumes). Each counts once, here.
 */
export const AMBIENCE_BUS_GAIN = 1
/** Fades, in seconds: in slow enough to be felt as a room settling, out as short as a pause. */
export const AMBIENCE_FADE_IN_S = 0.8
export const AMBIENCE_FADE_OUT_S = 0.25
/** How long a new zone must hold the listener before the bed switches to it (doorway flapping). */
export const AMBIENCE_SWITCH_HOLD_S = 0.3
/** The zone switch: old voice down and new one up over this many seconds, overlapping. */
export const AMBIENCE_CROSSFADE_S = 1.5
/** Decoded loops kept in memory at once (a 78 s stereo loop decoded is ~30 MB). */
export const AMBIENCE_MAX_DECODED = 3

/** ambienceAudible says whether the bed sounds: playing, sound on, a speed that keeps sound. */
export function ambienceAudible(state: { on: boolean; playing: boolean; speedKeepsSound: boolean }): boolean {
  return state.on && state.playing && state.speedKeepsSound
}

/** bedOffsetS is where a loop of `durationS` stands after playing `playedS` from `fromS`. */
export function bedOffsetS(fromS: number, playedS: number, durationS: number): number {
  if (!(durationS > 0)) return 0
  const at = (fromS + Math.max(0, playedS)) % durationS
  return at < 0 ? 0 : at
}

/** What the beds need of the audio player: a context and the bus they play into. */
export interface AmbienceBus {
  ctx: Pick<BaseAudioContext, 'currentTime' | 'createGain' | 'createBufferSource' | 'createBuffer' | 'decodeAudioData'> &
    Partial<Pick<BaseAudioContext, 'createBiquadFilter' | 'createStereoPanner' | 'createChannelSplitter' | 'createChannelMerger'>>
  out: AudioNode
  /** The node of a loop's own output bus (the game's Audio settings: Ambience and Sound effects
   * sliders, `ReplayAudioPlayer.engineBus`); absent, every loop plays into `out`. */
  busOut?: (bus: string | undefined) => AudioNode
  /** The zone reverb send (`ReplayAudioPlayer.engineBus`): a loop whose chain uses the game aux sends
   * (`AmbienceLayout.sends`) feeds it; absent, every loop is dry. */
  send?: AudioNode
}

/**
 * downmixToStereo — a quad Vorbis buffer (channel order FL, FR, RL, RR) into a new 2-channel
 * buffer by the game's own 4.0-to-stereo matrix for a non-positioned voice: L = FL + 0.7071 RL,
 * R = FR + 0.7071 RR, amplitude, no normalization (exe table 0x1439d7b20, routine 0x1419b4760,
 * read by the Library 2026-12-07). The old (FL + RL) / 2 played every quad bed about 6 dB low;
 * Jordan's Origin recording at Ambience 10 agrees with the matrix to within about 1 dB.
 * The caller drops the 4-channel buffer. In slices
 * of DOWNMIX_SLICE samples with a yield to the event loop between them: a whole loop at once was
 * a 25-28 ms block on the main thread during playback (Streets, 2026-11-29).
 */
export async function downmixToStereo(ctx: AmbienceBus['ctx'], quad: AudioBuffer): Promise<AudioBuffer> {
  const out = ctx.createBuffer(2, quad.length, quad.sampleRate)
  const left = out.getChannelData(0)
  const right = out.getChannelData(1)
  const c0 = quad.getChannelData(0)
  const c1 = quad.getChannelData(1)
  const c2 = quad.getChannelData(2)
  const c3 = quad.getChannelData(3)
  // The game's 2D table (`panLaw.direct2dMatrix`): fronts straight, rears 0.7071 to their side.
  const [[l0], [, r1], [l2], [, r3]] = direct2dMatrix(4)
  for (let start = 0; start < left.length; start += DOWNMIX_SLICE) {
    if (start > 0) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const end = Math.min(left.length, start + DOWNMIX_SLICE)
    for (let i = start; i < end; i++) {
      left[i] = l0 * c0[i] + l2 * c2[i]
      right[i] = r1 * c1[i] + r3 * c3[i]
    }
  }
  return out
}

/**
 * bedFold — a bed or sweetener loop's own fold after its source: non-positioned (2D), so a mono
 * loop gets 0.7071 per side (`panLaw.ts`); a stereo (or already folded quad) loop needs no node. A
 * context without a stereo panner (a test double) keeps the source as is.
 */
export function bedFold(ctx: AmbienceBus['ctx'], src: AudioNode, buf: AudioBuffer): WiredFold {
  if (!ctx.createStereoPanner) return { out: src, panner: null, nodes: [] }
  const nCh = channelsOf(buf)
  return wireVoiceFold(ctx as FoldContext, src, nCh, foldRoute(direct2dMatrix(nCh)))
}

/** Samples per downmix slice (about 3 ms of work each). */
const DOWNMIX_SLICE = 1 << 17

/** Time constant (s) of an emitter's level, pan and filter moves as the listener moves. */
export const EMITTER_SMOOTH_S = 0.05

/**
 * ambienceLoopLevel — a loop's linear level: its summed bank chain volume (`gains`) plus its path
 * to the master bus (`buses`, `masterBus.busPathDb`). Shared by the live beds and the film export.
 */
export function ambienceLoopLevel(layout: Pick<AmbienceLayout, 'gains' | 'buses'>, loop: string): number {
  return 10 ** (((layout.gains?.[loop] ?? 0) + busPathDb(layout.buses?.[loop])) / 20)
}

/** The source position of a placed emitter. */
function emitterAt(e: AmbienceEmitter): { x: number; y: number; z: number } {
  return { x: e.position[0], y: e.position[1], z: e.position[2] }
}

/**
 * emitterLevelAt — an emitter's linear level at the listener: its loop's level times its falloff
 * over the 3D distance (`falloffGain`, 0 under the voice threshold; the level itself when the loop
 * names no attenuation). The budget ranks by it (`pickEmitterVoices`).
 */
export function emitterLevelAt(e: AmbienceEmitter, level: number, curve: SoundFalloff | null, listener: SoundListener): number {
  if (!curve) return level
  return level * falloffGain(curve, listenerDistance(listener, emitterAt(e)))
}

/** Where a sounding emitter stands for the listener: its falloff gain, game aux gain, pan and cutoffs. */
export interface EmitterPlacement {
  /** The dry falloff gain (1 without an attenuation); 0 without a listener. */
  gain: number
  /** The game aux curve's gain at the same distance (the zone reverb send), 1 without a curve. */
  aux: number
  /** The 3D fold's pan (`panLaw.ts`) at the emitter's bearing. */
  pan: number
  /** The attenuation's LPF/HPF cutoffs at the distance; null without a falloff or a listener. */
  cutoffs: { lowpassHz: number | null; highpassHz: number | null } | null
}

/**
 * emitterPlacementAt — an emitter's placement for a listener: its loop's own falloff over the 3D
 * distance, its game aux curve at that distance, its pan by bearing through the game's 3D fold, and
 * its attenuation's filter cutoffs. Silent without a listener (2D view), like every positional cue.
 */
export function emitterPlacementAt(e: AmbienceEmitter, f: AmbienceFalloff | undefined, listener: SoundListener | null, channels: number): EmitterPlacement {
  if (!listener) return { gain: 0, aux: 0, pan: 0, cutoffs: null }
  const at = emitterAt(e)
  const curve = falloffFrom(f)
  const place = spatialOf(listener, at, false, curve)
  const route = foldRoute(positioned3dMatrix(channels, azimuthOf(place)))
  return {
    gain: curve ? place.gain : 1,
    aux: curve ? gameAuxGain(curve, listenerDistance(listener, at)) : 1,
    pan: route.kind === 'pan' ? route.pan : 0,
    cutoffs: f ? voiceCutoffsAt({ lowPass: f.lowPass, highPass: f.highPass }, listenerDistance(listener, at)) : null,
  }
}

/** An emitter voice's nodes, as `wireEmitterChain` makes them. */
export interface EmitterNodes {
  gain: GainNode
  pan: StereoPannerNode | null
  lp: BiquadFilterNode | null
  hp: BiquadFilterNode | null
  send: GainNode | null
}

/**
 * wireEmitterChain — an emitter's own nodes after its source: its attenuation's low-pass then
 * high-pass (when the falloff carries those curves), its 3D fold dead ahead (`panLaw.ts`), and its
 * gain, silent until placed. Returns the fold's nodes too, and the node the gain follows (where a
 * send is fed: its level is its own, not the dry falloff's).
 */
export function wireEmitterChain(
  ctx: AmbienceBus['ctx'],
  src: AudioNode,
  f: AmbienceFalloff | undefined,
  channels: number,
  t0: number,
): { lp: BiquadFilterNode | null; hp: BiquadFilterNode | null; pan: StereoPannerNode | null; fold: AudioNode[]; preGain: AudioNode; gain: GainNode } {
  let node: AudioNode = src
  const lp = f?.lowPass?.length && ctx.createBiquadFilter ? ctx.createBiquadFilter() : null
  if (lp) {
    lp.type = 'lowpass'
    node.connect(lp)
    node = lp
  }
  const hp = f?.highPass?.length && ctx.createBiquadFilter ? ctx.createBiquadFilter() : null
  if (hp) {
    hp.type = 'highpass'
    node.connect(hp)
    node = hp
  }
  const fold = ctx.createStereoPanner
    ? wireVoiceFold(ctx as FoldContext, node, channels, foldRoute(positioned3dMatrix(channels, 0)))
    : null
  if (fold) node = fold.out
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0, t0)
  node.connect(gain)
  return { lp, hp, pan: fold?.panner ?? null, fold: fold?.nodes ?? [], preGain: node, gain }
}

/**
 * applyEmitterPlacement — sets a sounding emitter's level, side and filters at `t0` from its
 * placement: a voice just started (`fadeIn`) ramps from silence over the bed's fade; later moves
 * follow at `EMITTER_SMOOTH_S` once the fade-in is over. The send (when it has one) is the loop's
 * level x `reverbSendOf(sendDb)` x the game aux curve, independent of the dry falloff.
 */
export function applyEmitterPlacement(v: EmitterNodes, p: EmitterPlacement, level: number, sendDb: number | undefined, t0: number, fadeIn: boolean, startedAt: number): void {
  if (p.cutoffs) {
    if (v.lp && p.cutoffs.lowpassHz !== null) v.lp.frequency.setTargetAtTime(p.cutoffs.lowpassHz, t0, EMITTER_SMOOTH_S)
    if (v.hp && p.cutoffs.highpassHz !== null) v.hp.frequency.setTargetAtTime(p.cutoffs.highpassHz, t0, EMITTER_SMOOTH_S)
  }
  if (v.pan) v.pan.pan.setTargetAtTime(p.pan, t0, EMITTER_SMOOTH_S)
  if (fadeIn) v.gain.gain.linearRampToValueAtTime(level * p.gain, t0 + AMBIENCE_FADE_IN_S)
  else if (t0 >= startedAt + AMBIENCE_FADE_IN_S) v.gain.gain.setTargetAtTime(level * p.gain, t0, EMITTER_SMOOTH_S)
  const s = v.send ? level * reverbSendOf(sendDb) * p.aux : 0
  if (v.send && fadeIn) {
    v.send.gain.setValueAtTime(0, t0)
    v.send.gain.linearRampToValueAtTime(s, t0 + AMBIENCE_FADE_IN_S)
  } else if (v.send && t0 >= startedAt + AMBIENCE_FADE_IN_S) v.send.gain.setTargetAtTime(s, t0, EMITTER_SMOOTH_S)
}

/** The bed's zone switch state: the loop playing, and a new target waiting out its hold. */
export interface BedSwitch {
  target: string | null
  candidate: string | null
  candidateSince: number
}

/**
 * stepBedSwitch — the bed's zone switch at `nowS` with the listener's zone loop `want`: a new zone
 * must hold for `AMBIENCE_SWITCH_HOLD_S` before it becomes the target (doorway flapping). Mutates
 * `s`; true when the target just changed.
 */
export function stepBedSwitch(s: BedSwitch, want: string, nowS: number): boolean {
  if (want === s.target) {
    s.candidate = null
    return false
  }
  if (want !== s.candidate) {
    s.candidate = want
    s.candidateSince = nowS
  }
  if (nowS - s.candidateSince < AMBIENCE_SWITCH_HOLD_S) return false
  s.target = want
  s.candidate = null
  return true
}

/**
 * The most emitter voices (scenario point emitters and placed Forge FX loops together) sounding at
 * once. The game's own voice limit is not read (INFERRED engineering budget): the game culls by
 * each sound's attenuation range, which `pickEmitterVoices` does first; this cap only bounds the
 * worst spot (Live Fire places 448 point emitters).
 */
export const AMBIENCE_EMITTER_CAP = 32

/**
 * pickEmitterVoices — the emitters that sound, by index: those with a level above 0 (not silent at
 * the listener), loudest first, at most `cap`.
 */
export function pickEmitterVoices(levels: readonly number[], cap: number): number[] {
  const live: number[] = []
  for (let i = 0; i < levels.length; i++) if (levels[i] > 0) live.push(i)
  if (live.length <= cap) return live
  live.sort((a, b) => levels[b] - levels[a])
  return live.slice(0, cap)
}

/** A sounding placed emitter: its loop through its distance filters, pan and level. */
interface EmitterVoice {
  emitter: AmbienceEmitter
  src: AudioBufferSourceNode
  gain: GainNode
  pan: StereoPannerNode | null
  /** Its fold's nodes (`panLaw.ts`, 3D), released with it; `pan` is the fold's panner. */
  fold: AudioNode[]
  /** Its loop's channel count. */
  channels: number
  lp: BiquadFilterNode | null
  hp: BiquadFilterNode | null
  /** Its zone reverb send (null when dry), set with its level in `placeEmitter`. */
  send: GainNode | null
  startedAt: number
}

/** A sounding voice of one loop. */
interface Voice {
  src: AudioBufferSourceNode
  gain: GainNode
  /** Its 2D fold's nodes (`bedFold`), released with it. */
  fold: AudioNode[]
  /** Its zone reverb send, after its gain (null when dry). */
  send: GainNode | null
  startedAt: number
}

/**
 * AmbienceZonesPlayer — plays the bed of the zone the listener stands in. A layout that does not
 * exist (404: library not built yet, or a map the game gives none) is a clean silence; so is a
 * loop whose file 404s. Nothing starts after `dispose`, a decode landing later included.
 */
export class AmbienceZonesPlayer {
  private readonly bus: AmbienceBus
  private readonly layoutUrl: string
  private readonly fileUrl: (file: string) => string
  private readonly fetcher: (url: string) => Promise<Response>
  private prepared: PreparedAmbience | null = null
  private files: Record<string, string> | null = null
  private gains: Record<string, number> = {}
  private buses: Record<string, number> = {}
  /** Each loop's output bus id (the layout's `busIds`). */
  private busIds: Record<string, string> = {}
  /** Each loop's zone reverb send, dB (the layout's `sends`); a loop absent here is dry. */
  private sends: Record<string, number> = {}
  private target: string | null = null

  /**
   * sendOf — a loop's zone reverb send fed from `from`, at `scale` x `reverbSendOf` of its summed
   * game aux send volume (the game sends at control value 1.0 into the zone bus; Library
   * wwise-engine-calls.md "Aux sends", CONFIRMED). A bed or the sweetener is not positioned: its
   * send rides its gain node at scale 1 (no attenuation, curve value 1.0) into the listener's zone
   * reverb (`ZoneReverbPlayer`). An emitter's starts at 0 and `placeEmitter` sets it. null when
   * the loop is dry or the bus has no send.
   */
  private sendOf(loop: string, from: AudioNode, scale: number): GainNode | null {
    const db = this.sends[loop]
    const to = this.bus.send
    if (db === undefined || !to) return null
    const g = this.bus.ctx.createGain()
    g.gain.value = scale * reverbSendOf(db)
    from.connect(g)
    g.connect(to)
    return g
  }
  private candidate: string | null = null
  private candidateSince = 0
  private readonly buffers = new Map<string, AudioBuffer>()
  private readonly lastUsed = new Map<string, number>()
  private readonly offsets = new Map<string, number>()
  private readonly voices = new Map<string, Voice>()
  private readonly fading = new Set<string>()
  private readonly loading = new Set<string>()
  private audible = false
  private disposed = false
  /** The Forge variant's sweetener loop (the layout's sweetener), its decoded buffer and voice. */
  private sweetener: string | null = null
  private sweetenerBuf: AudioBuffer | null = null
  private sweetenerVoice: Voice | null = null
  private sweetenerOffset = 0
  /** The variant's placed looping-sound objects, their decoded loops, falloffs and voices. */
  private emitters: AmbienceEmitter[] = []
  private falloffs: Record<string, AmbienceFalloff> = {}
  private readonly emitterBufs = new Map<string, AudioBuffer>()
  private readonly emitterVoices = new Map<number, EmitterVoice>()
  private readonly emitterOffsets = new Map<number, number>()
  /** Each emitter loop's dry falloff curve (`falloffFrom`), null when it names none; made once. */
  private readonly curves = new Map<string, SoundFalloff | null>()
  private listener: SoundListener | null = null
  /** The zone reverb rides on the beds' layout and listener (`zoneReverb.ts`); optional. */
  private readonly reverb: ZoneReverbPlayer | null
  private readonly onLayout: ((layout: AmbienceLayout) => void) | undefined

  constructor(
    bus: AmbienceBus,
    layoutUrl: string,
    fileUrl: (file: string) => string,
    fetcher: (url: string) => Promise<Response> = (u) => fetch(u),
    reverb: ZoneReverbPlayer | null = null,
    /** Told the layout once it loads (the acoustic space lookup reads the same zones, `acousticSpace.ts`). */
    onLayout?: (layout: AmbienceLayout) => void,
  ) {
    this.onLayout = onLayout
    this.bus = bus
    this.reverb = reverb
    this.layoutUrl = layoutUrl
    this.fileUrl = fileUrl
    this.fetcher = fetcher
    void this.loadLayout()
  }

  /** setListener tells where the listener stands (or that there is none, 2D view); cheap to call
   * every frame. A new zone must hold for `AMBIENCE_SWITCH_HOLD_S` before the bed switches. */
  setListener(pos: SoundListener | null): void {
    this.reverb?.setListener(pos)
    this.listener = pos
    this.startEmitters()
    for (const [, v] of this.emitterVoices) this.placeEmitter(v, false)
    if (this.disposed || !this.prepared) return
    const want = ambienceLoopAt(this.prepared, pos)
    // The hold rule (`stepBedSwitch`), shared with the film export (`ambienceMix.ts`).
    const sw: BedSwitch = { target: this.target, candidate: this.candidate, candidateSince: this.candidateSince }
    const switched = stepBedSwitch(sw, want, this.bus.ctx.currentTime)
    this.target = sw.target
    this.candidate = sw.candidate
    this.candidateSince = sw.candidateSince
    if (!switched) return
    this.ensureLoaded(want)
    if (this.audible && this.buffers.has(want)) this.crossfadeTo(want)
  }

  /** setAudible starts the bed (fade in) or stops it (fade out); cheap to call every frame. */
  setAudible(audible: boolean): void {
    this.audible = audible
    if (this.disposed) return
    if (audible) {
      const t = this.target
      if (t && this.buffers.has(t) && !this.voices.has(t)) this.startVoice(t, AMBIENCE_FADE_IN_S)
      else if (t && !this.buffers.has(t)) this.ensureLoaded(t) // its landing starts it
      this.startSweetener(AMBIENCE_FADE_IN_S)
      this.startEmitters()
    } else {
      for (const [loop] of [...this.voices]) this.stopVoice(loop, AMBIENCE_FADE_OUT_S)
      this.stopSweetener()
      this.stopEmitters()
    }
  }

  /** dispose stops everything for good (unmount, another match). */
  dispose(): void {
    for (const [loop] of [...this.voices]) this.stopVoice(loop, AMBIENCE_FADE_OUT_S)
    this.stopSweetener()
    this.stopEmitters()
    this.reverb?.dispose()
    this.disposed = true
  }

  private async loadLayout(): Promise<void> {
    try {
      const res = await this.fetcher(this.layoutUrl)
      if (!res.ok) return // clean silence, as a map with no bed
      const body = (await res.json()) as unknown
      if (
        typeof body !== 'object' || body === null ||
        typeof (body as { fallback?: unknown }).fallback !== 'string' ||
        typeof (body as { files?: unknown }).files !== 'object' || (body as { files: unknown }).files === null ||
        !Array.isArray((body as { zones?: unknown }).zones)
      ) return // a bad body is a clean silence too
      const layout = body as Parameters<typeof prepareAmbienceZones>[0]
      if (this.disposed) return
      this.prepared = prepareAmbienceZones(layout)
      this.files = layout.files
      this.gains = layout.gains ?? {}
      this.buses = layout.buses ?? {}
      this.busIds = layout.busIds ?? {}
      this.sends = layout.sends ?? {}
      this.reverb?.setLayout(layout)
      this.onLayout?.(layout)
      this.target = layout.fallback
      this.ensureLoaded(layout.fallback)
      const sw = layout.sweetener
      if (sw && layout.files[sw]) {
        this.sweetener = sw
        void this.loadSweetener(sw, layout.files[sw], layout.fallback)
      }
      this.falloffs = layout.falloffs ?? {}
      this.emitters = (layout.emitters ?? []).filter((e) => !!layout.files[e.loop])
      for (const loop of new Set(this.emitters.map((e) => e.loop))) void this.loadEmitterLoop(loop, layout.files[loop])
    } catch (err) {
      console.warn('replay 3D: ambience layout unavailable, silence:', this.layoutUrl, err)
    }
  }

  /** Fetch and decode a loop's file, once; a loop loads only when it becomes the target. */
  private ensureLoaded(loop: string): void {
    if (this.buffers.has(loop) || this.loading.has(loop)) return
    const file = this.files?.[loop]
    if (!file) return
    this.loading.add(loop)
    void this.loadLoop(loop, file)
  }

  private async loadLoop(loop: string, file: string): Promise<void> {
    try {
      const res = await this.fetcher(this.fileUrl(file))
      if (!res.ok) return // a missing file is a silence, not an error
      const raw = await this.bus.ctx.decodeAudioData(await res.arrayBuffer())
      const buf = raw.numberOfChannels === 4 ? await downmixToStereo(this.bus.ctx, raw) : raw
      if (this.disposed) return
      this.ejectIfFull()
      this.buffers.set(loop, buf)
      this.touch(loop)
      if (this.audible && this.target === loop && !this.voices.has(loop)) this.crossfadeTo(loop)
    } catch (err) {
      console.warn('replay 3D: ambience loop unavailable, silence:', loop, err)
    } finally {
      this.loading.delete(loop)
    }
  }

  /** A new target lands: the sounding voice(s) fade out while the new one fades in. */
  private crossfadeTo(loop: string): void {
    for (const [other] of [...this.voices]) this.stopVoice(other, AMBIENCE_CROSSFADE_S)
    this.startVoice(loop, AMBIENCE_CROSSFADE_S)
  }

  private startVoice(loop: string, fadeInS: number): void {
    const buf = this.buffers.get(loop)
    if (!buf || this.voices.has(loop) || this.disposed) return
    const { ctx, out } = this.bus
    const t0 = ctx.currentTime
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t0)
    gain.gain.linearRampToValueAtTime(ambienceLoopLevel({ gains: this.gains, buses: this.buses }, loop), t0 + fadeInS)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const fold = bedFold(ctx, src, buf)
    fold.out.connect(gain)
    gain.connect(this.bus.busOut?.(this.busIds[loop]) ?? out)
    const send = this.sendOf(loop, gain, 1)
    src.start(t0, this.offsets.get(loop) ?? 0)
    this.voices.set(loop, { src, gain, fold: fold.nodes, send, startedAt: t0 })
    this.fading.delete(loop)
    this.touch(loop)
  }

  private stopVoice(loop: string, fadeOutS: number): void {
    const v = this.voices.get(loop)
    if (!v) return
    this.voices.delete(loop)
    const t0 = this.bus.ctx.currentTime
    // The loop REMEMBERS where it stands, so coming back resumes it, not its head.
    this.offsets.set(loop, bedOffsetS(this.offsets.get(loop) ?? 0, t0 - v.startedAt, v.src.buffer?.duration ?? 0))
    v.gain.gain.cancelScheduledValues(t0)
    v.gain.gain.setValueAtTime(v.gain.gain.value, t0)
    v.gain.gain.linearRampToValueAtTime(0, t0 + fadeOutS)
    v.src.stop(t0 + fadeOutS)
    this.fading.add(loop)
    v.src.onended = () => {
      v.src.disconnect()
      for (const n of v.fold) n.disconnect()
      v.gain.disconnect()
      v.send?.disconnect()
      this.fading.delete(loop)
    }
  }

  /** Fetch and decode the sweetener when the layout lands; it starts at once if the bed sounds.
   * With no output bus of its own it takes the bed's (`bedLoop`). */
  private async loadSweetener(loop: string, file: string, bedLoop: string): Promise<void> {
    if (!this.busIds[loop] && this.busIds[bedLoop]) this.busIds[loop] = this.busIds[bedLoop]
    try {
      const res = await this.fetcher(this.fileUrl(file))
      if (!res.ok) return // a missing file is a silence, not an error
      const raw = await this.bus.ctx.decodeAudioData(await res.arrayBuffer())
      const buf = raw.numberOfChannels === 4 ? await downmixToStereo(this.bus.ctx, raw) : raw
      if (this.disposed) return
      this.sweetenerBuf = buf
      if (this.audible) this.startSweetener(AMBIENCE_FADE_IN_S)
    } catch (err) {
      console.warn('replay 3D: ambience sweetener unavailable, silence:', loop, err)
    }
  }

  private startSweetener(fadeInS: number): void {
    const loop = this.sweetener
    const buf = this.sweetenerBuf
    if (!loop || !buf || this.sweetenerVoice || this.disposed) return
    const { ctx, out } = this.bus
    const t0 = ctx.currentTime
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t0)
    gain.gain.linearRampToValueAtTime(ambienceLoopLevel({ gains: this.gains, buses: this.buses }, loop), t0 + fadeInS)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const fold = bedFold(ctx, src, buf)
    fold.out.connect(gain)
    gain.connect(this.bus.busOut?.(this.busIds[loop]) ?? out)
    const send = this.sendOf(loop, gain, 1)
    src.start(t0, this.sweetenerOffset)
    this.sweetenerVoice = { src, gain, fold: fold.nodes, send, startedAt: t0 }
  }

  private stopSweetener(): void {
    const v = this.sweetenerVoice
    if (!v) return
    this.sweetenerVoice = null
    const t0 = this.bus.ctx.currentTime
    this.sweetenerOffset = bedOffsetS(this.sweetenerOffset, t0 - v.startedAt, v.src.buffer?.duration ?? 0)
    v.gain.gain.cancelScheduledValues(t0)
    v.gain.gain.setValueAtTime(v.gain.gain.value, t0)
    v.gain.gain.linearRampToValueAtTime(0, t0 + AMBIENCE_FADE_OUT_S)
    v.src.stop(t0 + AMBIENCE_FADE_OUT_S)
    v.src.onended = () => {
      v.src.disconnect()
      for (const n of v.fold) n.disconnect()
      v.gain.disconnect()
      v.send?.disconnect()
    }
  }

  /** Fetch and decode one emitter loop when the layout lands (never at first play); kept out of the
   * beds' eviction. Its emitters start at once if the bed sounds. */
  private async loadEmitterLoop(loop: string, file: string): Promise<void> {
    try {
      const res = await this.fetcher(this.fileUrl(file))
      if (!res.ok) return // a missing file is a silence, not an error
      // A placed emitter is 3D (`panLaw.ts`): its channels are panned as they are, never folded by
      // the 2D table first.
      const buf = await this.bus.ctx.decodeAudioData(await res.arrayBuffer())
      if (this.disposed) return
      this.emitterBufs.set(loop, buf)
      if (this.audible) this.startEmitters()
    } catch (err) {
      console.warn('replay 3D: ambience emitter loop unavailable, silence:', loop, err)
    }
  }

  /** An emitter's linear level at the listener: its loop's chain level times its falloff over the 3D
   * distance (`falloffGain`, 0 under the voice threshold; 1 when the loop names no attenuation). */
  private emitterLevelAt(e: AmbienceEmitter, listener: SoundListener): number {
    let curve = this.curves.get(e.loop)
    if (curve === undefined) {
      curve = falloffFrom(this.falloffs[e.loop]) ?? null
      this.curves.set(e.loop, curve)
    }
    return emitterLevelAt(e, ambienceLoopLevel({ gains: this.gains, buses: this.buses }, e.loop), curve, listener)
  }

  /**
   * The emitter voice budget: with the bed sounding and a listener, the emitters whose loop is
   * decoded and whose level at the listener is not silent (`emitterLevelAt` > 0), loudest first, at
   * most `AMBIENCE_EMITTER_CAP` (`pickEmitterVoices`), sound; every other sounding one fades out
   * (silent at its falloff's edge, so its stop does not click). Buffers are all decoded at load;
   * only voices start and stop here.
   */
  private startEmitters(): void {
    if (this.disposed || !this.audible) return
    const listener = this.listener
    if (!listener) {
      this.stopEmitters()
      return
    }
    const levels = this.emitters.map((e) => (this.emitterBufs.has(e.loop) ? this.emitterLevelAt(e, listener) : 0))
    const want = new Set(pickEmitterVoices(levels, AMBIENCE_EMITTER_CAP))
    const t0 = this.bus.ctx.currentTime
    for (const [i, v] of [...this.emitterVoices]) if (!want.has(i)) this.stopEmitter(i, v, t0)
    for (const i of want) if (!this.emitterVoices.has(i)) this.startEmitter(i)
  }

  /** Start one emitter's voice on its decoded loop, fading in from silence. */
  private startEmitter(i: number): void {
    const { ctx, out } = this.bus
    const e = this.emitters[i]
    {
      const buf = this.emitterBufs.get(e.loop)
      if (!buf || this.emitterVoices.has(i)) return
      const t0 = ctx.currentTime
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.loop = true
      // Its filters, 3D fold (dead ahead until `placeEmitter` turns it) and gain: the same chain the
      // film export wires (`wireEmitterChain`, `ambienceMix.ts`).
      const channels = channelsOf(buf)
      const chain = wireEmitterChain(ctx, src, this.falloffs[e.loop], channels, t0)
      const { gain, lp, hp } = chain
      gain.connect(this.bus.busOut?.(this.busIds[e.loop]) ?? out)
      // The send is fed before the dry gain: its level is its own (`placeEmitter`), not the dry falloff.
      const send = this.sendOf(e.loop, chain.preGain, 0)
      src.start(t0, this.emitterOffsets.get(i) ?? 0)
      const v: EmitterVoice = { emitter: e, src, gain, pan: chain.pan, fold: chain.fold, channels, lp, hp, send, startedAt: t0 }
      this.emitterVoices.set(i, v)
      this.placeEmitter(v, true)
    }
  }

  /** Each emitter's level, side and filters for the current listener: its loop's chain level times
   * the loop's own falloff over the 3D distance (full level when the loop names no attenuation),
   * silent without a listener. `fadeIn` ramps from silence over the bed's fade. */
  private placeEmitter(v: EmitterVoice, fadeIn: boolean): void {
    const e = v.emitter
    // The placement and its application are shared with the film export (`ambienceMix.ts`).
    const p = emitterPlacementAt(e, this.falloffs[e.loop], this.listener, v.channels)
    const level = ambienceLoopLevel({ gains: this.gains, buses: this.buses }, e.loop)
    applyEmitterPlacement(v, p, level, this.sends[e.loop], this.bus.ctx.currentTime, fadeIn, v.startedAt)
  }

  private stopEmitters(): void {
    const t0 = this.bus.ctx.currentTime
    for (const [i, v] of [...this.emitterVoices]) this.stopEmitter(i, v, t0)
  }

  /** Fade one emitter's voice out and release it, keeping where its loop stood for its next start. */
  private stopEmitter(i: number, v: EmitterVoice, t0: number): void {
    {
      this.emitterVoices.delete(i)
      this.emitterOffsets.set(i, bedOffsetS(this.emitterOffsets.get(i) ?? 0, t0 - v.startedAt, v.src.buffer?.duration ?? 0))
      v.gain.gain.cancelScheduledValues(t0)
      v.gain.gain.setValueAtTime(v.gain.gain.value, t0)
      v.gain.gain.linearRampToValueAtTime(0, t0 + AMBIENCE_FADE_OUT_S)
      v.src.stop(t0 + AMBIENCE_FADE_OUT_S)
      v.src.onended = () => {
        v.src.disconnect()
        v.lp?.disconnect()
        v.hp?.disconnect()
        for (const n of v.fold) n.disconnect()
        v.gain.disconnect()
        v.send?.disconnect()
      }
    }
  }

  /** Keep at most `AMBIENCE_MAX_DECODED` decoded buffers: evict the least recently used one that
   * is not sounding (a fading-out voice still counts as sounding) and is not the current target
   * (paused, it sounds again on resume; a late landing of a former target must not cost it). */
  private ejectIfFull(): void {
    while (this.buffers.size >= AMBIENCE_MAX_DECODED) {
      let victim: string | null = null
      let victimAt = Infinity
      for (const [loop] of this.buffers) {
        if (this.voices.has(loop) || this.fading.has(loop) || loop === this.target) continue
        const at = this.lastUsed.get(loop) ?? 0
        if (at < victimAt) {
          victimAt = at
          victim = loop
        }
      }
      if (!victim) return // everything is sounding: no buffer to give up
      this.buffers.delete(victim)
      this.lastUsed.delete(victim)
    }
  }

  private touch(loop: string): void {
    this.lastUsed.set(loop, this.bus.ctx.currentTime)
  }
}
