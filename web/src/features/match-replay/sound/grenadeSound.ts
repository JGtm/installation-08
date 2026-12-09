// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * grenadeSound.ts — THE TWO SOUNDS OF THE SAME OBJECT: the GESTURE of the throw, and the DETONATION.
 *
 * EXTRACTED FROM `replaySound.ts` ON 2026-08-18 (lot R2-G): this file was born when
 * the explosion stopped being a line of the manifest to become a rule — a dating,
 * a deduplication, and a silence to hold. The general manifest, the categories and
 * the assembly of the track remain with the neighbor; here lives everything specific to the
 * grenade, doctrine included. The guardrail `replaySoundAssets.guard.test.ts` replays the
 * two tables below against the assets folder, like the others.
 *
 * THE EXPLOSION SOUNDS AT EVERY END OF FLIGHT, NO LONGER ONLY ON A KILL — user decision
 * of 2026-08-18, word for word: "whether it kills or not, they explode so the
 * sound must be played". That is the answer to gripe D2 ("the throws are played but I don't get the
 * explosions"), whose cause lot R2-S had measured: the explosion had only ONE source,
 * the thumbnail of a grenade kill — 16 explosions for 343 throws on the three witnesses,
 * and ZERO on 00162144 which nonetheless carries 143. It was not a masking, it was an
 * absence. THE THROWS REMAIN: decision 4 of the R2 plan would have removed them if the explosion
 * covered them more than one time in two — 31.3% measured on the real track, 48.6% on
 * the paired flight endings, below the threshold both ways (test S2, replaySound.test.ts).
 *
 * THE DATING IS THE SCREEN'S, AND THERE IS ONLY ONE: the moment comes from
 * `buildGrenadeRestFx` (grenadeFx.ts), the function that ALREADY places the visual effect of the
 * flight end — the last replicated step of the projectile linked to the throw. Writing a second rule here
 * would make the explosion sound next to its image the day one of the two moved.
 * Assumed consequence, which is heard: this point is the LAST KNOWN POSITION, not an
 * impact — for a frag the replication stops ~1.4 s before the fuse end, and the sound is
 * therefore ahead of the real detonation, exactly like the effect on screen. A grenade
 * whose film links NO projectile only sounds its throw: nothing dates its end.
 *
 * THE DYNAMO SOUNDS, EVEN IF THE SCREEN DOES NOT MAKE IT DETONATE. `restKindOf` gives it a
 * persistent electric sheet rather than a blast, because that is what the weapon does in
 * the game; but the discharge IS HEARD, the pack carries `explosion_dynamo`, it was already sounding on
 * a Dynamo kill, and the 18/08 decision makes no exception of type. The screen and the
 * track say the same thing in two ways.
 *
 * A GRENADE KILL DOES NOT SOUND TWICE. The two sources then speak of the same object:
 * the kill's thumbnail, and the end of flight of the projectile. When they fall within
 * `GRENADE_EXPLOSION_DEDUP_MS` of each other WITH THE SAME TYPE, it is a single detonation
 * heard twice — we keep the KILL and remove the flight end. Why the kill: it is
 * dated by `alignFeed`, the clock that already dates the card flash and the death effect, and
 * it is the sound the user approved on 16/08. The pairing is ONE TO ONE: a kill
 * cancels only ONE flight end, otherwise two grenades of the same type thrown together
 * would both disappear behind a single kill.
 *
 * THE KEPT KILL TAKES THE FLIGHT END'S PLACE (2026-12-07). The kill keeps its time (the reason
 * above), but the feed has no position, and a blast is built from distance bands: each layer
 * plays only inside its own attenuation's range (`layerPlaceOf`, events.json 23). A positionless
 * blast plays every band at once, the close-range crackle included, for every listener. So the
 * paired kill carries the flight end's position (and height when the document has it). A kill
 * with no flight end to pair with is placed at its victim (`buildSoundTimeline`).
 *
 * No React, no Web Audio: pure logic, tested (replaySound.test.ts).
 */
