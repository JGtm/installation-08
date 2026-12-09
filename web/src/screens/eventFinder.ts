// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * eventFinder — what the scrub bar marks and `[` / `]` step through: the selected player's kills,
 * deaths and medals (the default, `scrubMarks.playerEvents`), or any kind of the match's event
 * ledger (`GET /api/matches/{id}/ledger`), all of it or one type ("Detonations: plasma"). A ledger
 * event carries where it happened (`pos`), which the viewer's framing camera turns to.
 *
 * Pure: no React, no DOM.
 */
import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import type { SceneObject } from '../features/match-replay/scene3d/cameraScript3d'
import type { PlayerEvent } from './scrubMarks'

/** The default choice: the selected player's kills, deaths and medals. */
export const PLAYER_CHOICE = 'player'

/**
 * The kinds offered, in menu order, with their names (one, many). The ledger's per-shot kinds
 * (shot, damage, projectile, weaponChange, melee, throwStart) are not: thousands of marks a match.
 */
const KINDS: [kind: string, one: string, many: string][] = [
  ['kill', 'Kill', 'Kills'],
  ['death', 'Death', 'Deaths'],
  ['lifeEnd', 'Life end (not a death)', 'Life ends (not deaths)'],
  ['medal', 'Medal', 'Medals'],
  ['modeEvent', 'Mode event', 'Mode events'],
  ['detonation', 'Detonation', 'Detonations'],
  ['grenade', 'Grenade throw', 'Grenade throws'],
  ['pickup', 'Pickup', 'Pickups'],
  ['equipmentOn', 'Power-up on', 'Power-ups on'],
  ['equipmentOff', 'Power-up off', 'Power-ups off'],
  ['abilityUse', 'Ability use', 'Ability uses'],
  ['grapple', 'Grapple', 'Grapples'],
  ['knockback', 'Repulsor push', 'Repulsor pushes'],
  ['equipmentPlaced', 'Equipment placed', 'Equipment placed'],
  ['itemDropped', 'Item dropped', 'Items dropped'],
  ['translocation', 'Translocation', 'Translocations'],
  ['ping', 'Ping', 'Pings'],
  ['objective', 'Objective', 'Objectives'],
  ['score', 'Score', 'Score ticks'],
  ['ballPickup', 'Oddball pickup', 'Oddball pickups'],
  ['ballDrop', 'Oddball drop', 'Oddball drops'],
  ['flagTaken', 'Flag taken', 'Flags taken'],
  ['flagDropped', 'Flag dropped', 'Flags dropped'],
  ['flagHome', 'Flag home', 'Flags home'],
  ['zoneActivated', 'Zone active', 'Zones active'],
  ['zoneCaptured', 'Zone captured', 'Zones captured'],
  ['zoneLost', 'Zone lost', 'Zones lost'],
  ['vipStart', 'VIP crowned', 'VIPs crowned'],
  ['vipEnd', 'VIP ended', 'VIPs ended'],
  ['bombPickup', 'Bomb pickup', 'Bomb pickups'],
  ['bombDrop', 'Bomb drop', 'Bomb drops'],
  ['bombPlant', 'Bomb plant', 'Bomb plants'],
  ['vehicleSpawn', 'Vehicle spawn', 'Vehicle spawns'],
  ['vehicleEnter', 'Vehicle entered', 'Vehicles entered'],
  ['vehicleExit', 'Vehicle exited', 'Vehicles exited'],
  ['vehicleDestroyed', 'Vehicle destroyed', 'Vehicles destroyed'],
]
const KIND_NAMES = new Map(KINDS.map(([kind, one, many]) => [kind, { one, many }]))

/**
 * The ledger's per-shot kinds: thousands of marks a match, so the menu never offers them
 * (`KIND_NAMES`) and keyword search excludes them by default too. A search names one of them
 * explicitly by including a word that is a substring of its raw kind name ("melee", "throw").
 */
export const PER_SHOT_KINDS = new Set(['shot', 'damage', 'projectile', 'weaponChange', 'melee', 'throwStart'])

/** The kinds about a player's own act (a pickup, a grapple, a medal...): the orbit turns around that player. */
const ACTOR_KINDS = new Set([
  'death', 'lifeEnd', 'medal', 'modeEvent', 'pickup', 'weaponChange', 'shot', 'melee', 'throwStart', 'equipmentOn', 'equipmentOff',
  'abilityUse', 'grapple', 'translocation', 'vipStart', 'vipEnd', 'ping',
])
/** The kinds about who it happened to (a kill's victim, a repulsor's pushed target). */
const TARGET_KINDS = new Set(['kill', 'damage', 'knockback'])

