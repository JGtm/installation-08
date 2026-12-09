// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleEngineSound.ts — THE SOUND PLAN OF THE VEHICLE ENGINES: which families sound,
 * when an engine runs, and how its clips chain. PURE LOGIC, without Web Audio nor
 * React — the real-time playback lives in `vehicleEnginePlayer.ts`, the export mixing in
 * `vehicleEngineMix.ts`, the two consume THIS plan.
 *
 * # WHY A SEPARATE MODULE, AND NOT `replaySound.ts`
 *
 * The track of the replay is a sequence of one-shot EVENTS (a shot, a kill, a jingle) that the
 * cursor triggers on the way. An engine is not an event: it is a CONTINUOUS STATE —
 * it starts, loops as long as the vehicle is occupied, and stops. The event player
 * (`ReplayAudioPlayer.play`, held envelope + fade) does not know how to hold a state, and teaching
 * it would break its only rule ("the duration played is that of the file").
 *
 * # THE CONTRACT OF THE BANK (HANDOFF SFX_vehicles, 2026-09-04 — NON-NEGOTIABLE)
 *
 * SUPERSEDED IN PART, 2026-12-07: the shipped `vehicle_<family>_{enter,loop,exit}.ogg` takes this
 * contract described are removed; the engine now plays each vehicle's OWN loop layers (see
 * `engineStemsOf` below, `vehicleEngines` of the extracted manifest). The crossfade and
 * stop/restart-fade MECHANICS this contract set stay (the player degrades an absent enter/exit to a
 * direct loop in / silent fade out, exactly the "late loading" path already written for them)
 * (`P:\software\infinite-library\docs\research\vehicle-engine-sound.md`).
 *
 *   enter -> loop x N -> exit
 *
 *  - The LOOPS loop without a click: the fade is IN THE FILE (`loop = true` on the
 *    source, nothing to add at the loop point).
 *  - The JUNCTIONS between clips are done by a 150 ms crossfade AT CONSTANT POWER
 *    (sin/cos, never linear — a linear fade between decorrelated signals digs the energy
 *    by exactly 3 dB at the junction, measured on the Warthog and the Chopper during the production).
 *  - THE ENDS ARE ENGRAVED: each `exit` ends at zero by itself. NO output envelope
 *    to add — that is the exact opposite of the rule of the event sounds.
 *
 * # THE ENGINE ONLY SOUNDS IF THE VEHICLE REALLY MOVES (user decision of 2026-11-02)
 *
 * SUPERSEDED, 2026-12-07: the game's own graph starts and stops the loop on the driver seat
 * (`seatEpisodes`, `ENGINE_SEAT_ENVELOPE_S`), moving or not; the movement rule below is history.
 *
 * A vehicle occupied but stationary is SILENT: no idle clip ("we're not going to
 * put it in, it simplifies things"). The episode starts at the first real movement and ends at the last;
 * a stop shorter than `ENGINE_STOP_MERGE_MS` changes nothing (the run continues), a stop
 * longer turns off the loop by a fade (`ENGINE_STOP_FADE_S`) and rekindles it by a fade
 * (`ENGINE_RESTART_FADE_S`), without replaying `enter` nor `exit` (2 to 7 s each: replaying them
 * at each stop would narrate an engine that is cut and restarted).
 *
 * # THE BOOST IS NOT WIRED, AND THAT IS A MEASUREMENT, NOT A FORGET (first CI of the work site: 2026-09-05)
 *
 * Framing decision of 2026-09-04: wire the boost ONLY for ghost and chopper
 * (wraith_boost is REFUTED by the user — the clip is not a boost; banshee has no
 * clip), with a numerical gate written BEFORE the measurement: a boost = sustained speed
 * > k x clean cruise regime of the vehicle for >= N frames, and a vehicle WITHOUT boost
 * (mongoose, warthog) must produce NO detection.
 *
 * MEASUREMENT (2026-09-04, demo artifacts 0d76e8f1 and fccc61cd, speed = distance between
 * samples / dt, cruise = median of the speeds in motion during the occupation):
 *  - k = 1.3, N = 15 frames (1.5 s): the WITNESS mongoose detects (1.5 s on 0d76e8f1,
 *    2.7 s on fccc61cd) — false positives, gate invalid;
 *  - k = 1.5: clean witness, but the ONLY ghost occupied of the corpus (slot 777) detects
 *    NOTHING either (cruise 8.72, p90 9.10 — the trajectory sampled at 10 Hz smooths
 *    the boost under the noise of driving).
 * No (k, N) couple therefore separates a boost from a slope descent on these data: the
 * detection by speed IS NOT RELIABLE, and the framing (§4) then prescribes to deliver WITHOUT
 * boost. The clips `ghost_boost`/`chopper_boost` stay in the source bank, not copied —
 * a file delivered that nothing plays would be a dead asset (assets guardrail). Condition of
 * resume: a measurement of the boost that does not go through the speed (a field of the film, or a
 * finer sampling).
 */
import type { ReplayVehicleTrackReady } from '../../../lib/replay/replayNormalize'
import { vehicleIsDecor } from '../model/vehiclesLayer'
import { vehicleWorldAt } from '../scene3d/vehicles3dModel'
import type { AmbienceFalloff } from './ambienceZones'
import { FILM_RTPC_FEEDS, rtpcSeries, type RtpcSeries } from './vehicleEngineGraph'
import { velocitySplit, type MotionSample } from './vehicleEngineRtpc'
import type { VehicleEngineEvent, VehicleEngineRTPC, VehicleOwnEngine } from './vehicleGunManifest'

/**
 * THE ENGINE BUS IS AT 0.85 x THE MASTER (user decision of 2026-09-04: "the engines
 * must not be at the level of the other sounds"). A single gain node, placed between the
 * engine sources and the master: the engines therefore follow the set volume, the distance chain
 * and the recording tap like everyone, 15% in restraint.
 */
export const VEHICLE_ENGINE_BUS_GAIN = 0.85

/** Crossfade at the junctions between clips, in seconds (contract of the bank, §2). */
export const ENGINE_CROSSFADE_S = 0.15

/**
 * Emergency stop ramp, in seconds: pause, sound cut, unmount. It is NOT a
 * musical output envelope (forbidden by the contract) — it is the minimal anti-click of a
 * stop that the timeline did not narrate, same duration as `VOLUME_RAMP_S` of the player.
 */
export const ENGINE_STOP_RAMP_S = 0.02

/**
 * An OCCUPATION HOLE shorter than this does not cut the engine (framing decision n° 1):
 * the episodes of the same vehicle MERGE. A driver who gets down for two seconds to
 * pick up a flag does not turn off the engine to the ear of the spectator.
 */
export const ENGINE_RIDE_GAP_MERGE_MS = 2_000

/** Fade-out of the loop when the vehicle stops, in seconds. */
export const ENGINE_STOP_FADE_S = 0.6

/** Fade-in of the loop when the vehicle restarts, in seconds. */
export const ENGINE_RESTART_FADE_S = 0.3

/**
 * One event's sounds of a vehicle's engine: the loop layers and the graph's eng_start / eng_stop
 * one-shots (manifest version 10), fired on the seat gate's rising and falling edges.
 */
export interface EngineVoiceStems {
  /** Every layer of the loop event, looping together at its authored level (`gainDb + busDb`). */
  layers: EngineLayerStem[]
  start?: EngineShot
  stop?: EngineShot
}

/**
 * The clips of a family, from the game's own extraction: the third-person (non-player) event's
 * loop and one-shots, and `own`, the first-person (player) event's, played for the vehicle the
 * followed player drives. `loop` names the first non-player layer (the export mix).
 */
export interface EngineStems extends Partial<EngineVoiceStems> {
  loop: string
  own?: EngineVoiceStems
  /** The Brute Chopper's Wheel Loop (manifest version 11): its own plan, gated on speed (`wheelEpisodes`). */
  wheel?: EngineStems
}

/**
 * WHEEL_GATE -- the Brute Chopper's Wheel Loop gate, Threshold Gate #736 on Object Function #735
 * `speed_absolute` (`libtool nodegraph 002ba902 -to 739`): Start on its RisingOut, Stop on its
 * FallingOut. INFERRED: (1) the `Rising` property (0.99) is used over the `RisingIn` pin default
 * (0.01), as for the seat gates (`ENGINE_SEAT_ENVELOPE_S`); (2) `speed_absolute` is the film's
 * speed in world units per second (`vehicleEngineGraph.ts`'s unit rule); (3) the loop only plays
 * inside an engine episode: the engine loop's PStop also stops the wheel container (Library), and
 * a Chopper rolling with nobody aboard is not modelled.
 */
export const WHEEL_GATE = { rising: 0.99, falling: 0.01 } as const

/**
 * wheelEpisodes -- the spans where the gate on the vehicle's speed is open (rising past
 * `WHEEL_GATE.rising`, closing under `.falling`), clipped to the engine episodes.
 */
export function wheelEpisodes(
  samples: readonly MotionSample[],
  frameMs: number,
  engine: readonly EngineEpisode[],
): EngineEpisode[] {
  const open: EngineSpan[] = []
  let from: number | null = null
  for (let i = 1; i < samples.length; i++) {
    const speed = velocitySplit(samples[i - 1], samples[i], frameMs).magnitude
    const tMs = samples[i].t * frameMs
    if (from === null && speed >= WHEEL_GATE.rising) from = tMs
    else if (from !== null && speed <= WHEEL_GATE.falling) {
      open.push({ t0Ms: from, t1Ms: tMs })
      from = null
    }
  }
  if (from !== null && samples.length > 0) open.push({ t0Ms: from, t1Ms: samples[samples.length - 1].t * frameMs })
  const out: EngineEpisode[] = []
  for (const s of open) {
    for (const e of engine) {
      const t0Ms = Math.max(s.t0Ms, e.t0Ms)
      const t1Ms = Math.min(s.t1Ms, e.t1Ms)
      if (t1Ms > t0Ms) out.push({ t0Ms, t1Ms, arrets: [] })
    }
  }
  return out
}

/** One engine one-shot: every layer plays at once, each one take of its takes (the game's pick). */
export interface EngineShot {
  layers: EngineShotTake[][]
}

/** One take of an engine one-shot layer: its stem, its authored linear level, and its zone reverb
 * send (dB, `zoneReverb.reverbSendOf`), present only when its chain uses the game-defined aux sends. */
export interface EngineShotTake {
  stem: string
  gain: number
  reverbDb?: number
  /** The take's distance falloff (vehiclesounds manifest 14); absent when its chain names none. */
  falloff?: AmbienceFalloff
}

/**
 * shotTakes -- the stems an engine one-shot plays for its `n`-th firing: one take per layer, the
 * `n`-th modulo the layer's take count, so successive rides vary and the live player and the export
 * pick the same. INFERRED: the game's random container pick (random, avoid-repeat) is not modelled.
 */
export function shotTakes(shot: EngineShot | undefined, n: number): EngineShotTake[] {
  const out: EngineShotTake[] = []
  for (const takes of shot?.layers ?? []) if (takes.length > 0) out.push(takes[Math.abs(n) % takes.length])
  return out
}

/** engineShotOf -- one one-shot event's layers as stems, every take at `gainDb + busDb`. */
export function engineShotOf(event: VehicleEngineEvent | undefined, falloffs?: Readonly<Record<string, AmbienceFalloff>>): EngineShot | undefined {
  const layers: EngineShot['layers'] = []
  for (const l of event?.layers ?? []) {
    const takes = (l.takes ?? []).map((t): EngineShotTake => ({
      stem: t.file.replace(/\.ogg$/, ''),
      gain: 10 ** (((t.gainDb ?? 0) + (t.busDb ?? 0)) / 20),
      ...(typeof t.reverbDb === 'number' ? { reverbDb: t.reverbDb } : {}),
      ...(t.falloff && falloffs?.[t.falloff] ? { falloff: falloffs[t.falloff] } : {}),
    }))
    if (takes.length > 0) layers.push(takes)
  }
  return layers.length > 0 ? { layers } : undefined
}

/** One looping layer of a vehicle's own engine: its stem and its authored linear level. */
export interface EngineLayerStem {
  stem: string
  gain: number
  /** The layer's RTPC curves, as the bank stores them: the ones the film drives
   * (`vehicleEngineGraph.ts`) modulate the layer, the rest are skipped. */
  rtpcs?: readonly VehicleEngineRTPC[]
  /** The layer's zone reverb send, dB (`zoneReverb.reverbSendOf`): present only when its chain uses
   * the game-defined aux sends (`wwise.Bank.GameAuxOf`, vehiclesounds manifest 12); absent is dry. */
  reverbDb?: number
  /** The layer's distance falloff (vehiclesounds manifest 14): its attenuation's volume, game aux,
   * low-pass and high-pass curves. Absent when its chain names none (the layer is then unplaced). */
  falloff?: AmbienceFalloff
}

/**
 * FAMILY_VEHI -- `VehicleTrack.family` -> the vehicle's `vehi` tag id, the key of the manifest's
 * `vehicleEngines`. CONFIRMED: the vehi ids of the Library's engine table
 * (`P:\software\infinite-library\docs\research\vehicle-engine-sound.md`, 2026-12-07).
 */
export const FAMILY_VEHI: Readonly<Record<string, string>> = {
  warthog: '00002705',
  mongoose: '000025aa',
  scorpion: '0000d3db',
  ghost: '0000d3dc',
  wraith: '00002706',
  banshee: '000026ed',
  chopper: '002ba902',
  wasp: 'b65b3b4a',
  falcon: '0000254b',
}

/**
 * ownEngineLayers -- a vehicle event's layers as stems: the first take of each layer (the game's
 * random pick among takes is not modelled; OPEN), at `gainDb + busDb`.
 */
export function ownEngineLayers(event: VehicleEngineEvent | undefined, falloffs?: Readonly<Record<string, AmbienceFalloff>>): EngineLayerStem[] {
  const out: EngineLayerStem[] = []
  for (const l of event?.layers ?? []) {
    const take = l.takes?.[0]
    if (!take) continue
    out.push({
      stem: take.file.replace(/\.ogg$/, ''),
      gain: 10 ** (((take.gainDb ?? 0) + (take.busDb ?? 0)) / 20),
      rtpcs: l.rtpcs,
      ...(typeof take.reverbDb === 'number' ? { reverbDb: take.reverbDb } : {}),
      ...(take.falloff && falloffs?.[take.falloff] ? { falloff: falloffs[take.falloff] } : {}),
    })
  }
  return out
}

/**
 * engineStemsOf -- the family -> stems table, built from the install's own extracted manifest
 * (`VehicleGunManifest.vehicleEngines`, keyed by `FAMILY_VEHI`). A family whose vehicle this
 * install's manifest has no entry for (nothing extracted, or an old manifest) is absent here: clean
 * silence. There is no shared fallback: the old shared "engine" takes were the vehicles'
 * doomstate damage sound (`damage_doomstate_start`, Library `vehicle-engine-sound.md`).
 */
export function engineStemsOf(
  vehicleEngines: Readonly<Record<string, VehicleOwnEngine>> | undefined,
  falloffs?: Readonly<Record<string, AmbienceFalloff>>,
): Readonly<Record<string, EngineStems>> {
  const out: Record<string, EngineStems> = {}
  for (const [family, vehi] of Object.entries(FAMILY_VEHI)) {
    const ve = vehicleEngines?.[vehi]
    const layers = ownEngineLayers(ve?.nonPlayer, falloffs)
    if (layers.length === 0) continue
    const stems: EngineStems = { loop: layers[0].stem, layers }
    const start = engineShotOf(ve?.start?.nonPlayer, falloffs)
    const stop = engineShotOf(ve?.stop?.nonPlayer, falloffs)
    if (start) stems.start = start
    if (stop) stems.stop = stop
    const ownLayers = ownEngineLayers(ve?.player, falloffs)
    if (ownLayers.length > 0) {
      const own: EngineVoiceStems = { layers: ownLayers }
      const ownStart = engineShotOf(ve?.start?.player, falloffs)
      const ownStop = engineShotOf(ve?.stop?.player, falloffs)
      if (ownStart) own.start = ownStart
      if (ownStop) own.stop = ownStop
      stems.own = own
    }
    const wheelLayers = ownEngineLayers(ve?.wheel?.nonPlayer, falloffs)
    if (wheelLayers.length > 0) {
      const wheel: EngineStems = { loop: wheelLayers[0].stem, layers: wheelLayers }
      const wheelOwn = ownEngineLayers(ve?.wheel?.player, falloffs)
      if (wheelOwn.length > 0) wheel.own = { layers: wheelOwn }
      stems.wheel = wheel
    }
    out[family] = stems
  }
  return out
}

/** engineStemList -- every stem a family's stems may play (preload). */
export function engineStemList(stems: EngineStems): string[] {
  const out: string[] = [stems.loop]
  for (const v of [stems as Partial<EngineVoiceStems>, stems.own]) {
    for (const l of v?.layers ?? []) out.push(l.stem)
    for (const s of [v?.start, v?.stop]) for (const takes of s?.layers ?? []) for (const t of takes) out.push(t.stem)
  }
  if (stems.wheel) out.push(...engineStemList(stems.wheel))
  return out
}

/** A closed period on the axis of the replay, in milliseconds. */
export interface EngineSpan {
  t0Ms: number
  t1Ms: number
}

/**
 * An engine episode: from the first movement (`t0Ms`, `enter`) to the last (`t1Ms`, `exit`),
 * silent during its `arrets`.
 */
export interface EngineEpisode extends EngineSpan {
  /** The long stops, strictly interior to the episode, sorted: the loop is silent there. */
  arrets: EngineSpan[]
}

/** The engine plan of ONE vehicle: its family, the stems it resolved to (`engineStemsOf`), and
 * its episodes. */
export interface EnginePlan {
  family: string
  stems: EngineStems
  episodes: EngineEpisode[]
  /** The vehicle's world position at film time ms (vehicles3dModel.vehicleWorldAt), or null:
   * where its third-person engine voices are placed for the listener. */
  at?: (ms: number) => { x: number; y: number; z: number } | null
  /** The film-driven RTPCs over the vehicle's track (`vehicleEngineGraph.ts`), when its family has any. */
  rtpcs?: RtpcSeries
  /** The driver-seat rides with a known player, sorted by start (`driverAt`): whose own engine it is. */
  drivers?: { t0Ms: number; xuid: string }[]
}

/**
 * driverAt -- the player driving a plan's vehicle at `ms`: the latest driver-seat ride begun at or
 * before `ms` (it keeps the driver through the gate's release tail after he leaves); `undefined`
 * when none is known.
 */
export function driverAt(plan: EnginePlan, ms: number): string | undefined {
  let who: string | undefined
  for (const d of plan.drivers ?? []) {
    if (d.t0Ms > ms) break
    who = d.xuid
  }
  return who
}

/**
 * mergeRideSpans — THE UNION of the occupation episodes (framing decision n° 1): the rides
 * can OVERLAP (several passengers) and follow closely (change of driver);
 * the engine, it, sounds as one piece. A hole < `gapMergeMs` does not cut it.
 */
export function mergeRideSpans(
  rides: readonly { t0: number; t1: number }[],
  frameMs: number,
  gapMergeMs = ENGINE_RIDE_GAP_MERGE_MS,
): EngineSpan[] {
  const sorted = rides
    .filter((r) => r.t1 > r.t0)
    .map((r) => ({ t0Ms: r.t0 * frameMs, t1Ms: r.t1 * frameMs }))
    .sort((a, b) => a.t0Ms - b.t0Ms)
  const out: EngineSpan[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s.t0Ms - last.t1Ms < gapMergeMs) {
      last.t1Ms = Math.max(last.t1Ms, s.t1Ms)
    } else {
      out.push({ ...s })
    }
  }
  return out
}

