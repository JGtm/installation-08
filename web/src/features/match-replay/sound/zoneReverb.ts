// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * zoneReverb.ts — THE MAP'S ZONE REVERB: each acoustic zone names a sound environment, and the
 * game convolves the world's sounds with that environment's impulse response while the listener
 * stands in the zone.
 *
 * WHAT IT PLAYS. The server (`internal/ambience/reverb.go`) reads, per sound environment, the
 * game's convolution reverb (its wet level and the energy of its impulse response in time and
 * frequency) and synthesizes a stereo impulse response with that energy and random phases, served
 * as a 48 kHz float WAV next to the beds. The game's exact recording is not recovered; its decay,
 * color and level are. A map shares four or so environments across all its zones.
 *
 * THE RULE (`ambienceZones.ts` `prepareReverbZones`), over the zones that name an environment:
 * the highest-priority containing zone (the level record's local priority; ties to the smallest),
 * the catch-all (lowest priority) where none holds the listener or there is none (2D view). The
 * ranking is INFERRED by the Library (2026-12-07). A layout without priorities (ambience manifest
 * before version 6) keeps the beds' smallest-containing-zone rule and `fallbackReverb`. A new environment must hold `REVERB_SWITCH_HOLD_S` (doorways), then the send into the
 * old convolver ramps down and the new one up over `REVERB_CROSSFADE_S`: the old room's tail rings
 * out on its own, as it would.
 *
 * THE WIRING: the player's reverb send (`ReplayAudioPlayer.reverbBus`) -> one input gain per
 * environment -> its ConvolverNode (normalize OFF: the response carries the game's level) -> the
 * wet level -> the master. Every environment's response loads with the layout (a few hundred KB
 * each), so a switch never waits on the network. The film export plays the same rooms, switch and
 * levels (`reverbMix.ts`).
 */
import { ambienceLoopAt, prepareReverbZones, type AmbienceLayout, type PreparedAmbience } from './ambienceZones'
import { busPathDb } from './masterBus'
import type { SoundListener } from './soundSpatial'

/** NOT GAME DATA, a FALLBACK only: the by-ear return trim (Jordan, 0.1.1-test.5: "slightly
 * loud"), tuned while every send had 20 dB taken off. Used only for a reverb whose aux bus chain
 * was not read (`returnDb` absent: a layout before ambience 12, or a walk that missed the master). */
export const REVERB_SEND_DB = -3

/**
 * NOT GAME DATA: the level of our synthesized impulse response against the game's own, 0 dB. The
 * synthesis keeps the game response's energy per partition and bin (`internal/ambience/reverb.go`),
 * so it is the game's level IF the Convolution Reverb plugin applies its response unscaled; the
 * plugin's own response scaling is not read (Library audio-settings-mix.md "Zone reverb impulse
 * responses", the IR buffer method OPEN). This constant stands in for that.
 */
export const REVERB_IR_LEVEL_DB = 0

/**
 * reverbReturnDb — a room's return level, dB in the viewer's level domain: the plugin's wet level
 * (`wetDb`, the share set's ReverbLevel f11) plus the aux bus chain to the master (`returnDb`, as a
 * dry sound's `busDb`: its difference from the chain the viewer's level assumes, `busPathDb`) plus
 * `REVERB_IR_LEVEL_DB`. Without `returnDb`, the by-ear `REVERB_SEND_DB` stands in.
 */
export function reverbReturnDb(r: { wetDb: number; returnDb?: number }): number {
  if (typeof r.returnDb !== 'number') return r.wetDb + REVERB_SEND_DB
  return r.wetDb + busPathDb(r.returnDb) + REVERB_IR_LEVEL_DB
}


/**
 * DRY: a sound whose node chain switches the game-defined aux sends OFF, so it never reaches the
 * zone reverb whatever its 0x17 sum says. Read 2026-11-19 from the aux bits after each node's
 * property bundles (bit 0 overrides the parent, bit 1 uses the game-defined sends; the layout is
 * inferred from the Wwise v135 format, and consistent across every chain probed): the
 * third-person Bandit layers turn them on (`21352ab8`, 0x03); the first-person shot's take, thump
 * and click never do (the top actor-mixer `280705ab` leaves them off and nothing below turns them
 * on); the followed player's shield sounds have them overridden off (`12e5d734`, 0x01).
 */
export const DRY_SEND_DB = -Infinity

/**
 * reverbSendOf — the linear send of a sound into the zone reverb before its distance: 10^(sum/20)
 * of the chain's game aux send volumes (node property 0x17 summed, `wwise.MediaMix.GameAuxSendDB`).
 * The game sends to the emitter's zone bus at control value 1.0 with no other term (Library
 * wwise-engine-calls.md "Aux sends", CONFIRMED); the game aux curve of the attenuation at the
 * emitter's distance multiplies it (`soundSpatial.gameAuxGain`, `SoundPlacement.aux`). It replaces
 * the guessed reference (+20 dB subtracted from every send) of 2026-11-19. 0 when inaudible.
 */
export function reverbSendOf(reverbDb: number | undefined): number {
  // No send data is DRY: the game feeds the zone reverb only from a chain whose game-defined aux
  // sends are effectively on (`wwise.Bank.GameAuxOf`), and every manifest carries `reverbDb` only
  // then. INFERRED for the families that still export no send data (announcer, UI, the shipped
  // stems, the engine buses' own wet flag aside): they are dry by this rule, not by their chains.
  if (reverbDb === undefined) return 0
  const g = 10 ** (reverbDb / 20)
  return g < 1e-4 ? 0 : g
}
/** How long a new environment must hold the listener before the reverb switches (doorways). */
export const REVERB_SWITCH_HOLD_S = 0.3
/** The switch: send into the old convolver down and into the new one up over this many seconds. */
export const REVERB_CROSSFADE_S = 0.5

/** A room's return gain into the reverb return bus: 10^(`reverbReturnDb` / 20), live and export. */
export function reverbWetGain(r: { wetDb: number; returnDb?: number }): number {
  return 10 ** (reverbReturnDb(r) / 20)
}

/** The room switch state: the room the send feeds, and a new one waiting out its hold. */
export interface ReverbSwitch {
  target: string
  candidate: string | null
  candidateSince: number
}

/**
 * stepReverbSwitch — the room switch at `nowS` with the listener's room `want`, for the page
 * (`ZoneReverbPlayer.setListener`) and the export (`reverbMix.planReverbRooms`): a new room must
 * hold the listener for `REVERB_SWITCH_HOLD_S` before it becomes the target (doorways). Mutates
 * `s`; true when the target just changed (the caller crossfades over `REVERB_CROSSFADE_S`).
 */
export function stepReverbSwitch(s: ReverbSwitch, want: string, nowS: number): boolean {
  if (want === s.target) {
    s.candidate = null
    return false
  }
  if (want !== s.candidate) {
    s.candidate = want
    s.candidateSince = nowS
  }
  if (nowS - s.candidateSince < REVERB_SWITCH_HOLD_S) return false
  s.target = want
  s.candidate = null
  return true
}

/** What the reverb needs of the audio player: a context, the send to listen on, the bus to return into. */
export interface ReverbBus {
  ctx: Pick<BaseAudioContext, 'currentTime' | 'createGain' | 'createConvolver' | 'decodeAudioData'>
  send: AudioNode
  out: AudioNode
}

interface Room {
  input: GainNode
  conv: ConvolverNode
  wet: GainNode
}

/**
 * ZoneReverbPlayer — follows the listener from environment to environment. A layout without
 * reverbs, or a response file that fails, leaves that room dry; nothing starts after `dispose`.
 */
export class ZoneReverbPlayer {
  private readonly bus: ReverbBus
  private readonly fileUrl: (file: string) => string
  private readonly fetcher: (url: string) => Promise<Response>
  private prepared: PreparedAmbience | null = null
  private readonly rooms = new Map<string, Room>()
  private readonly sw: ReverbSwitch = { target: '', candidate: null, candidateSince: 0 }
  private disposed = false

  constructor(bus: ReverbBus, fileUrl: (file: string) => string, fetcher: (url: string) => Promise<Response> = (u) => fetch(u)) {
    this.bus = bus
    this.fileUrl = fileUrl
    this.fetcher = fetcher
  }

  /** setLayout takes the match's layout (once, from the beds' load) and loads every response. */
  setLayout(layout: AmbienceLayout): void {
    if (this.disposed || !layout.reverbs) return
    this.prepared = prepareReverbZones(layout)
    this.sw.target = this.prepared.fallback
    for (const [id, r] of Object.entries(layout.reverbs)) void this.loadRoom(id, r.file, reverbWetGain(r))
  }

  /** setListener tells where the listener stands (or that there is none); cheap every frame. */
  setListener(pos: SoundListener | null): void {
    if (this.disposed || !this.prepared) return
    const from = this.sw.target
    if (!stepReverbSwitch(this.sw, ambienceLoopAt(this.prepared, pos), this.bus.ctx.currentTime)) return
    this.ramp(from, 0)
    this.ramp(this.sw.target, 1)
  }

  /** The room the listener is in now ('' when dry); for tests and the HUD's diagnostics. */
  current(): string {
    return this.sw.target
  }

  /** dispose unhooks every room for good (unmount, another match). */
  dispose(): void {
    this.disposed = true
    for (const room of this.rooms.values()) {
      room.input.disconnect()
      room.conv.disconnect()
      room.wet.disconnect()
    }
    this.rooms.clear()
  }

  private async loadRoom(id: string, file: string, wetGain: number): Promise<void> {
    try {
      const res = await this.fetcher(this.fileUrl(file))
      if (!res.ok) return // a missing response leaves the room dry
      const buf = await this.bus.ctx.decodeAudioData(await res.arrayBuffer())
      if (this.disposed) return
      const { ctx, send, out } = this.bus
      const input = ctx.createGain()
      input.gain.value = 0
      const conv = ctx.createConvolver()
      conv.normalize = false
      conv.buffer = buf
      const wet = ctx.createGain()
      wet.gain.value = wetGain
      send.connect(input)
      input.connect(conv)
      conv.connect(wet)
      wet.connect(out)
      this.rooms.set(id, { input, conv, wet })
      if (id === this.sw.target) this.ramp(id, 1)
    } catch (err) {
      console.warn('replay 3D: zone reverb unavailable, dry:', id, err)
    }
  }

  private ramp(id: string, to: number): void {
    const room = this.rooms.get(id)
    if (!room) return
    const t0 = this.bus.ctx.currentTime
    const g = room.input.gain
    g.cancelScheduledValues(t0)
    g.setValueAtTime(g.value, t0)
    g.linearRampToValueAtTime(to, t0 + REVERB_CROSSFADE_S)
  }
}