import { buildRestFx } from '../model/shotImpactFx'
import { frameToMs } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import type { GrenadeRestFx } from '../model/grenadeFx'
import { buildLivesBySlot, lifeOfSlotAt } from '../model/livesPosition'
import type { ReplaySoundEvent } from './replaySound'
import { filmMixTrimDb } from './filmMixTrims'

/**
 * THE THROW GESTURE IS NO LONGER A PREMIXED FILE PER RANK. The universal rig clip
 * `any/any/any/any/throw_grenade` is the same for all four grenade types (no grenade `proj` tag
 * carries its own throw/launch sound field — CONFIRMED, `libtool tag <proj> -grep sound` on the
 * Frag shows only `detonation sound`/`submerged detonation sound`), so the throw is one game
 * gesture — the clip's own sound events at their frame offsets — never a per-type stem:
 * `throwGruntEvents` (the voice line) and `throwFoleyEvents` (the armor foley) in
 * `grenadeGruntSound.ts`. `GRENADE_RANK_COUNT` is the only thing a rank still needs to be checked
 * against: whether it is one of the four known types (0 Frag, 1 Plasma, 2 Dynamo, 3 Spike —
 * replay_labels.toml), same table EXPLOSION_SOUND_STEMS below indexes.
 */
export const GRENADE_RANK_COUNT = 4

/** isKnownGrenadeRank — whether a grenade's rank is one of the four known types. */
export function isKnownGrenadeRank(rank: number | undefined): boolean {
  return rank !== undefined && rank >= 0 && rank < GRENADE_RANK_COUNT
}

/**
 * EXPLOSION sound per grenade rank — the type is not established.
 *
 * THE FOUR STEMS ARE ALSO IN `KILL_SPRITE_SOUND_STEMS`, AND THAT IS NOT AN EXTRA COPY:
 * the two tables do not join by the same quantity — this one by the RANK that
 * the film publishes with the throw (what was THROWN), the other by the THUMBNAIL that the backend
 * publishes with the kill (what KILLED). Merging them would require translating one into the other at
 * every read, while nothing guarantees that the two chains will keep the same order.
 * The guardrail `replaySoundAssets.guard.test.ts` replays precisely this equality (rank N
 * <-> killfeed-46+N): the day one moved, the other would become wrong IN SILENCE.
 */
export const EXPLOSION_SOUND_STEMS: readonly string[] = [
  'explosion_frag',
  'explosion_plasma',
  'explosion_dynamo',
  'explosion_spike',
]

/**
 * Gap below which a flight-end explosion and a grenade kill OF THE SAME TYPE are
 * the same detonation heard twice (deduplication, decision of 2026-08-18).
 *
 * 0.3 s is the window of DECISION 4 of the R2 plan, the one already serving to judge whether a
 * throw was masking its explosion: placing a second one for the same question would make two
 * thresholds to hold. It is wide compared to the measured gap between the two clocks (the feed is
 * re-aligned to ±150 ms of its median, cf. KILL_MATCH_TOL_MS) and short compared to the delay that
 * separates two grenades from the same player.
 */
export const GRENADE_EXPLOSION_DEDUP_MS = 300


/**
 * grenadeSoundEvents — the EXPLOSION of each flight end, on the frame that `buildGrenadeRestFx`
 * has already computed for the screen. THE THROW'S GESTURE no longer comes from here: it is the
 * universal rig clip's own sound events, played by `throwGruntEvents`/`throwFoleyEvents`
 * (`grenadeGruntSound.ts`) — see `isKnownGrenadeRank`'s header above.
 *
 * `killExplosions` carries the explosions THAT THE KILLS HAVE ALREADY SCHEDULED, in the order in which
 * they were scheduled. A flight end that falls on one of them — same type, less than
 * `GRENADE_EXPLOSION_DEDUP_MS` of gap — is the same detonation: we remove it, and we MARK
 * the kill as consumed so it does not cancel a second one.
 */
