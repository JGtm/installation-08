// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * announcerModeCalls.ts — THE CALLS THE GAME MODE'S OWN SCRIPT MAKES: the lead, halfway and nearing
 * victory, the ball, the hill, the scoring side, the rounds and sudden death. Pure;
 * `announcerMatchCalls` and `announcerCalls` merge them with the others.
 *
 * EVERY CONDITION IS THE SCRIPT'S (the mode parcels and their event tables in the game's variant
 * tags, read 2026-12-28; the calls and who hears them are the Library's `medal-rules.md`, "The
 * announcer"). Each mode has its own rule for the same line, so there is one function per mode, and
 * a mode whose script was not read only keeps the plain lost lead (`lostLeadCalls`).
 *
 * WHAT THE FILM DOES NOT SAY IS WORKED OUT FROM WHAT IT DOES, each with the measurement that allows
 * it: the ball's reset (from the ball's next appearance at home), the hill's opening (from the round
 * clock, parked during the countdown), the rounds a side needs (from the rounds it won).
 *
 * WHO HEARS A LINE is told from the followed side (`allyTeam`): "ours" for that team, "theirs" for the
 * other. Without a known side, or with more than two of them, the lines with a side stay silent.
 */
import { campCountOf, scoreTimelineOf, teamScoreAtFrame, type ReplayScoreTimelineReady } from '@/lib/replay/scoreTimeline'
import { frameToMs, msToFrames } from '../../../lib/replay/replayLogic'
import type { ReplayDocumentReady, ReplayObjectiveObjectReady } from '../../../lib/replay/replayNormalize'
import { hillHoldFill } from '../model/scoreBannerLogic'
import { roundOpenings, roundResults, type RoundResult } from '../model/roundsLogic'
import type { AnnouncerCall, AnnouncerClass } from './announcerSound'
import { ROUND_OVER_CALL } from './roundOverSound'

/** What the mode calls read. */
export interface ModeCallInput {
  doc: ReplayDocumentReady
  /** The mode's call key (`modeCallKey`: `mode.oddball`); `null` = undeclared. */
  mode: string | null
  /** The score that wins (a round in Oddball); `null` = not declared: no halfway or nearing call. */
  scoreToWin: number | null
  /** The followed player's team; `null` = unknown, no line with a side. */
  allyTeam: number | null
  followed: string | null
}

/** Share of the score to win where "nearing victory" is said (`nearingVictoryKillPercentMinimum` and its twins). */
const NEARING = { slayer: 0.8, oddball: 0.8, strongholds: 0.9 } as const
/** Slayer's halfway line needs this score to win (`minScoreToWinForHalfwayToVictory`). */
const SLAYER_HALFWAY_MIN_SCORE = 11
/** Oddball and Strongholds call a lead from this share of the score to win. */
const LEAD_MIN_SHARE = 0.1
/** The hold on a hill where "about to score" is said (`nearingPointScoredThreshold`). */
const HILL_ALMOST = 0.7
/** The countdown before a hill opens, in ms (ranked, and every later hill of the other team versions). */
const HILL_COUNTDOWN_MS = 5_000
/** The longest countdown a hill has, in ms (a first hill outside ranked). */
const HILL_COUNTDOWN_MAX_MS = 16_000
/** The countdown before a ball appears, in ms (`delaySpawn`). */
const BALL_COUNTDOWN_MS = 3_000
/** From a ball's reset to the next one at home, in ms: 1 s, then the countdown. Measured 4.12 to 4.16 s on 34 resets. */
const BALL_RESET_MS = 4_100
/** An untouched ball resets 30 s after its drop, a lost one within 9 s of it (measured): the bound between the two. */
const BALL_IDLE_MS = 20_000
/** The least time between two pickup calls, and between two drop calls, in ms. */
const BALL_SPACING_MS = 3_000
/** A next round's clock set later than this after a clock's zero, in seconds: the round went on past it. */
const SUDDEN_DEATH_MIN_S = 12
/** How near its first place a ball must appear to be at home, in game units. */
const BALL_HOME_RADIUS = 1

/** A call at a document frame. */
function callAt(doc: ReplayDocumentReady, frame: number, key: string, cls: AnnouncerClass, offsetMs = 0): AnnouncerCall {
  return { ms: Math.max(0, frameToMs(frame, doc) + offsetMs), key, cls }
}