/** indexIn: N in a ledger reference "<prefix>/N/...", or null. */
function indexIn(ref: unknown, prefix: string): number | null {
  if (typeof ref !== 'string') return null
  const m = new RegExp(`^${prefix}/(\\d+)(?:/|$)`).exec(ref)
  return m ? Number(m[1]) : null
}

/**
 * objectOf: the film object an event is about, which the orbit camera turns around wherever it
 * goes: a grenade throw, a fired projectile or a detonation, their flight (from the thrower's hand
 * to the blast); an Oddball, flag or bomb event, that object; a vehicle event, the vehicle; a kill,
 * the victim; a player's own act, that player. Undefined for an event of a place (a zone, a placed
 * item, an objective): the orbit turns around its place.
 */
export function objectOf(e: LedgerEvent): SceneObject | undefined {
  const by = e.actor?.xuid || undefined
  const flight = (index: number | null): SceneObject | undefined =>
    index === null ? undefined : by ? { kind: 'projectile', index, by } : { kind: 'projectile', index }
  switch (e.kind) {
    case 'detonation': return flight(indexIn(e.facts?.of, 'projectile'))
    case 'grenade': return flight(indexIn(e.facts?.flight, 'projectile'))
    case 'projectile': return flight(indexIn(e.id, 'projectile'))
    case 'ballPickup': case 'ballDrop': return { kind: 'ball' }
    case 'bombPickup': case 'bombDrop': case 'bombPlant': return { kind: 'bomb' }
    case 'flagTaken': case 'flagDropped': case 'flagHome': {
      const team = /^team(\d+)$/.exec(e.type ?? '')
      return team ? { kind: 'flag', team: Number(team[1]) } : undefined
    }
    case 'vehicleSpawn': case 'vehicleEnter': case 'vehicleExit': case 'vehicleDestroyed': {
      const index = indexIn(e.id, 'vehicle')
      return index === null ? undefined : { kind: 'vehicle', index }
    }
  }
  const p = ACTOR_KINDS.has(e.kind) ? e.actor : TARGET_KINDS.has(e.kind) ? e.target : undefined
  return p?.xuid ? { kind: 'player', xuid: p.xuid } : undefined
}
/** subtypeOf: what narrows an event in the menu: its type, else (kills, deaths) its weapon. */
export function subtypeOf(e: LedgerEvent): string {
  return e.type || e.weapon || ''
}

/**
 * The ledger's fatal sources (`deathCauses`), by name: a kill typed "environment" is a knock-off
 * (the victim fell or left the map after the killer's damage); a death no one is credited with is
 * a suicide by one of these.
 */
const TYPE_NAMES: Record<string, string> = {
  environment: 'fall or world',
  suicide: 'own weapon',
  explosive: 'exploding object',
  // Equipment families (the title's family vocabulary, `abilityUse` and placement types) by the
  // game's own names: Quantum Translocator, Active Camouflage, Overshield, Drop Wall, Threat Sensor.
  translocator_beacon: 'translocator',
  powerup_camo: 'active camo',
  powerup_overshield: 'overshield',
  wall: 'drop wall',
  sensor: 'threat sensor',
}

/** prettyType: a type as the menu shows it ("hinf_br75" → "br75", "grenade_plasma" → "grenade plasma"). */
export function prettyType(type: string): string {
  return TYPE_NAMES[type] ?? type.replace(/^hinf_/, '').replace(/_/g, ' ')
}

/** One menu entry: a whole kind (`type` absent) or one of its types. */
export interface FinderChoice {
  key: string
  kind: string
  type?: string
  label: string
  count: number
}

/** A kind's menu group: its "all" entry first, then its types by count. */
export interface FinderGroup {
  kind: string
  label: string
  choices: FinderChoice[]
}

/** finderGroups: the menu, the offered kinds the ledger holds, each with its types. */
export function finderGroups(events: readonly LedgerEvent[]): FinderGroup[] {
  const byKind = new Map<string, Map<string, number>>()
  for (const e of events) {
    if (!KIND_NAMES.has(e.kind)) continue
    const types = byKind.get(e.kind) ?? new Map<string, number>()
    byKind.set(e.kind, types)
    const t = subtypeOf(e)
    types.set(t, (types.get(t) ?? 0) + 1)
  }
  const groups: FinderGroup[] = []
  for (const [kind, , many] of KINDS) {
    const types = byKind.get(kind)
    if (!types) continue
    const total = [...types.values()].reduce((a, b) => a + b, 0)
    const choices: FinderChoice[] = [{ key: kind, kind, label: `All ${many.toLowerCase()} (${total})`, count: total }]
    const named = [...types.entries()].filter(([t]) => t !== '').sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    if (named.length > 1 || (named.length === 1 && named[0][1] !== total)) {
      for (const [t, n] of named) choices.push({ key: `${kind}/${t}`, kind, type: t, label: `${prettyType(t)} (${n})`, count: n })
    }
    groups.push({ kind, label: many, choices })
  }
  return groups
}