export function grenadeSoundEvents(
  doc: ReplayDocumentReady,
  killExplosions: readonly ReplaySoundEvent[],
  // The explosion always keeps its place regardless of who is followed (it lands away from the
  // thrower, never "inside" him); only the fuse whine's event depends on it (`grenadeFuseEvent`).
  followed: string | null = null,
): ReplaySoundEvent[] {
  const out: ReplaySoundEvent[] = []
  const consommes = new Set<number>()
  const throwerOf = followed !== null ? throwerXuidOf(doc) : () => undefined
  for (const fx of buildRestFx(doc)) {
    // A shot projectile (`tint` set) sounds through its WEAPON, a grenade through its rank: never the
    // sound of one for the other.
    const stem = fx.tint === undefined ? EXPLOSION_SOUND_STEMS[fx.rank] : fx.impactStem
    if (!stem) continue
    const ms = frameToMs(fx.frame, doc)
    const at = blastPlaceOf(doc, fx)
    const jumeau = killExplosions.findIndex(
      (k, i) =>
        !consommes.has(i) &&
        k.stem === stem &&
        Math.abs(k.ms - ms) < GRENADE_EXPLOSION_DEDUP_MS,
    )
    if (jumeau >= 0) {
      consommes.add(jumeau)
      // The kill's event is already on the track (`buildSoundTimeline`): it keeps its time and
      // takes this flight end's place, the detonation's own position (header above).
      killExplosions[jumeau].at = at
    } else out.push({ ms, stem, at })
    // The bounces of a thrown grenade's flight, before its end (a shot projectile has none here),
    // and its fuse sound up to the detonation.
    if (fx.tint === undefined) {
      out.push(...grenadeBounceEvents(doc, fx))
      const own = followed !== null && throwerOf(fx) === followed
      const fuse = grenadeFuseEvent(doc, fx, ms, at, own)
      if (fuse) out.push(fuse)
    }
  }
  return out
}

/**
 * throwerXuidOf — the xuid of the player who threw a flight end's grenade (`detonation/projectile/<i>`
 * or `detonation/grenade/<i>`), from the throw's film slot and that slot's life at the throw, as
 * `grenadeThrows` does. A dispenser's grenade (`detonation/item/<i>`) has no thrower.
 */
function throwerXuidOf(doc: ReplayDocumentReady): (fx: GrenadeRestFx) => string | undefined {
  const lives = buildLivesBySlot(doc.tracks)
  const xuidOf = (g: ReplayDocumentReady['grenades'][number] | undefined) =>
    g ? lifeOfSlotAt(lives, g.slot, g.t)?.xuid : undefined
  return (fx) => {
    const m = /^detonation\/(projectile|grenade)\/(\d+)$/.exec(fx.id ?? '')
    if (!m) return undefined
    const i = Number(m[2])
    return xuidOf(m[1] === 'grenade' ? doc.grenades[i] : doc.grenades.find((g) => g.proj === i))
  }
}

/**
 * FUSE sound per grenade rank (events.json 25): the proj's "detonation started" effect's start sound
 * (`internal/eventsounds`, the fuse_plasma comment). Only the Plasma's proj names that effect; the
 * Frag, Dynamo and Spike have none, so they have no fuse sound. Same rank order as EXPLOSION_SOUND_STEMS.
 */
export const FUSE_SOUND_STEMS: readonly (string | undefined)[] = [undefined, 'fuse_plasma', undefined, undefined]

/**
 * The same effect's "SFX Player Event Name" (events.json 26, `fuse_plasma_player`): another pool of
 * takes, authored 5 dB over the world event at the master. The followed player's own grenade plays it,
 * everyone else's the world event, as the throw foley does (`throwFoleyEvents`). INFERRED: the
 * player event is the thrower's own (test.57: our world whine was 7-10 dB under the game's for the
 * followed player's own Plasma, and a falling sweep where the game's rises).
 */