/** `<key>.ours` or `<key>.theirs` for a team, or nothing when the side cannot be told. */
function sided(input: ModeCallInput, frame: number, key: string, team: number, cls: AnnouncerClass): AnnouncerCall[] {
  if (input.allyTeam == null) return []
  const ours = team === input.allyTeam
  if (!ours && campCountOf(input.doc.roster) > 2) return []
  return [callAt(input.doc, frame, `${key}.${ours ? 'ours' : 'theirs'}`, cls)]
}

/** The lead changing hands: "gained" to the new leader's side, "lost" to the old one's. */
function leadCalls(input: ModeCallInput, frame: number, gained: number, lost: number | null): AnnouncerCall[] {
  const { doc, allyTeam } = input
  if (allyTeam == null) return []
  if (gained === allyTeam) return [callAt(doc, frame, 'score.gained_lead', 'match')]
  return lost === allyTeam ? [callAt(doc, frame, 'score.lost_lead', 'match')] : []
}

/** One rise of a side's score, with what every side had just before it. */
interface ScoreStep {
  frame: number
  team: number
  before: number
  after: number
  /** The best score among the other sides at that instant. */
  others: number
}

/** scoreSteps — the rises of several sides' series in time order; empty when a side has no number. */
function scoreSteps(series: readonly { teamId?: number | null; points: readonly { t: number; v: number }[] }[]): ScoreStep[] {
  if (series.some((s) => s.teamId == null)) return []
  const all = series.flatMap((s) => s.points.map((p) => ({ team: s.teamId as number, t: p.t, v: p.v }))).sort((a, b) => a.t - b.t)
  const score = new Map<number, number>()
  const out: ScoreStep[] = []
  for (const p of all) {
    const before = score.get(p.team) ?? 0
    score.set(p.team, p.v)
    if (p.v <= before) continue
    let others = 0
    for (const [team, v] of score) if (team !== p.team) others = Math.max(others, v)
    out.push({ frame: p.t, team: p.team, before, after: p.v, others })
  }
  return out
}

const matchSteps = (timeline: ReplayScoreTimelineReady): ScoreStep[] =>
  scoreSteps(timeline.teams.map((t) => ({ teamId: t.teamId, points: t.total })))

/** Reached: a share of the score to win, false without one. */
const reached = (score: number, target: number | null, share: number): boolean => target != null && score >= target * share - 1e-9

/**
 * Slayer: the first kill of the match takes the lead silently, and a side that ties and pulls ahead
 * again never lost it. Halfway is said once, unless a side is already nearing; nearing once.
 */
function slayerCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const target = input.scoreToWin
  const out: AnnouncerCall[] = []
  let leader: number | null = null
  let halfway = false
  let nearing = false
  for (const s of matchSteps(timeline)) {
    if (!nearing && reached(s.after, target, NEARING.slayer)) {
      nearing = true
      out.push(...sided(input, s.frame, 'score.nearing', s.team, 'match'))
    } else if (!nearing && !halfway && (target ?? 0) >= SLAYER_HALFWAY_MIN_SCORE && reached(s.after, target, 0.5)) {
      halfway = true
      out.push(...sided(input, s.frame, 'score.halfway', s.team, 'match'))
    }
    if (s.after <= s.others || s.team === leader) continue
    const from = leader
    leader = s.team
    if (s.before > 0 && (target == null || target - s.before > 1)) out.push(...leadCalls(input, s.frame, s.team, from))
  }
  return out
}

/**
 * tickLead — the lead where points come by the second (Oddball, Strongholds): the scoring side passes
 * the other, which has points, with a tenth of the score to win. A side that ties and pulls ahead again
 * gains the lead again; the other then lost nothing.
 */
function tickLead(input: ModeCallInput, state: { leader: number | null }, s: ScoreStep): AnnouncerCall[] {
  if (s.after <= s.others) return []
  const from = state.leader
  state.leader = s.team
  if (s.before > s.others || s.others === 0 || s.after < (input.scoreToWin ?? 0) * LEAD_MIN_SHARE) return []
  return leadCalls(input, s.frame, s.team, from === s.team ? null : from)
}

