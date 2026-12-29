// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * announcerMatchCalls.ts — THE CALLS ABOUT THE MATCH ITSELF: the mode's name at kickoff, the
 * remaining-time warnings, overtime, and what the mode's own script calls (`announcerModeCalls.ts`:
 * the lead, halfway and nearing victory, the ball, the hill, the rounds). Pure; `announcerCalls`
 * merges them with the medal, objective and round-end calls.
 *
 * THE CLOCK IS THE HUD'S. The remaining time is the regulation time minus the time since the
 * kickoff (`hudClock` over `displayClockMs`): a warning "N left" falls at kickoff + limit - N,
 * and overtime at kickoff + limit. Without a known limit or a play window, no time call: the
 * replay never guesses a clock.
 *
 * ROUND MODES HAVE NO TIME WARNING HERE. The regulation time the match context gives is the
 * variant's; a round mode's clock restarts each round, and the film does not say each round's
 * limit. Warning on the whole-match clock would call "one minute" at the wrong moment. A bonus round
 * (Capture the Flag's overtime) is no such round: the regulation before it is warned as usual, and
 * "overtime" is said where the bonus round's clock is set.
 *
 * THE WARNINGS ARE EXACTLY THE GAME'S: five minutes, two minutes, one minute, 30 seconds and
 * 10 seconds (the announcer's lines `5minutes` ... `10seconds`), each only when the limit is
 * longer than it.
 *
 * THE LEAD is the mode script's business: Slayer, Oddball and Strongholds call it, each by its own rule,
 * and Capture the Flag and King of the Hill never do. A mode whose script was not read keeps the plain
 * rule here (`lostLeadCalls`): the lead passes from the followed player's team to another, through ties
 * included (`leaderStates`, the repository's one "who leads" reading).
 */
import { campCountOf, leaderStates, scoreTimelineOf } from '@/lib/replay/scoreTimeline'
import { frameToMs } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import type { AnnouncerCall } from './announcerSound'
import { roundOpenings } from '../model/roundsLogic'
import { modeCalls } from './announcerModeCalls'
import { roundOverTimes } from './roundOverSound'

/** The remaining-time warnings the game's announcer has, in seconds. */
export const TIME_WARNINGS_S = [300, 120, 60, 30, 10] as const

/** What the match context says of the match: its mode, its clock, whether it went to overtime. */
export interface AnnouncerMatch {
  /** The mode's spoken name (`spokenModeName` of the declared mode); `null` = undeclared, no mode call. */
  mode: string | null
  timeLimitMs: number | null
  /** The gameplay window on the replay axis (`replayWindow`); `null` = not established. */
  playWindow: { startMs: number; endMs: number } | null
  overtime: boolean
  /** The score that wins the match (a round, in a round mode), as the variant declares it. */
  scoreToWin?: number | null
}

/**
 * spokenModeName — the name the announcer says for the mode the match DECLARES (the context's
 * `declared_mode`, never its display label): the declared mode itself, except King of the Hill,
 * declared "koth" and said by its full name (`kingofthehillintro`). `null` when undeclared.
 */
export function spokenModeName(declared: string | null | undefined): string | null {
  if (!declared) return null
  return declared === 'koth' ? 'king of the hill' : declared
}

/** The call key of a mode's name. */
export function modeCallKey(mode: string): string {
  return `mode.${mode.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`
}

/** The mode's name, at kickoff. */
function modeCall(match: AnnouncerMatch): AnnouncerCall[] {
  if (!match.mode || !modeCallKey(match.mode).slice('mode.'.length)) return []
  return [{ ms: match.playWindow?.startMs ?? 0, key: modeCallKey(match.mode), cls: 'match' }]
}

/** The remaining-time warnings and the overtime call (rules in the header). */
function clockCalls(doc: ReplayDocumentReady, match: AnnouncerMatch): AnnouncerCall[] {
  const { timeLimitMs, playWindow } = match
  const bonus = roundOpenings(doc.roundClock).filter((o) => o.bonus)
  if (timeLimitMs == null || timeLimitMs <= 0 || !playWindow || roundOverTimes(doc).length > bonus.length) return []
  const out: AnnouncerCall[] = []
  for (const s of TIME_WARNINGS_S) {
    const ms = playWindow.startMs + timeLimitMs - s * 1000
    if (timeLimitMs > s * 1000 && ms <= playWindow.endMs) out.push({ ms, key: `time.${s}`, cls: 'match' })
  }
  const regulationEnd = playWindow.startMs + timeLimitMs
  if (bonus.length > 0) out.push({ ms: frameToMs(bonus[0].frame, doc), key: 'overtime', cls: 'match' })
  else if (match.overtime && regulationEnd <= playWindow.endMs) out.push({ ms: regulationEnd, key: 'overtime', cls: 'match' })
  return out
}

/** The moments the lead passes from the ally team to another (rule in the header). */
export function lostLeadCalls(doc: ReplayDocumentReady, allyTeam: number | null): AnnouncerCall[] {
  if (allyTeam == null) return []
  const out: AnnouncerCall[] = []
  let leader: number | null = null
  for (const state of leaderStates(scoreTimelineOf(doc), campCountOf(doc.roster))) {
    if (state.teamId == null) continue
    if (leader === allyTeam && state.teamId !== allyTeam) out.push({ ms: frameToMs(state.frame, doc), key: 'score.lost_lead', cls: 'match' })
    leader = state.teamId
  }
  return out
}

/** announcerMatchCalls — every call about the match itself, for the followed player on `allyTeam`. */
export function announcerMatchCalls(
  doc: ReplayDocumentReady,
  match: AnnouncerMatch | undefined,
  allyTeam: number | null,
  followed: string | null = null,
): AnnouncerCall[] {
  const mode = match?.mode ? modeCallKey(match.mode) : null
  const script = modeCalls({ doc, mode, scoreToWin: match?.scoreToWin ?? scoreTimelineOf(doc)?.targetScore ?? null, allyTeam, followed })
  const own = script ?? lostLeadCalls(doc, allyTeam)
  if (!match) return own
  return [...modeCall(match), ...clockCalls(doc, match), ...own]
}
