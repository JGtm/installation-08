// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * panLaw.ts — HOW A VOICE'S CHANNELS REACH THE STEREO OUTPUT: the game's channel fold and pan law,
 * the one place every voice takes its per-channel L/R gains from (Library
 * `docs/research/wwise-runtime-math.md` sections 5 and 7, CONFIRMED from the exe unless marked).
 *
 * - NON-POSITIONED (2D, direct speaker assignment, `direct2dMatrix`): the fixed table `0x1439d7b20`.
 *   Mono goes 0.7071 to each side, stereo straight through, 4.0 is L = FL + 0.7071 RL,
 *   R = FR + 0.7071 RR. No normalization after the table.
 * - POSITIONED (3D, `positioned3dMatrix`): horizontal VBAP in POWER (`0x1419b978a`). Each input
 *   channel (LFE left out) carries total power 1/n_ch, spread 0 points every channel at the emitter
 *   (INFERRED, `0x1419b7100` not read), then the square root. A mono source dead ahead gets 0.7071
 *   per side, at 90 degrees 1 and 0; an n-channel 3D voice sits 10 log10(n) dB under 2D.
 *   The 3D/2D blend defaults to 100 % 3D (`[part+0x120]`), so a positioned voice is all 3D.
 *
 * WHY WEB AUDIO NEEDS THIS (Web Audio spec, "Channel Up-Mixing and Down-Mixing" and
 * "StereoPannerNode"): a mono source reaching a stereo node with no panner is up-mixed at 1.0 to
 * BOTH channels (+3 dB per side over the game's 0.7071); a StereoPannerNode is equal-power on a
 * mono input (0.7071 at center) but passes a stereo input at full level at center; a quad source
 * down-mixed by the browser is L = 0.5 (L + SL), and a mono or stereo voice summed into a node that
 * also carries a quad voice is up-mixed into quad and then halved on the way down. So every voice
 * leaves its own chain already folded to exactly two channels (`wireVoiceFold`).
 *
 * The voice's level (`gain`), its distance falloff and its sends are not here: only the fold.
 */
import type { SoundPlacement } from './soundSpatial'

/** Per input channel, its amplitude into [left, right]. */
export type ChannelMatrix = ReadonlyArray<readonly [number, number]>

/**
 * The panning rule of a stereo output: Wwise's `ePanningRule`. Halo leaves AkInitSettings' rule at
 * the SDK default, Speakers (INFERRED, wwise-runtime-math.md section 7), and the viewer cannot know
 * whether the listener wears headphones, so it pans for speakers.
 */
export type PanRule = 'speakers' | 'headphones'
export const GAME_PAN_RULE: PanRule = 'speakers'

/** Is this voice positioned (3D) or a direct speaker assignment (2D)? */
export type Positioning = '2d' | '3d'

const H = Math.SQRT1_2

/**
 * Speaker roles in the order Web Audio hands decoded channels over: 1 mono, 2 L R, 4 FL FR RL RR
 * (the quad order `ambienceBed.ts` reads, CONFIRMED by its Origin match), 6 L R C LFE SL SR (the
 * Web Audio spec's 5.1 order; INFERRED for a decoded Vorbis, no 5.1 take is known in the data).
 */
type Role = 'M' | 'L' | 'R' | 'C' | 'LFE' | 'BL' | 'BR'
const ROLES: Readonly<Record<number, readonly Role[]>> = {
  1: ['M'],
  2: ['L', 'R'],
  4: ['L', 'R', 'BL', 'BR'],
  6: ['L', 'R', 'C', 'LFE', 'BL', 'BR'],
}

/** The 2D table's row of a speaker role (exe `0x1439d7b20`, stereo output). */
const ROW_2D: Readonly<Record<Role, readonly [number, number]>> = {
  M: [H, H],
  L: [1, 0],
  R: [0, 1],
  C: [H, H],
  LFE: [0, 0],
  BL: [H, 0],
  BR: [0, H],
}

/** rolesOf — the speaker role of each channel; a count without a known layout keeps its first two as L R and drops the rest. */
function rolesOf(nCh: number): readonly (Role | null)[] {
  const known = ROLES[nCh]
  if (known) return known
  return Array.from({ length: Math.max(1, nCh) }, (_, c) => (c === 0 ? 'L' : c === 1 ? 'R' : null))
}

/** direct2dMatrix — the game's direct speaker assignment of an n-channel take into stereo. */
export function direct2dMatrix(nCh: number): ChannelMatrix {
  return rolesOf(nCh).map((r) => (r ? ROW_2D[r] : [0, 0]))
}

/**
 * The stereo output's panning ring for the speaker rule (CONFIRMED defaults, exe `0x1419b71e0`,
 * `0x1419b5340`): L and R at -/+45 degrees, plus two virtual rear points at -/+112.5 that fold into
 * L and R (the fold INFERRED from the pair builder's entry count). Degrees, positive to the right.
 */
const RING: ReadonlyArray<readonly [number, 0 | 1]> = [
  [-112.5, 0],
  [-45, 0],
  [45, 1],
  [112.5, 1],
]

/**
 * stereoPowerSplit — the power [pL, pR] (sum 1) one point source puts into L and R at `azimuth`
 * (radians, 0 dead ahead, positive to the RIGHT, elevation 0, spread 0).
 * Speakers: VBAP over the ring's adjacent pair whose 2x2 inverse gives both gains >= 0, each
 * speaker taking g^2 / (g1^2 + g2^2) (exe `0x1419b3e70`). Headphones: with x the lateral component,
 * pR = (0.7071 + 0.5 x - 0.2071 x^2)^2, pL = 1 - pR (exe `0x1419b9b31`).
 */
export function stereoPowerSplit(azimuth: number, rule: PanRule = GAME_PAN_RULE): [number, number] {
  const x = Math.sin(azimuth)
  const y = Math.cos(azimuth)
  if (rule === 'headphones') {
    const a = H + 0.5 * x - (H - 0.5) * x * x
    const pR = Math.min(1, Math.max(0, a * a))
    return [1 - pR, pR]
  }
  const out: [number, number] = [0, 0]
  for (let i = 0; i < RING.length; i++) {
    const [a1, s1] = RING[i]
    const [a2, s2] = RING[(i + 1) % RING.length]
    const r1 = (a1 * Math.PI) / 180
    const r2 = (a2 * Math.PI) / 180
    // p = g1 u1 + g2 u2, u = (sin a, cos a): solve the 2x2 system.
    const [u1x, u1y, u2x, u2y] = [Math.sin(r1), Math.cos(r1), Math.sin(r2), Math.cos(r2)]
    const det = u1x * u2y - u2x * u1y
    const g1 = (x * u2y - u2x * y) / det
    const g2 = (u1x * y - x * u1y) / det
    if (g1 < -1e-9 || g2 < -1e-9) continue
    const p = g1 * g1 + g2 * g2
    out[s1] += (g1 * g1) / p
    out[s2] += (g2 * g2) / p
    return out
  }
  return [0.5, 0.5]
}

/**
 * positioned3dMatrix — the game's 3D panner for an n-channel take at `azimuth`: every non-LFE
 * channel points at the emitter (spread 0) and carries power 1/n_ch, split by `stereoPowerSplit`,
 * then the square root (exe `0x1419b97e2`, `0x1419b9d70`).
 */
export function positioned3dMatrix(nCh: number, azimuth: number, rule: PanRule = GAME_PAN_RULE): ChannelMatrix {
  const roles = rolesOf(nCh)
  const live = roles.filter((r) => r !== 'LFE' && r !== null).length || 1
  const [pL, pR] = stereoPowerSplit(azimuth, rule)
  const row: [number, number] = [Math.sqrt(pL / live), Math.sqrt(pR / live)]
  return roles.map((r) => (r === 'LFE' || r === null ? [0, 0] : row))
}

/** azimuthOf — a placement's bearing (radians, 0 ahead, positive right) from its lateral `pan` and forward `ahead`. */
export function azimuthOf(place: Pick<SoundPlacement, 'pan' | 'ahead'>): number {
  const x = Math.max(-1, Math.min(1, place.pan))
  const y = place.ahead ?? Math.sqrt(1 - x * x)
  return Math.atan2(x, y)
}

/**
 * A take's chain positioning (footstep manifest 25, `wwise.Bank.PositioningOf`: the nearest node
 * with the positioning override, else the root): its 3D spatialization, its 2D panner and pan.
 */
export interface ChainPositioning {
  spatial: 'none' | 'position' | 'position_orientation' | string
  panner: 'direct' | 'balance_fade' | 'steering' | string
  /** PAN_LR, -100..100 (0 when the node sets none). */
  panLR?: number
  panFR?: number
  /** The 3D/2D blend percent, when the node sets one (not applied). */
  blend?: number
}

/**
 * positioningOf — a voice whose chain says 3D (spatialization position or position+orientation) is
 * 3D, the followed player's own sounds included (placed at the listener); a voice WITH a place in
 * the world is 3D; any other is 2D. Without a chain positioning (a manifest that does not export
 * it), a voice without a place is 2D, as before.
 */
export function positioningOf(place: SoundPlacement | undefined, chain?: ChainPositioning): Positioning {
  if (place) return '3d'
  return chain && chain.spatial !== 'none' ? '3d' : '2d'
}

/**
 * balanceFadeMatrix — the game's 2D balance-fade panner for a STEREO take into stereo (CONFIRMED,
 * the Library's wwise-runtime-math.md section 8): x = clamp(0.5 + 0.005 PAN_LR, 0, 1),
 * gL = sqrt(1 - x), gR = sqrt(x), each channel on its own side. PAN_FR does nothing without rear
 * speakers and CenterPCT is not used for a multichannel input. The Bandit's 2774363f (PAN_LR 0):
 * 0.70711 per channel, -3.01 dB against the direct table's 1.0.
 */
export function balanceFadeMatrix(panLR: number): ChannelMatrix {
  const x = Math.min(1, Math.max(0, 0.5 + 0.005 * panLR))
  return [
    [Math.sqrt(1 - x), 0],
    [0, Math.sqrt(x)],
  ]
}

/**
 * voiceMatrix — the fold of an n-channel voice: 3D at its placement's bearing; a 3D chain without a
 * place (an own first-person sound on a 3D chain, e.g. the S7 fire leaf 02505c4d; the S7's and the
 * Bandit's MAIN takes are 2D balance-fade, sound 0544ff43 / 0e1f2b1a under 2774363f) at zero distance, which the game pans dead ahead (CONFIRMED: the
 * rotation falls back to identity, no spread forcing, dry attenuation 1.0, so a stereo take gives
 * L = R = 0.5 (L + R)); a 2D balance-fade chain on a stereo take by `balanceFadeMatrix`; else the
 * 2D direct table.
 * TODO: the game may offset the first-person emitter by a weapon marker, which would pan it by that direction (OPEN).
 * TODO: balance-fade on a MONO take is OPEN at the Library; it keeps the direct table's mono row.
 */
export function voiceMatrix(nCh: number, place: SoundPlacement | undefined, rule: PanRule = GAME_PAN_RULE, chain?: ChainPositioning): ChannelMatrix {
  if (positioningOf(place, chain) === '3d') return positioned3dMatrix(nCh, place ? azimuthOf(place) : 0, rule)
  if (chain?.panner === 'balance_fade' && nCh === 2) return balanceFadeMatrix(chain.panLR ?? 0)
  return direct2dMatrix(nCh)
}

/**
 * How a matrix is built from Web Audio nodes, with as few as it takes:
 * - `direct`: stereo identity, no node;
 * - `pan`: every live channel has the same row [a, b] (a 3D voice, or mono 2D): the live channels
 *   are summed at `sumGain` = sqrt(a^2 + b^2) and a StereoPannerNode on that mono sum gives
 *   cos/sin of (pan + 1) pi / 4 (the spec's mono equal-power law), so `pan` = 4 atan2(b, a) / pi - 1;
 * - `mix`: anything else (2D quad): a splitter, a gain per nonzero entry, a merger.
 */
export type FoldRoute =
  | { kind: 'direct' }
  | { kind: 'pan'; channels: number[]; sumGain: number; pan: number }
  | { kind: 'mix'; rows: ChannelMatrix }

const EPS = 1e-9

export function foldRoute(m: ChannelMatrix): FoldRoute {
  if (m.length === 2 && Math.abs(m[0][0] - 1) < EPS && Math.abs(m[0][1]) < EPS && Math.abs(m[1][0]) < EPS && Math.abs(m[1][1] - 1) < EPS) {
    return { kind: 'direct' }
  }
  const channels = m.map((_, c) => c).filter((c) => m[c][0] > EPS || m[c][1] > EPS)
  const [a, b] = channels.length > 0 ? m[channels[0]] : [0, 0]
  if (channels.every((c) => Math.abs(m[c][0] - a) < EPS && Math.abs(m[c][1] - b) < EPS)) {
    return { kind: 'pan', channels, sumGain: Math.hypot(a, b), pan: panOfRow(a, b) }
  }
  return { kind: 'mix', rows: m }
}

/** panOfRow — the StereoPannerNode `pan` whose mono law gives gains proportional to [a, b]. */
export function panOfRow(a: number, b: number): number {
  if (a <= 0 && b <= 0) return 0
  return (4 * Math.atan2(b, a)) / Math.PI - 1
}

/** routeGains — the per-channel [L, R] a route produces, read back from its parameters (the spec's laws). */
export function routeGains(route: FoldRoute, nCh: number): ChannelMatrix {
  if (route.kind === 'direct') return [[1, 0], [0, 1]]
  if (route.kind === 'mix') return route.rows
  const t = ((route.pan + 1) / 2) * (Math.PI / 2)
  const row: [number, number] = [route.sumGain * Math.cos(t), route.sumGain * Math.sin(t)]
  return Array.from({ length: nCh }, (_, c) => (route.channels.includes(c) ? row : [0, 0]))
}

/** What a context needs to build a fold. */
export type FoldContext = Pick<BaseAudioContext, 'createGain' | 'createStereoPanner'> &
  Partial<Pick<BaseAudioContext, 'createChannelSplitter' | 'createChannelMerger'>>

/** A wired fold: its output (two channels), its panner when it has one (to move it), every node it made. */
export interface WiredFold {
  out: AudioNode
  panner: StereoPannerNode | null
  nodes: AudioNode[]
}

/**
 * wireVoiceFold — builds `route` after `input` (an n-channel voice) and returns its stereo output.
 * Made with the voice, like its gain: a mono voice gets one StereoPannerNode (at 0 for 2D or dead
 * ahead), a multichannel 3D voice a splitter, a summing gain and a panner, a 2D quad voice a
 * splitter, two gains and a merger, a stereo 2D voice nothing.
 */
export function wireVoiceFold(ctx: FoldContext, input: AudioNode, nCh: number, route: FoldRoute): WiredFold {
  if (route.kind === 'direct') return { out: input, panner: null, nodes: [] }
  const nodes: AudioNode[] = []
  if (route.kind === 'pan') {
    const panner = ctx.createStereoPanner()
    panner.pan.value = route.pan
    nodes.push(panner)
    if (nCh === 1) {
      if (Math.abs(route.sumGain - 1) < EPS) {
        input.connect(panner)
      } else {
        const g = ctx.createGain()
        g.gain.value = route.sumGain
        input.connect(g)
        g.connect(panner)
        nodes.push(g)
      }
      return { out: panner, panner, nodes }
    }
    const split = ctx.createChannelSplitter!(nCh)
    const sum = ctx.createGain()
    sum.channelCount = 1
    sum.channelCountMode = 'explicit'
    sum.channelInterpretation = 'discrete'
    sum.gain.value = route.sumGain
    input.connect(split)
    for (const c of route.channels) split.connect(sum, c)
    sum.connect(panner)
    nodes.push(split, sum)
    return { out: panner, panner, nodes }
  }
  const split = ctx.createChannelSplitter!(nCh)
  const merge = ctx.createChannelMerger!(2)
  input.connect(split)
  nodes.push(split, merge)
  route.rows.forEach(([l, r], c) => {
    for (const [g, side] of [[l, 0], [r, 1]] as const) {
      if (!(g > EPS)) continue
      if (Math.abs(g - 1) < EPS) {
        split.connect(merge, c, side)
        continue
      }
      const node = ctx.createGain()
      node.channelCount = 1
      node.channelCountMode = 'explicit'
      node.gain.value = g
      split.connect(node, c)
      node.connect(merge, 0, side)
      nodes.push(node)
    }
  })
  return { out: merge, panner: null, nodes }
}

/** channelsOf — a decoded buffer's channel count (1 for a test double that does not carry one). */
export function channelsOf(buf: Pick<AudioBuffer, 'numberOfChannels'> | null | undefined): number {
  return buf?.numberOfChannels || 1
}