/** Strongholds: a side starts scoring (another side scored last), the lead, then nearing or halfway, once each. */
function strongholdsCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const out: AnnouncerCall[] = []
  const state = { leader: null as number | null }
  let scoring: number | null = null
  let halfway = false
  let nearing = false
  for (const s of matchSteps(timeline)) {
    if (s.team !== scoring) out.push(...sided(input, s.frame, 'scoring', s.team, 'match'))
    scoring = s.team
    out.push(...tickLead(input, state, s))
    if (!nearing && reached(s.after, input.scoreToWin, NEARING.strongholds)) {
      nearing = true
      out.push(...sided(input, s.frame, 'score.nearing', s.team, 'match'))
    } else if (!nearing && !halfway && reached(s.after, input.scoreToWin, 0.5)) {
      halfway = true
      out.push(...sided(input, s.frame, 'score.halfway', s.team, 'match'))
    }
  }
  return out
}

/** Oddball's score, round by round: the lead, and halfway and nearing victory once a round each. */
function oddballScoreCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const target = input.scoreToWin
  const out: AnnouncerCall[] = []
  const state = { leader: null as number | null }
  const rounds = [...new Set(timeline.teams.flatMap((t) => t.rounds.map((r) => r.round)))].sort((a, b) => a - b)
  for (const round of rounds) {
    let halfway = false
    let nearing = false
    for (const s of scoreSteps(timeline.teams.map((t) => ({ teamId: t.teamId, points: t.rounds.find((r) => r.round === round)?.points ?? [] })))) {
      out.push(...tickLead(input, state, s))
      if (target == null || s.after >= target) continue
      if (!halfway && s.after >= Math.floor(target / 2)) {
        halfway = true
        out.push(...sided(input, s.frame, 'score.halfway', s.team, 'match'))
      }
      if (!nearing && reached(s.after, target, NEARING.oddball)) {
        nearing = true
        out.push(...sided(input, s.frame, 'score.nearing', s.team, 'match'))
      }
    }
  }
  return out
}

/** The frames where a new ball appears at home: at rest, where the film's first one was. */
function ballsAtHome(lives: readonly ReplayObjectiveObjectReady[]): number[] {
  const rest = lives.filter((l) => l.t0 === l.t1 && l.pts.length > 0).sort((a, b) => a.t0 - b.t0)
  const home = rest[0]?.pts[0]
  if (!home) return []
  return rest.filter((l) => Math.hypot(l.pts[0].x - home.x, l.pts[0].y - home.y) <= BALL_HOME_RADIUS).map((l) => l.t0)
}

/** Between a round's end and the next one's clock (or the end of the film): the ball is taken away, not dropped. */
function betweenRounds(doc: ReplayDocumentReady, results: readonly RoundResult[]): (frame: number) => boolean {
  const slack = msToFrames(500, doc)
  const openings = roundOpenings(doc.roundClock)
  return (frame) =>
    results.some((r) => frame >= r.end - slack && !openings.some((o) => o.frame > r.end && o.frame <= frame))
}

/**
 * The ball: incoming before every ball, "we have it" or "the enemy has it" (never to the carrier),
 * dropped, out of bounds, reset.
 *
 * THE FILM NAMES NO RESET. A ball that appears at home again was reset 4.1 s before; after a drop it
 * lay 30 s untouched ("ball reset") or left the map within seconds ("out of bounds"). The first ball of
 * a round is not a reset.
 */
function ballCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const { doc } = input
  const carries = [...(doc.skullCarries ?? [])].sort((a, b) => a.t0 - b.t0)
  if (carries.length === 0) return []
  const results = roundResults(timeline, doc.roundClock)
  const over = betweenRounds(doc, results)
  const home = ballsAtHome(doc.objectiveObjects ?? [])
  const out: AnnouncerCall[] = []

  home.forEach((frame, i) => {
    out.push(callAt(doc, frame, 'ball.incoming', 'objective', -BALL_COUNTDOWN_MS))
    if (i === 0 || results.some((r) => r.end > home[i - 1] && r.end <= frame)) return
    const drop = Math.max(-Infinity, ...carries.filter((c) => c.t1 <= frame).map((c) => c.t1))
    const waited = frameToMs(frame - drop, doc) - BALL_RESET_MS
    out.push(callAt(doc, frame, waited >= BALL_IDLE_MS ? 'ball.reset' : 'ball.out_of_bounds', 'objective', -BALL_RESET_MS))
  })

  const spacing = msToFrames(BALL_SPACING_MS, doc)
  const teamOf = new Map(doc.roster.map((r) => [r.xuid, r.team]))
  let lastTeam: number | undefined
  let lastPickup = -Infinity
  let lastDrop = -Infinity
  carries.forEach((c, i) => {
    const team = teamOf.get(c.xuid)
    const first = i === 0 || home.some((h) => h > carries[i - 1].t0 && h <= c.t0)
    if (first || team !== lastTeam || c.t0 - lastPickup >= spacing) {
      lastPickup = c.t0
      if (team != null && c.xuid !== input.followed) out.push(...sided(input, c.t0, 'ball', team, 'objective'))
    }
    lastTeam = team
    if (c.closed && !over(c.t1) && c.t1 - lastDrop >= spacing) {
      lastDrop = c.t1
      out.push(callAt(doc, c.t1, 'ball.dropped', 'objective'))
    }
  })
  return out
}