/**
 * planVehicleEngines — THE COMPLETE PLAN of a document: a plan per vehicle that sounds.
 *
 * THREE REFUSALS, in order: the DECOR (never a sound — framing decision n° 1, same
 * set as the layer), the family WITHOUT its own engine in this install's manifest (clean
 * silence), and the vehicle whose DRIVER seat is never occupied (`seatEpisodes`).
 */
export function planVehicleEngines(
  vehicles: readonly ReplayVehicleTrackReady[],
  frameMs: number,
  stemsByFamily: Readonly<Record<string, EngineStems>>,
): EnginePlan[] {
  const out: EnginePlan[] = []
  for (const v of vehicles) {
    if (!v.family || vehicleIsDecor(v.family)) continue
    const stems = stemsByFamily[v.family]
    if (!stems) continue
    const episodes = seatEpisodes(v.rides, frameMs, ENGINE_SEAT_ENVELOPE_S[v.family] ?? 0)
    if (episodes.length === 0) continue
    const feeds = stems.layers ? FILM_RTPC_FEEDS[v.family] : undefined
    const at = (ms: number) => vehicleWorldAt(v, ms / frameMs)
    const plan: EnginePlan = feeds ? { family: v.family, stems, episodes, at, rtpcs: rtpcSeries(v.samples, frameMs, feeds) } : { family: v.family, stems, episodes, at }
    const drivers = (v.rides as readonly { t0: number; t1: number; seat?: number; xuid?: string }[])
      .filter((r) => (r.seat === undefined || r.seat === 0) && r.t1 > r.t0 && !!r.xuid)
      .map((r) => ({ t0Ms: r.t0 * frameMs, xuid: r.xuid as string }))
      .sort((a, b) => a.t0Ms - b.t0Ms)
    if (stems.own && drivers.length > 0) plan.drivers = drivers
    out.push(plan)
    if (stems.wheel) {
      const wheel = wheelEpisodes(v.samples, frameMs, episodes)
      if (wheel.length > 0) out.push({ family: v.family, stems: stems.wheel, episodes: wheel, at, ...(stems.wheel.own && plan.drivers ? { drivers: plan.drivers } : {}) })
    }
  }
  return out
}