export const FUSE_PLAYER_SOUND_STEMS: readonly (string | undefined)[] = [undefined, 'fuse_plasma_player', undefined, undefined]

/**
 * The detonation timer per grenade rank, in ms: the proj's "timer" bounds (+0x71c), the time from the
 * timer's start (where the game plays the "detonation started" effect) to the detonation. The Plasma's
 * is [0.9, 0.95] s (proj 6071a622, CONFIRMED libtool); the drawn value is not in the film, so the
 * midpoint is taken (at most 25 ms off). Ranks without a fuse sound carry none.
 */
export const FUSE_TIMER_MS: readonly (number | undefined)[] = [undefined, 925, undefined, undefined]

/** The fade of the fuse sound at the detonation: the game stops it there, at an instant. */
export const FUSE_CUT_FADE_MS = 20

/**
 * grenadeFuseEvent — the fuse sound of a grenade: it starts when its detonation timer starts, the
 * timer's length before the detonation (`detoMs`), and is cut there (its takes, 1.6-1.9 s, outlast the
 * timer) with a short fade. It plays at the grenade's place at its start: the flight's sample at that
 * time (where it rests), else the blast's place. A flight that begins after the timer's start (the
 * film's first sample is later) starts the sound at its first sample.
 */
function grenadeFuseEvent(
  doc: ReplayDocumentReady,
  fx: GrenadeRestFx,
  detoMs: number,
  blastAt: { x: number; y: number; z?: number },
  own = false,
): ReplaySoundEvent | undefined {
  // The player event keeps the grenade's place: it is the same emitter, heard by its thrower.
  const stem = (own ? FUSE_PLAYER_SOUND_STEMS[fx.rank] : undefined) ?? FUSE_SOUND_STEMS[fx.rank]
  const timer = FUSE_TIMER_MS[fx.rank]
  if (!stem || timer === undefined) return undefined
  let startMs = detoMs - timer
  let at: { x: number; y: number; z?: number } = blastAt
  const m = /^detonation\/projectile\/(\d+)$/.exec(fx.id ?? '')
  const flight = m ? doc.projectiles[Number(m[1])]?.fullRate : undefined
  if (flight && flight.t.length) {
    const frameMs = frameToMs(1, doc)
    startMs = Math.max(startMs, flight.t[0] * frameMs)
    let k = 0
    while (k + 1 < flight.t.length && flight.t[k + 1] * frameMs <= startMs) k++
    at = { x: flight.x[k], y: flight.y[k], z: flight.z[k] }
  }
  const cutMs = detoMs - startMs
  if (cutMs <= 0) return undefined
  return { ms: startMs, stem, at, cutMs, cutFadeMs: FUSE_CUT_FADE_MS }
}

/**
 * BOUNCE sound per grenade rank (events.json 24): each grenade proj's own material effects table,
 * default material, block 19 (`internal/eventsounds`, the stems' comment). Same rank order as
 * EXPLOSION_SOUND_STEMS.
 */
export const BOUNCE_SOUND_STEMS: readonly string[] = ['bounce_frag', 'bounce_plasma', 'bounce_dynamo', 'bounce_spike']

/**
 * The bounce rule's thresholds, INFERRED (no bounce event in the film; derived from the flight's own
 * sampling). The full-rate flight is sampled at ~60 Hz (16-17 ms steps) and quantized to 1 cm
 * (centi-units), so a projectile at rest jitters by 1 cm per sample. A bounce is a local minimum of
 * height that the flight FELL into by at least `BOUNCE_MIN_FALL` over the two samples before it
 * (3 cm: above two samples of rest jitter) and climbs out of on the next sample. Only vertical
 * reversals count: a wall glance that keeps the height is not detected.
 */