/** A hill's time on the map, in frames: from its countdown to its last frame. */
interface HillPeriod {
  start: number
  end: number
}

/** hillPeriods — the hills in time order; the film cuts one hill at every owner change, contiguously. */
function hillPeriods(doc: ReplayDocumentReady): HillPeriod[] {
  const out: HillPeriod[] = []
  for (const z of doc.zoneStates ?? []) {
    let last: HillPeriod | undefined
    for (const s of z.spans.filter((x) => x.active).sort((a, b) => a.t0 - b.t0)) {
      if (last && s.t0 <= last.end + 1) last.end = Math.max(last.end, s.t1)
      else out.push((last = { start: s.t0, end: s.t1 }))
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** The frame a first hill opens at: the round clock is parked during its countdown (5 s in ranked, 15 s elsewhere). */
function firstHillOpening(doc: ReplayDocumentReady, start: number): number {
  const points = doc.roundClock?.points ?? []
  const soon = start + msToFrames(1_000, doc)
  const parked = points.some((p) => p.rate === 1 && p.t <= soon)
  const run = parked ? points.find((p) => p.t > soon && p.rate !== 1) : undefined
  return run && run.t - start <= msToFrames(HILL_COUNTDOWN_MAX_MS, doc) ? run.t : start + msToFrames(HILL_COUNTDOWN_MS, doc)
}

/**
 * King of the Hill: every hill is incoming, then ready 5 s later. In the free-for-all version a later
 * hill has no countdown and "moved" is said in place of "ready" (INFERRED on film: no stored match is
 * one). A side with 70% of a hill is about to score, once a hill, or nearing victory, once a match, when
 * that hill wins. The winning point has no line of its own.
 */
function hillCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const { doc, scoreToWin } = input
  const freeForAll = campCountOf(doc.roster) === 0 && doc.roster.some((r) => r.team != null)
  const out: AnnouncerCall[] = []
  const points = matchSteps(timeline)
  for (const p of points) if (scoreToWin == null || p.after < scoreToWin) out.push(...sided(input, p.frame, 'hill.scored', p.team, 'objective'))
  hillPeriods(doc).forEach((h, i) => {
    out.push(callAt(doc, h.start, 'hill.incoming', 'objective'))
    if (i === 0) out.push(callAt(doc, firstHillOpening(doc, h.start), 'hill.ready', 'objective'))
    else if (freeForAll) out.push(callAt(doc, h.start, 'hill.moved', 'objective'))
    else out.push(callAt(doc, h.start, 'hill.ready', 'objective', HILL_COUNTDOWN_MS))
  })
  let nearing = false
  let hill = 0
  let said = new Set<number>()
  const holds = timeline.holdTicks.flatMap((h) => (h.teamId == null ? [] : h.ticks.map((k) => ({ team: h.teamId as number, t: k.t })))).sort((a, b) => a.t - b.t)
  for (const k of holds) {
    const now = points.filter((p) => p.frame <= k.t).length
    if (now !== hill) said = new Set()
    hill = now
    if (said.has(k.team) || hillHoldFill(timeline, k.team, k.t) < HILL_ALMOST) continue
    said.add(k.team)
    if (scoreToWin != null && teamScoreAtFrame(timeline, k.team, k.t) + 1 >= scoreToWin) {
      if (!nearing) out.push(...sided(input, k.t, 'score.nearing', k.team, 'match'))
      nearing = true
    } else out.push(...sided(input, k.t, 'hill.almost', k.team, 'objective'))
  }
  return out
}

/**
 * The start of each Oddball round: its number, or, when a side is one round from winning, who faces
 * elimination ("Final Round" when both are). The film declares no number of rounds to win, so it is the
 * most either side won, and at least the two of ranked. The script gives no time inside the round's
 * start: the frame its clock is set is INFERRED.
 */
function roundStartCalls(input: ModeCallInput, timeline: ReplayScoreTimelineReady): AnnouncerCall[] {
  const { doc, allyTeam } = input
  const results = roundResults(timeline, doc.roundClock)
  const winsBefore = (n: number): Map<number, number> => {
    const wins = new Map<number, number>()
    for (const r of results.slice(0, n)) if (r.winnerTeam != null) wins.set(r.winnerTeam, (wins.get(r.winnerTeam) ?? 0) + 1)
    return wins
  }
  const toWin = Math.max(2, ...winsBefore(results.length).values())
  return roundOpenings(doc.roundClock).filter((o) => !o.bonus).flatMap((o, i) => {
    const near = [...winsBefore(i)].filter(([, n]) => n === toWin - 1).map(([team]) => team)
    if (near.length === 0) return [callAt(doc, o.frame, `round.start.${i + 1}`, 'match')]
    if (near.length > 1) return [callAt(doc, o.frame, 'round.final', 'match')]
    return allyTeam == null ? [] : [callAt(doc, o.frame, near[0] === allyTeam ? 'round.enemy_elimination' : 'round.elimination', 'match')]
  })
}

/**
 * Sudden death: the round clock ran out and the round went on, with no overtime clock running. Said
 * where the film shows it: a point after the clock's zero, or a next round whose clock is set later than
 * a finished round's is (8 to 10 s, measured). Never where the clock stops for the objective (Oddball,
 * King of the Hill) or where a round has no clock (Strongholds).
 */
export function suddenDeathCalls(doc: ReplayDocumentReady): AnnouncerCall[] {
  const clock = doc.roundClock
  const timeline = scoreTimelineOf(doc)
  if (!clock || !timeline) return []
  const second = msToFrames(1_000, doc)
  return clock.points.flatMap((p, i) => {
    const before = clock.points[i - 1]
    const next = clock.points[i + 1]
    if (p.remainingS !== 0 || p.rate !== 1 || !before || before.remainingS > 1 || before.rate === 1) return []
    if (next && next.remainingS === 0) return []
    if (clock.overtime.some((o) => o.rate !== 1 && Math.abs(o.t - p.t) <= second)) return []
    const scored = timeline.teams.some((t) => t.total.some((s) => s.t > p.t + second && s.t < (next?.t ?? Infinity)))
    return scored || (next && next.t - p.t > SUDDEN_DEATH_MIN_S * second) ? [callAt(doc, p.t, 'sudden_death', 'match')] : []
  })
}

/**
 * roundEndCalls — each round's end but the last (the end-of-match voice says that one): "Round Won" or
 * "Round Lost" to a followed player, "Round Over" to nobody in particular (or when the film does not
 * number its teams), "Tie" to everyone.
 */
export function roundEndCalls(doc: ReplayDocumentReady, allyTeam: number | null, followed: string | null): AnnouncerCall[] {
  return roundResults(scoreTimelineOf(doc), doc.roundClock).slice(0, -1).map((r) => {
    if (r.tied) return callAt(doc, r.end, 'round.tie', 'round')
    if (!followed || allyTeam == null || r.winnerTeam == null) return callAt(doc, r.end, ROUND_OVER_CALL, 'round')
    return callAt(doc, r.end, r.winnerTeam === allyTeam ? 'round.won' : 'round.lost', 'round')
  })
}

/** modeCalls — every call the mode's script makes, or `null` for a mode whose script was not read. */
export function modeCalls(input: ModeCallInput): AnnouncerCall[] | null {
  const timeline = scoreTimelineOf(input.doc)
  switch (input.mode) {
    case 'mode.slayer':
      return timeline ? [...slayerCalls(input, timeline), ...suddenDeathCalls(input.doc)] : []
    case 'mode.ctf':
      return suddenDeathCalls(input.doc)
    case 'mode.strongholds':
      return timeline ? strongholdsCalls(input, timeline) : []
    case 'mode.king_of_the_hill':
      return timeline ? hillCalls(input, timeline) : []
    case 'mode.oddball':
      return timeline ? [...roundStartCalls(input, timeline), ...oddballScoreCalls(input, timeline), ...ballCalls(input, timeline)] : []
    default:
      return null
  }
}