/**
 * ENGINE_SEAT_ENVELOPE_S -- the attack (= release) of the Envelope over `driver_seat_occupied` that
 * feeds each vehicle graph's 0.99 / 0.01 Threshold Gate on the engine loop's Start / Stop pins.
 * Source: the Library, `vehicle-engine-sound.md` "One-shots and loop triggers per vehicle" (Library
 * main 0e21a413, traced with `nodegraph <vehi> -to <node>`). The Wraith's (its start/stop
 * one-shots ride the hatch; the loop rides the seat): 0.25, confirmed by the Library at its graph's
 * node #854 (2026-12-07). INFERRED:
 * the Threshold Gate's Rising property (0.99) is used over its RisingIn pin default where they
 * differ, and the envelope is linear.
 */
export const ENGINE_SEAT_ENVELOPE_S: Readonly<Record<string, number>> = {
  warthog: 0.2,
  mongoose: 0.2,
  scorpion: 0.25,
  ghost: 0.25,
  chopper: 0.25,
  wasp: 0.25,
  falcon: 0.25,
  wraith: 0.25,
  banshee: 0,
}

/**
 * seatEpisodes -- the engine loop plays while the DRIVER seat (seat 0) is occupied, as the game's
 * graph gates it (2026-12-07, replacing the movement rule of 2026-11-02: the game's loop runs on the
 * seat, moving or not). Its envelope delays the start by `envS * 0.99` (rising past 0.99) and the
 * stop by `envS * 0.99` (falling under 0.01); a seat emptied for less than that never stops it. A
 * ride with no seat recorded (artifacts before the seat field) counts as the driver. No interior
 * stops: the loop runs through the whole episode.
 */