export const BOUNCE_MIN_FALL = 0.03
/** Two bounces closer than this are one contact read twice (INFERRED, ~6 samples at 60 Hz). */
export const BOUNCE_MIN_GAP_MS = 100

/** One bounce of a flight: its film time and where it touched. */
export interface FlightBounce {
  ms: number
  x: number
  y: number
  z: number
}

/**
 * flightBounces — the bounces of a full-rate flight (`t` in fractional frames, x/y/z world units),
 * by the rule above. `endFrame` (the detonation) bounds it: nothing at or after it.
 */
export function flightBounces(
  flight: { t: readonly number[]; x: readonly number[]; y: readonly number[]; z: readonly number[] },
  frameIntervalMs: number,
  endFrame = Infinity,
): FlightBounce[] {
  const out: FlightBounce[] = []
  const { t, x, y, z } = flight
  for (let k = 2; k + 1 < z.length; k++) {
    if (t[k] >= endFrame) break
    const localMin = z[k] <= z[k - 1] && z[k] < z[k + 1]
    if (!localMin || z[k] - z[k - 2] > -BOUNCE_MIN_FALL) continue
    const ms = t[k] * frameIntervalMs
    if (out.length && ms - out[out.length - 1].ms < BOUNCE_MIN_GAP_MS) continue
    out.push({ ms, x: x[k], y: y[k], z: z[k] })
  }
  return out
}

/**
 * grenadeBounceEvents — the bounce sounds of the projectile a grenade flight end belongs to: a
 * world sound at each bounce's place and height, its stem by the grenade's rank. Needs the flight
 * at the film's rate (`fullRate`): the 30 Hz grid points are too sparse to place a contact. One
 * bounce sound per contact (block 19); the impact-speed pick between blocks 19/24/25 is not made
 * (on the Frag and the Spike they are the same node; the impulse_scale RTPC is not applied).
 */
function grenadeBounceEvents(doc: ReplayDocumentReady, fx: GrenadeRestFx): ReplaySoundEvent[] {
  const stem = BOUNCE_SOUND_STEMS[fx.rank]
  const m = /^detonation\/projectile\/(\d+)$/.exec(fx.id ?? '')
  const pr = m ? doc.projectiles[Number(m[1])] : undefined
  if (!stem || !pr?.fullRate) return []
  const end = typeof pr.detoT === 'number' ? pr.detoT : Infinity
  // A by-ear mix trim, NOT game data (`filmMixTrims.ts`): stands in for the undecoded impact scaling.
  const trimDb = filmMixTrimDb({ at: 'event', stem })
  return flightBounces(pr.fullRate, frameToMs(1, doc), end).map((b) => ({
    ms: b.ms,
    stem,
    at: { x: b.x, y: b.y, z: b.z },
    ...(trimDb !== 0 ? { gainDb: trimDb } : {}),
  }))
}

/**
 * blastPlaceOf — where a flight end's explosion sounds: its published position, with its height
 * when the document has one. A throw's own `deto` and a dispenser grenade's carry `z` (`fx.z`). A
 * projectile's detonation publishes only `detoX/detoY`; when that is the named fallback
 * (`detoLue` false) the position IS the flight's last point, whose height is that point's `z`.
 * A READ detonation message publishes no height, so it stays flat (no height guessed).
 */
function blastPlaceOf(doc: ReplayDocumentReady, fx: GrenadeRestFx): { x: number; y: number; z?: number } {
  if (fx.z !== undefined) return { x: fx.x, y: fx.y, z: fx.z }
  const m = /^detonation\/projectile\/(\d+)$/.exec(fx.id ?? '')
  const pr = m ? doc.projectiles[Number(m[1])] : undefined
  const z = pr && !pr.detoLue ? pr.z?.[pr.z.length - 1] : undefined
  return typeof z === 'number' ? { x: fx.x, y: fx.y, z } : { x: fx.x, y: fx.y }
}
