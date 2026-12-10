// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * burstRecordingSound.ts — ONE TAKE PER TRIGGER PULL for the weapons whose fire recording is the
 * whole burst.
 *
 * The game fires the BR75 and the Pulse Carbine with Firing Type 2 (burst), and every take of
 * their fire sound is one COMPLETE burst: the BR75's `snd!:1c21348c` holds 3 hits about 100 ms
 * apart in every take (third-person event `86f01b52`, 18 takes; first-person `9a9449c3`, 38 takes;
 * I08's own `hinf_br75.ogg`), the Pulse Carbine's `snd!:9f811d17` holds 5 bolts per take (Library
 * sound audit `docs/research/i08-sound-audit.md`, item 1, CONFIRMED).
 *
 * The film, though, carries ONE SHOT RECORD PER BULLET (BR: 3 records 2 frames apart per pull,
 * 3,796 such groups across 48 cached films). Playing the take on every record started three whole
 * bursts per pull (up to 9 hits heard, 9 voices against the 8-voice ceiling). So the timeline
 * sounds only the FIRST record of each pull group and keeps the others silent.
 *
 * The Shock Rifle is the same case by another road (2026-12-09): it fires 3 rounds per pull (barrel
 * `+0x38` burst count 3, CONFIRMED by the Library against the films' per-burst mode), recorded about
 * 17 ms apart (one per 60 Hz tick: 8 of 8 pulls on match 205e48d5 are 3 records 16 to 21 ms
 * apart), and its shot is a looping sound (`lsnd` 7da2a96a, `internal/footstepsounds/shots.go`'s
 * `loopShots`) whose Start event plays each layer ONCE (`libtool sound 7da2a96a -tree`: random
 * containers, loop 1, no trigger-rate grain like the automatic rifles'). INFERRED (strong): the game
 * starts that sound once per firing episode, so once per pull. One post per record played the same
 * take three times 17 ms apart: the phasing "doubled" shot heard on 2026-12-09.
 *
 * A pull group, read from the film alone: consecutive records of the SAME shooter (slot) with the
 * SAME weapon, each within `BURST_RECORD_MAX_GAP_FRAMES` of the previous one, at most the weapon's
 * rounds per burst. Another weapon from that shooter, a longer gap, or a full group starts a new
 * pull. Other shooters never merge.
 */

/**
 * Weapon key -> rounds per burst, for the weapons whose fire sound plays once per pull: the two the
 * audit confirmed by their takes, and the Shock Rifle, whose looping shot sound starts once per pull
 * (above). A burst weapon whose recording is one round is absent and keeps one sound per record.
 */
export const WHOLE_BURST_RECORDINGS: Readonly<Record<string, number>> = {
  hinf_br75: 3,
  hinf_pulse_carbine: 5,
  hinf_shock_rifle: 3,
}

/**
 * The widest gap, in film frames, between two records of one pull. The BR75's records are 2 frames
 * apart (audit item 1, CONFIRMED); 4 frames leaves room for one dropped frame while staying under
 * the BR's pull-to-pull period. The Pulse Carbine's record spacing was not measured (INFERRED to
 * fit the same bound); the rounds cap ends a group either way.
 */
export const BURST_RECORD_MAX_GAP_FRAMES = 4

interface ShotRecord {
  readonly t: number
  readonly slot: number
  readonly w?: string
  readonly o?: number
  readonly x?: number
  readonly y?: number
  readonly h?: number
  readonly p?: number
}

/**
 * recordSignature — every field a shot record carries. A record IDENTICAL to its shooter's previous
 * one (same frame, same millisecond, same weapon, place and aim) is the same shot published again,
 * not a second trigger pull: on match 05dfe4e9 (Outlook) a Needler record sits three times at 707.025 s
 * (slot 708, f21425 o3, heading 160.4, pitch -13.8; ledger shot/2394 to 2396), on a weapon whose
 * rounds are 83.3 ms apart (720 RPM, Library weapon sheet). The zero-drop rule keeps every record;
 * the sound plays the shot once.
 */
function recordSignature(s: ShotRecord): string {
  return `${s.t}|${s.o ?? 0}|${s.w}|${s.x}|${s.y}|${s.h}|${s.p}`
}

/**
 * burstFollowerShots — the indexes (into `shots`) of the records that CONTINUE a pull already
 * sounded by its first record. `keyOf` resolves a record's weapon id to its weapon key.
 */
export function burstFollowerShots(
  shots: readonly ShotRecord[],
  keyOf: (w: string | undefined) => string | undefined,
): Set<number> {
  const followers = new Set<number>()
  scanBurstFollowers(shots, keyOf, shots.map((_, i) => i), new Map(), followers)
  return followers
}

/** The open pull of each slot while `scanBurstFollowers` walks the records in time order. */
export type BurstFollowerOpen = Map<number, { w: string | undefined; lastT: number; count: number; rounds: number; sig: string }>

/**
 * scanBurstFollowers — `burstFollowerShots`' walk over the records `indexes` (sorted here by
 * frame, then index), continuing from `open` and adding to `followers`. A live match resumes it on
 * the appended records when none falls before the last frame already walked (`shotSoundEventsLive`).
 */
export function scanBurstFollowers(
  shots: readonly ShotRecord[],
  keyOf: (w: string | undefined) => string | undefined,
  indexes: number[],
  open: BurstFollowerOpen,
  followers: Set<number>,
): void {
  const order = indexes.sort((a, b) => shots[a].t - shots[b].t || a - b)
  for (const i of order) {
    const s = shots[i]
    const sig = recordSignature(s)
    const g = open.get(s.slot)
    // The same record published again (`recordSignature`): silent, and it does not count as a round.
    if (g && g.sig === sig) {
      followers.add(i)
      continue
    }
    const key = keyOf(s.w)
    const rounds = key ? WHOLE_BURST_RECORDINGS[key] : undefined
    if (rounds === undefined) {
      // No pull to continue (rounds 0): the entry only remembers the record for the check above.
      open.set(s.slot, { w: s.w, lastT: s.t, count: 0, rounds: 0, sig })
      continue
    }
    if (g && g.rounds > 0 && g.w === s.w && s.t - g.lastT <= BURST_RECORD_MAX_GAP_FRAMES && g.count < g.rounds) {
      followers.add(i)
      g.lastT = s.t
      g.count++
      g.sig = sig
      continue
    }
    open.set(s.slot, { w: s.w, lastT: s.t, count: 1, rounds, sig })
  }
}
