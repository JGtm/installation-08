// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * healthSound.ts — THE FOLLOWED SPARTAN'S HEALTH COMING BACK, as a pure function of the frame. The
 * page (`shieldSoundPlayer.ts`) and the export (`shieldMix.ts`) play it beside the shield's alarms.
 *
 * WHAT THE GAME PLAYS (`lsnd 724ece5a`, events `play_` and `stop_006_cfx_un_spartan_health_recharge`
 * of the Spartan bank, extracted by `internal/uisounds`): while the health recharges, a short attack
 * and a 0.66 s layer looping forever, its pitch following the health (`player_health`); when the
 * recharge ends, full or cut by a hit, the layer stops and two tails play.
 *
 * WHEN: the health's own samples. It starts back about 5 s after the last hit, with the shield, and
 * climbs in 0.6 to 1 s (measured on 12 films: 268 returns).
 *
 * THE LEVELS ARE THE BANK'S: the layer is far below the shield's rise, in the game too.
 *
 * The game has a third health alarm, for low health: its events are in the bank with no audio.
 */

/** One return of the health: from the sample it first climbs at to its last, and the samples between. */
export interface HealthRise {
  from: number
  to: number
  t: readonly number[]
  v: readonly number[]
}

/** The extracted files (`internal/uisounds.Sounds`). */
export const HEALTH_SOUND = {
  start: 'health_recharge_start',
  loop: 'health_recharge_loop',
  tail: 'health_recharge_tail',
  tailLayer: 'health_recharge_tail_layer',
} as const

export const HEALTH_SOUND_STEMS: readonly string[] = Object.values(HEALTH_SOUND)

/** Each file's level in dB: its node's volume and make-up gain and its parents', from the bank. */
export const HEALTH_SOUND_DB: Readonly<Record<string, number>> = {
  [HEALTH_SOUND.start]: -19,
  [HEALTH_SOUND.loop]: -34,
  [HEALTH_SOUND.tail]: -17,
  [HEALTH_SOUND.tailLayer]: -18,
}

/** The linear gain of a health file. */
export const healthSoundGain = (stem: string): number => 10 ** ((HEALTH_SOUND_DB[stem] ?? 0) / 20)

/** The layer's pitch in cents: its own 1060, and `player_health` from -779 at 0 to 979 at 2. */
const PITCH_CENTS = 1060 - 779
const PITCH_CENTS_PER_HEALTH = (979 + 779) / 2

/** The layer's playback rate at a health (0..1). */
export const healthLoopRate = (health: number): number => 2 ** ((PITCH_CENTS + PITCH_CENTS_PER_HEALTH * health) / 1200)

/** A return whose next step is later than this has ended (the film sends its steps every few frames). */
const RISE_GAP_MS = 500

/**
 * healthRisesOf: the returns of one life's health. A return goes on while the samples climb, a
 * repeated value included; a drop ends it at the hit, and a last step (full, or the film's end)
 * ends it there. A single step is no return: it is a jump across a hole in the film.
 */
export function healthRisesOf(points: readonly { t: number; hp?: number }[], frameMs: number): HealthRise[] {
  const out: HealthRise[] = []
  const gap = RISE_GAP_MS / Math.max(1, frameMs)
  let cur: { t: number[]; v: number[] } | null = null
  let prev: number | undefined
  const end = (to?: number) => {
    if (cur && cur.t.length > 1) out.push({ from: cur.t[0], to: to ?? cur.t[cur.t.length - 1], t: cur.t, v: cur.v })
    cur = null
  }
  for (const { t, hp } of points) {
    if (hp === undefined) continue
    const late: boolean = cur !== null && t - cur.t[cur.t.length - 1] > gap
    if (late) end()
    if (prev !== undefined && hp > prev) {
      if (!cur) cur = { t: [], v: [] }
      cur.t.push(t)
      cur.v.push(hp)
    } else if (prev !== undefined && hp < prev) end(t)
    prev = hp
  }
  end()
  return out
}

/** The return that sounds at a frame, or null. */
export function healthRiseAt(rises: readonly HealthRise[], frame: number): HealthRise | null {
  return rises.find((r) => frame >= r.from && frame < r.to) ?? null
}

/** The health of a return at a frame, between its samples. */
export function healthAt(rise: HealthRise, frame: number): number {
  const { t, v } = rise
  let i = 0
  while (i + 1 < t.length && t[i + 1] <= frame) i++
  if (i + 1 >= t.length) return v[i]
  const k = Math.min(1, Math.max(0, (frame - t[i]) / (t[i + 1] - t[i])))
  return v[i] + (v[i + 1] - v[i]) * k
}

/** The attack where a return starts, the tails where it ends. */
export interface HealthCue {
  kind: 'healthStart' | 'healthEnd'
  frame: number
}

/** healthCuesBetween: the starts and ends of the returns in (fromFrame, toFrame], in order. */
export function healthCuesBetween(rises: readonly HealthRise[], fromFrame: number, toFrame: number): HealthCue[] {
  return rises
    .flatMap((r): HealthCue[] => [{ kind: 'healthStart', frame: r.from }, { kind: 'healthEnd', frame: r.to }])
    .filter((c) => c.frame > fromFrame && c.frame <= toFrame)
}

/** The files a cue plays. */
export const healthCueStems = (cue: HealthCue): readonly string[] =>
  cue.kind === 'healthStart' ? [HEALTH_SOUND.start] : [HEALTH_SOUND.tail, HEALTH_SOUND.tailLayer]