/** The choice a key names, null for the player choice or a key the menu does not hold. */
export function choiceOf(groups: readonly FinderGroup[], key: string): FinderChoice | null {
  for (const g of groups) for (const c of g.choices) if (c.key === key) return c
  return null
}

/** labelOf: an event's mark line: "Detonation (plasma): A", "Kill (br75): A on B". */
export function labelOf(e: LedgerEvent, nameOf: (xuid: string, fallback?: string) => string): string {
  const names = KIND_NAMES.get(e.kind)
  const sub = subtypeOf(e)
  const one = e.kind === 'death' && e.facts?.suicide === true ? 'Suicide' : names?.one ?? e.kind
  const head = `${one}${sub ? ` (${prettyType(sub)})` : ''}`
  const who = (p: LedgerEvent['actor']) => (p?.xuid ? nameOf(p.xuid, p.gamertag) : p?.gamertag ?? (p?.team !== undefined ? `team ${p.team}` : ''))
  const actor = who(e.actor)
  const target = who(e.target)
  if (actor && target) return `${head}: ${actor} on ${target}`
  return actor || target ? `${head}: ${actor || target}` : head
}

/** finderEvents: the ledger events a choice selects, as scrub-bar events, in time order. */
export function finderEvents(
  events: readonly LedgerEvent[],
  choice: FinderChoice,
  nameOf: (xuid: string, fallback?: string) => string,
): PlayerEvent[] {
  const out: PlayerEvent[] = []
  for (const e of events) {
    if (e.kind !== choice.kind || (choice.type !== undefined && subtypeOf(e) !== choice.type)) continue
    const object = objectOf(e)
    out.push({ kind: 'event', ledgerKind: choice.kind, ms: e.ms, label: labelOf(e, nameOf), pos: e.pos, ...(object ? { object } : {}) })
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/**
 * The kinds whose target's side is its own kind: a kill's victim has the `death` event (its actor),
 * so a kill is the player's only as its killer. Every other kind's target (a repulsor's pushed
 * player) counts as the player's own moment.
 */
const TARGET_SIDE_ELSEWHERE = new Set(['kill'])

/** Whether a ledger person is a player (a gamertag, xuid or slot), not a team or nobody. */
function isPlayer(p: LedgerEvent['actor']): boolean {
  return !!p && (!!p.xuid || !!p.gamertag || p.slot !== undefined)
}

/**
 * ofPlayer: whether a ledger event shows on the bar while `xuid` is the selected player. One rule
 * for every kind: an event no player is in (a team's score tick or zone capture, a flag back
 * home, a zone turning active, a vehicle spawn, a mode event with no actor) is the match's and
 * always shows; an event with a player in it shows only when the selected player is its actor,
 * or its target where the target's side has no kind of its own (`TARGET_SIDE_ELSEWHERE`). With
 * nobody selected (null) every event shows.
 */
export function ofPlayer(e: LedgerEvent, xuid: string | null): boolean {
  if (!xuid) return true
  const target = TARGET_SIDE_ELSEWHERE.has(e.kind) ? undefined : e.target
  if (!isPlayer(e.actor) && !isPlayer(e.target)) return true
  return e.actor?.xuid === xuid || target?.xuid === xuid
}

/** How far (ms) the ledger's event may sit from the kill feed's: a death is logged ~50 ms before its kill. */
export const MATCH_SLACK_MS = 250

/**
 * matchPos: the place and object the ledger gives a player's own event. Kills, deaths and medals
 * on the bar come from the kill feed and carry none of their own; the ledger's nearest matching
 * event within `MATCH_SLACK_MS` has it. The ledger's kill names the killer as its actor and the
 * victim as its target (`kill/<actor>/<target>/n`): the player's kill is a kill they are the actor
 * of (the orbit then rides the victim), the player's death a kill they are the target of, or
 * their own `death` event (a suicide has no kill); a medal is the player's as its actor. Null
 * when the ledger holds no match (it may still be loading, or the feed may know an event the
 * ledger did not).
 */
export function matchPos(
  events: readonly LedgerEvent[],
  kind: 'kill' | 'death' | 'medal',
  ms: number,
  xuid: string,
): { pos?: { x: number; y: number; z: number }; object?: SceneObject } | null {
  let best: LedgerEvent | null = null
  for (const e of events) {
    const d = Math.abs(e.ms - ms)
    if (d > MATCH_SLACK_MS || (best && d >= Math.abs(best.ms - ms))) continue
    const mine =
      kind === 'kill' ? e.kind === 'kill' && e.actor?.xuid === xuid
      : kind === 'death' ? (e.kind === 'kill' && e.target?.xuid === xuid) || (e.kind === 'death' && e.actor?.xuid === xuid)
      : e.kind === 'medal' && e.actor?.xuid === xuid
    if (mine) best = e
  }
  return best ? { pos: best.pos, object: objectOf(best) } : null
}

/**
 * The keyword search (Jordan: "type s7 somewhere"): a text box's query, split into AND-ed
 * words ("s7 headshot" needs both). Case-insensitive, matched as a substring anywhere in an
 * event's searchable text. Pure and data-driven: a weapon's short id ("hinf_s7_sniper") is
 * already in that text, and `weaponLabelOf` adds its display label ("S7 Sniper") from the
 * document's own table — no hand-written alias table.
 */
export function queryWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

/** Whether a query word names a kind explicitly (a substring of its raw name): the gate that
 *  lets a per-shot kind (`PER_SHOT_KINDS`) back into search results. */
function namesKind(words: readonly string[], kind: string): boolean {
  const k = kind.toLowerCase()
  return words.some((w) => k.includes(w))
}

/**
 * searchableText: everything a keyword can match on one event, lowercased — kind (raw and
 * pretty), type (raw and pretty), weapon id and its display label, medal/actor/target
 * gamertags and display names, every string fact (a label like `weapon_label`), and every
 * fact flag that is true (its own key, e.g. `headshot`, so "s7 headshot" finds a headshot kill
 * without a hand-written list of flags); a false flag and numeric facts carry no words.
 */
export function searchableText(
  e: LedgerEvent,
  nameOf: (xuid: string, fallback?: string) => string,
  weaponLabelOf: (weaponKey: string) => string | undefined,
): string {
  const parts: string[] = [e.kind]
  const names = KIND_NAMES.get(e.kind)
  if (names) parts.push(names.one, names.many)
  if (e.type) parts.push(e.type, prettyType(e.type))
  if (e.weapon) {
    parts.push(e.weapon, prettyType(e.weapon))
    const label = weaponLabelOf(e.weapon)
    if (label) parts.push(label)
  }
  if (e.actor?.gamertag) parts.push(e.actor.gamertag)
  if (e.actor?.xuid) parts.push(nameOf(e.actor.xuid, e.actor.gamertag))
  if (e.target?.gamertag) parts.push(e.target.gamertag)
  if (e.target?.xuid) parts.push(nameOf(e.target.xuid, e.target.gamertag))
  if (e.facts) {
    for (const [k, v] of Object.entries(e.facts)) {
      if (typeof v === 'string' && v) parts.push(v, prettyType(v))
      else if (typeof v === 'boolean' && v) parts.push(k, prettyType(k))
    }
  }
  return parts.filter(Boolean).join(' ').toLowerCase()
}

/**
 * searchEvents: every ledger event whose searchable text matches every word of `query`, in
 * time order, as scrub-bar events — the same shape `finderEvents` builds, so the bar draws
 * them and `[` / `]` step through them exactly like a dropdown choice's events. A blank query
 * (after trimming) selects nothing, which the caller reads as "search is not active".
 */
export function searchEvents(
  events: readonly LedgerEvent[],
  query: string,
  nameOf: (xuid: string, fallback?: string) => string,
  weaponLabelOf: (weaponKey: string) => string | undefined,
): PlayerEvent[] {
  const words = queryWords(query)
  if (words.length === 0) return []
  const out: PlayerEvent[] = []
  for (const e of events) {
    if (PER_SHOT_KINDS.has(e.kind) && !namesKind(words, e.kind)) continue
    const text = searchableText(e, nameOf, weaponLabelOf)
    if (!words.every((w) => text.includes(w))) continue
    const object = objectOf(e)
    out.push({ kind: 'event', ledgerKind: e.kind, ms: e.ms, label: labelOf(e, nameOf), pos: e.pos, ...(object ? { object } : {}) })
  }
  return out.sort((a, b) => a.ms - b.ms)
}