export function seatEpisodes(
  rides: readonly { t0: number; t1: number; seat?: number }[],
  frameMs: number,
  envS: number,
): EngineEpisode[] {
  const delayMs = envS * 0.99 * 1000
  const spans = rides
    .filter((r) => (r.seat === undefined || r.seat === 0) && r.t1 > r.t0)
    .map((r) => ({ t0Ms: r.t0 * frameMs + delayMs, t1Ms: r.t1 * frameMs + delayMs }))
    .sort((a, b) => a.t0Ms - b.t0Ms)
  const out: EngineEpisode[] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    if (last && s.t0Ms - delayMs <= last.t1Ms) last.t1Ms = Math.max(last.t1Ms, s.t1Ms)
    else out.push({ ...s, arrets: [] })
  }
  return out
}

/** What an engine MUST play at a given moment, outside transitions (the player places those). */
export type EnginePhase = 'loop' | 'arret' | null

/** enginePhaseAt — the nominal state of an episode at `ms`: running, stop (silence), or nothing. */
export function enginePhaseAt(episode: EngineEpisode, ms: number): EnginePhase {
  if (ms < episode.t0Ms || ms >= episode.t1Ms) return null
  for (const s of episode.arrets) {
    if (ms >= s.t0Ms && ms < s.t1Ms) return 'arret'
  }
  return 'loop'
}

/**
 * equalPowerCurves — the two ramps of a crossfade AT CONSTANT POWER (sin/cos).
 *
 * It is THE trap documented by the bank (§5 of the HANDOFF, two iterations lost): a fade
 * linear between two decorrelated signals digs the energy by 3 dB at the junction. sin²+cos² = 1 —
 * the total energy stays flat over the whole junction. The curves serve
 * `setValueCurveAtTime` on the real-time side as on the export side.
 */
export function equalPowerCurves(steps = 32): { fadeIn: Float32Array; fadeOut: Float32Array } {
  const fadeIn = new Float32Array(steps)
  const fadeOut = new Float32Array(steps)
  for (let i = 0; i < steps; i++) {
    const phi = (i / (steps - 1)) * (Math.PI / 2)
    fadeIn[i] = Math.sin(phi)
    fadeOut[i] = Math.cos(phi)
  }
  return { fadeIn, fadeOut }
}
