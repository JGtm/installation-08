// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hitSound.ts — THE SHOOTER'S HIT TICK AND KILL CONFIRM SOUNDS, the followed player's own.
 *
 * THE SOURCE IS THE GAME'S DAMAGE: a weapon's projectile names its impact damage effect, which names
 * its damage effect sounds (`desd`), which name one sound per case; the shooter's "dealt normal hit",
 * "dealt lethal hit" and "dealt lethal weakpoint hit" are extracted per weapon tag into `reloads.json`
 * `hits` (`internal/reloadsounds/hits.go`), each with its start delay (the summed Wwise initial delay
 * of its node chain: the MA40 90 ms for a hit and 100 ms for a kill, the BR75 260 and 150 ms, the same
 * as the infinite-library's Sound Stage picks). The kill media (3a70f021) is one for the whole sandbox,
 * posted with each family's delay.
 *
 * WHEN: a hit is a damage record the followed player dealt to another player (`doc.damages`, the same
 * records the reticle's hit tick reads, `hud3d_logic.prepareHud`); a kill is a kill of the feed he
 * made. The fatal hit sounds the kill, not a tick (the desd's lethal case is posted for it, its normal
 * case for the others): a damage record within one frame of one of his kills plays nothing of its own
 * (the reticle reads the same frame rule, INFERRED). A headshot kill (`facts.headshot`) plays the
 * lethal weakpoint case. The sound starts its delay after the hit, without a place: it is his.
 *
 * WHICH WEAPON: the one in his hand at the hit (`weaponInHand`). A film damage record names no weapon,
 * so a grenade's or a melee's hit sounds the held weapon's case (the same kill media, another delay and
 * tick pool). A hit on a teammate plays the desd's "dealt friendly hit" instead of the tick.
 *
 * A MELEE KILL (kill sprite killfeed-65) is not confirmed here: `replaySound` already posts its
 * `melee_kill` for his own melee kills (`meleeKillIsHeard`), the same kill media 3a70f021 through the
 * BR75's lethal event 78a1363d (snd! 762b789c's only event, `libtool sound 762b789c`) with its delay
 * and level, under the melee filter. Posting the held weapon's kill as well played it twice (with the
 * BR75 in hand, the same event at the same time). The melee damage's own desd is still unread.
 *
 * SHIELD BREAK: a hit of his after which the victim's shield is empty, when it was not just before
 * (the victim's shield samples, `shieldHud`), plays the desd's "dealt shield break" (media 1773138b,
 * heard in four of Jordan's captures). INFERRED: the frame after the hit is read, allowing the
 * shield sample one frame behind the damage; a hit that breaks the shield and kills plays both.
 *
 * CHECKED ON JORDAN'S CAPTURE (2_medium_distance_kills, MA40): the kill media 3a70f021 is in the
 * audio twice, 240 ms after each kill marker's first frame, and the MA40's hit media about 290 to 330
 * ms after each hit tick's first frame. The capture's audio-to-video offset is unknown, so neither
 * gap is used here: the delays are the game's.
 */
import { frameToMs, msToFrames } from '../../../lib/replay/replayLogic'
import { vitalsOfLife } from '../../../lib/replay/replayFullRate'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { buildPlayers, currentLifeOf } from '../../../lib/replay/rosterLogic'
import type { ReplayKill } from '../model/killFeedLogic'
import { weaponInHand } from '../model/weaponInHand'
import { shieldFractionAt, shieldHudTrackOf, type ShieldHudTrack } from '../model/shieldHud'
import { weaponTagOf, type HitLibrary, type HitSound, type WeaponHitSounds } from './reloadManifest'
import { trackIdentity } from './reloadSound'
import { killSound, MELEE_KILL_SOUND_STEM } from './replaySound'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** hitSoundEvents — the followed player's hit ticks and kill confirms, for the weapons the library has them for. */
export function hitSoundEvents(
  doc: ReplayDocumentReady,
  kills: readonly ReplayKill[],
  library: HitLibrary | undefined,
  followed: string | null,
): ReplaySoundEvent[] {
  if (!library || library.size === 0 || followed === null) return []
  const mine = doc.tracks.filter((t) => trackIdentity(doc, t.slot) === followed).map((t) => t.slot)
  if (mine.length === 0) return []
  const frameMs = frameToMs(1, doc) - frameToMs(0, doc)
  const teamOfSlot = new Map<number, number>()
  for (const p of buildPlayers(doc, [])) for (const life of p.lives) if (p.team !== undefined && p.team >= 0) teamOfSlot.set(life.slot, p.team)
  const myKills = kills.filter((k) => k.xuid === followed)
  const out: ReplaySoundEvent[] = []
  const play = (slot: number, ms: number, pick: (w: WeaponHitSounds) => HitSound | undefined) => {
    const held = weaponInHand(doc, slot, Math.floor(msToFrames(ms, doc)))
    const w = held ? library.get(weaponTagOf(held.id) ?? '') : undefined
    const s = w ? pick(w) : undefined
    if (!s || s.stems.length === 0) return
    const e: ReplaySoundEvent = { ms: ms + s.delayMs, stem: s.stems[0], ...(s.bus ? { bus: s.bus } : {}), ...(s.reverbDb !== undefined ? { reverbDb: s.reverbDb } : {}) }
    if (s.stems.length > 1) e.variants = s.stems
    out.push(e)
  }
  for (const k of myKills) {
    // His melee kill's confirm is `replaySound`'s `melee_kill` (the same media, one post only).
    if (killSound(k)?.stem === MELEE_KILL_SOUND_STEM) continue
    const frame = Math.floor(msToFrames(k.replayMs, doc))
    const slot = mine.find((s) => currentLifeOf(doc, s, frame))
    if (slot === undefined) continue
    play(slot, k.replayMs, (w) => (k.headshot ? (w.headshotKill ?? w.kill) : w.kill))
  }
  const mineSet = new Set(mine)
  const broke = shieldBreaker(doc, frameMs)
  for (const d of doc.damages) {
    if (d.by === undefined || !mineSet.has(d.by) || d.by === d.slot) continue
    const by = teamOfSlot.get(d.by), victim = teamOfSlot.get(d.slot)
    const ms = frameToMs(d.t, doc)
    if (by !== undefined && by === victim) {
      play(d.by, ms, (w) => w.friendlyHit)
      continue
    }
    if (broke(d.slot, d.t)) play(d.by, ms, (w) => w.shieldBreak)
    if (myKills.some((k) => Math.abs(k.replayMs - ms) <= frameMs)) continue
    play(d.by, ms, (w) => w.hit)
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/** Below this fill a shield is empty (half a 1/64 step, `shieldHud`'s own EPS). */
const SHIELD_EMPTY = 0.005

/**
 * shieldBreaker: whether a hit at frame `t` on life `slot` emptied its shield: the shield was not
 * empty the frame before and is empty the frame after. A life without shield samples never breaks.
 */
function shieldBreaker(doc: ReplayDocumentReady, frameMs: number): (slot: number, t: number) => boolean {
  const tracks = new Map<number, ShieldHudTrack | null>()
  return (slot, t) => {
    let track = tracks.get(slot)
    if (track === undefined) {
      const life = doc.tracks.find((tr) => tr.slot === slot)
      const pts = life ? vitalsOfLife(life) : []
      track = pts.some((p) => p.sh !== undefined) ? shieldHudTrackOf(pts, frameMs, life?.points[0]?.t, life?.points) : null
      tracks.set(slot, track)
    }
    return track !== null && shieldFractionAt(track, t - 1) > SHIELD_EMPTY && shieldFractionAt(track, t + 1) <= SHIELD_EMPTY
  }
}
