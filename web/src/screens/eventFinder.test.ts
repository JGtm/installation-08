// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import { choiceOf, finderEvents, finderGroups, labelOf, matchPos, objectOf, prettyType, queryWords, searchEvents } from './eventFinder'

const A = { xuid: 'a', gamertag: 'Alpha' }
const B = { xuid: 'b', gamertag: 'Bravo' }
const ev = (id: string, kind: string, ms: number, more: Partial<LedgerEvent> = {}): LedgerEvent => ({ id, kind, frame: Math.round(ms / 33), ms, ...more })

const LEDGER: LedgerEvent[] = [
  ev('d1', 'detonation', 5000, { type: 'plasma', actor: A, pos: { x: 1, y: 2, z: 3, from: 'event' } }),
  ev('d0', 'detonation', 2000, { type: 'frag', actor: B, pos: { x: 4, y: 5, z: 6, from: 'event' } }),
  ev('d2', 'detonation', 9000, { type: 'frag', actor: A }),
  ev('k1', 'kill', 7000, { weapon: 'hinf_br75', actor: A, target: B }),
  ev('s1', 'shot', 100, { actor: A }),
  ev('o1', 'objective', 8000, { type: 'flag_captures', actor: B }),
]

describe('finderGroups', () => {
  it('offers the ledger kinds it names, each with its types by count, and never the per-shot kinds', () => {
    const groups = finderGroups(LEDGER)
    expect(groups.map((g) => g.kind)).toEqual(['kill', 'detonation', 'objective'])
    const det = groups.find((g) => g.kind === 'detonation')!
    expect(det.choices.map((c) => [c.key, c.label])).toEqual([
      ['detonation', 'All detonations (3)'],
      ['detonation/frag', 'frag (2)'],
      ['detonation/plasma', 'plasma (1)'],
    ])
    // A kind whose events all share one type offers no type entries beside "all".
    expect(groups.find((g) => g.kind === 'kill')!.choices.map((c) => c.key)).toEqual(['kill'])
    expect(choiceOf(groups, 'detonation/plasma')?.type).toBe('plasma')
    expect(choiceOf(groups, 'shot')).toBeNull()
  })

  it('offers every equipment use under Ability uses, by the equipment it was', () => {
    const uses = [
      ev('ability/0', 'abilityUse', 1000, { type: 'thruster', actor: A }),
      ev('ability/use/0/0', 'abilityUse', 2000, { type: 'translocator_beacon', actor: A }),
      ev('ability/use/1/0', 'abilityUse', 3000, { type: 'powerup_camo', actor: B }),
      ev('ability/use/2/0', 'abilityUse', 4000, { type: 'powerup_overshield', actor: B }),
    ]
    const g = finderGroups(uses).find((x) => x.kind === 'abilityUse')!
    expect(g.choices.map((c) => c.label)).toEqual(['All ability uses (4)', 'active camo (1)', 'overshield (1)', 'thruster (1)', 'translocator (1)'])
    expect(choiceOf(finderGroups(uses), 'abilityUse/translocator_beacon')?.count).toBe(1)
  })
})

describe('finderEvents', () => {
  it('selects a kind or a type in time order, with the place the ledger gives', () => {
    const groups = finderGroups(LEDGER)
    const name = (xuid: string, fallback?: string) => fallback ?? xuid
    const frags = finderEvents(LEDGER, choiceOf(groups, 'detonation/frag')!, name)
    expect(frags.map((e) => e.ms)).toEqual([2000, 9000])
    expect(frags[0]).toEqual({ kind: 'event', ledgerKind: 'detonation', ms: 2000, label: 'Detonation (frag): Bravo', pos: { x: 4, y: 5, z: 6, from: 'event' } })
    expect(finderEvents(LEDGER, choiceOf(groups, 'detonation')!, name)).toHaveLength(3)
  })

  it('labels with the weapon when there is no type, and actor on target', () => {
    expect(labelOf(LEDGER[3], (x, f) => f ?? x)).toBe('Kill (br75): Alpha on Bravo')
    expect(prettyType('grenade_plasma')).toBe('grenade plasma')
    expect(prettyType('environment')).toBe('fall or world')
    // The object an event is about: a detonation's flight (from its thrower), the Oddball, a flag,
    // a vehicle, a kill's victim; a placed item has none.
    expect(objectOf({ id: 'detonation/projectile/7', kind: 'detonation', frame: 1, ms: 33, actor: { xuid: 'A' }, facts: { of: 'projectile/7' } })).toEqual({ kind: 'projectile', index: 7, by: 'A' })
    expect(objectOf({ id: 'detonation/grenade/2', kind: 'detonation', frame: 1, ms: 33, actor: { xuid: 'A' }, facts: { of: 'grenade/2' } })).toBeUndefined()
    expect(objectOf({ id: 'b', kind: 'ballPickup', frame: 1, ms: 33, actor: { xuid: 'A' } })).toEqual({ kind: 'ball' })
    expect(objectOf({ id: 'flag/0/1', kind: 'flagTaken', frame: 1, ms: 33, type: 'team1' })).toEqual({ kind: 'flag', team: 1 })
    expect(objectOf({ id: 'vehicle/3/ride/0/enter', kind: 'vehicleEnter', frame: 1, ms: 33 })).toEqual({ kind: 'vehicle', index: 3 })
    expect(objectOf(LEDGER[3])).toEqual({ kind: 'player', xuid: 'b' })
    expect(objectOf({ id: 'placement/0', kind: 'equipmentPlaced', frame: 1, ms: 33, actor: { xuid: 'A' } })).toBeUndefined()
    const fall = { id: 'death/9', kind: 'death', frame: 9, ms: 300, type: 'environment', actor: { xuid: 'B', gamertag: 'Bravo' }, facts: { suicide: true } }
    expect(labelOf(fall, (x, f) => f ?? x)).toBe('Suicide (fall or world): Bravo')
  })
})

describe('matchPos', () => {
  const evs: LedgerEvent[] = [
    ev('k9', 'kill', 7000, { actor: A, target: B, pos: { x: 1, y: 2, z: 3, from: 'event' } }),
    ev('d9', 'death', 12_000, { actor: B, pos: { x: 7, y: 8, z: 9, from: 'event' } }),
    ev('m9', 'medal', 12_100, { actor: B }),
  ]
  it('matches the killer as the kill\'s actor (the orbit rides the victim), the victim as its target, and medals by actor', () => {
    // A's kill of B: the kill A is the actor of; the orbit rides the victim B.
    expect(matchPos(evs, 'kill', 7033, 'a')).toEqual({ pos: { x: 1, y: 2, z: 3, from: 'event' }, object: { kind: 'player', xuid: 'b' } })
    // B's death at A's hand: the kill B is the target of, its place and B.
    expect(matchPos(evs, 'death', 7050, 'b')).toEqual({ pos: { x: 1, y: 2, z: 3, from: 'event' }, object: { kind: 'player', xuid: 'b' } })
    // A death with no kill (the ledger logs it ~50 ms early): B's own death event.
    expect(matchPos(evs, 'death', 12_050, 'b')).toEqual({ pos: { x: 7, y: 8, z: 9, from: 'event' }, object: { kind: 'player', xuid: 'b' } })
    expect(matchPos(evs, 'medal', 12_100, 'b')).toEqual({ object: { kind: 'player', xuid: 'b' } })
  })
  it('is null for the other player, another time, or a kind the ledger does not hold', () => {
    expect(matchPos(evs, 'kill', 7000, 'b')).toBeNull()
    expect(matchPos(evs, 'kill', 9000, 'a')).toBeNull()
    expect(matchPos(evs, 'death', 7000, 'a')).toBeNull()
  })
})

describe('queryWords', () => {
  it('lowercases, trims and splits on whitespace', () => {
    expect(queryWords('  S7   Headshot ')).toEqual(['s7', 'headshot'])
    expect(queryWords('')).toEqual([])
    expect(queryWords('   ')).toEqual([])
  })
})

describe('searchEvents', () => {
  const name = (x: string, f?: string) => f ?? x
  const noLabel = () => undefined
  const SEARCH_LEDGER: LedgerEvent[] = [
    ev('k1', 'kill', 7000, { weapon: 'hinf_s7_sniper', actor: A, target: B, facts: { weapon_label: 'S7 Sniper', headshot: true } }),
    ev('k2', 'kill', 7500, { weapon: 'hinf_br75', actor: B, target: A, facts: { weapon_label: 'BR75', headshot: false } }),
    // A pickup carries only the weapon id, never a `weapon_label` fact: its label can only
    // come from `weaponLabelOf` (the document's own table), never a fact already on the event.
    ev('p1', 'pickup', 1000, { weapon: 'hinf_wpn09', actor: A }),
    ev('m1', 'medal', 2000, { type: 'Ace', actor: A }),
    ev('s1', 'shot', 100, { weapon: 'hinf_br75', actor: A }),
    ev('ml1', 'melee', 200, { actor: A, target: B }),
  ]

  it('matches a weapon id by substring, case-insensitively', () => {
    const out = searchEvents(SEARCH_LEDGER, 'S7', name, noLabel)
    expect(out.map((e) => e.ms)).toEqual([7000])
  })

  it('matches a weapon\'s display label resolved from the document\'s own table (`weaponLabelOf`), never a hand-written alias: the raw id "hinf_wpn09" has no readable word, so only the label finds it', () => {
    const weaponLabelOf = (key: string) => (key === 'hinf_wpn09' ? 'Needler' : undefined)
    expect(searchEvents(SEARCH_LEDGER, 'needler', name, noLabel)).toEqual([])
    expect(searchEvents(SEARCH_LEDGER, 'needler', name, weaponLabelOf).map((e) => e.ms)).toEqual([1000])
  })

  it('ANDs several words: all must match', () => {
    const out = searchEvents(SEARCH_LEDGER, 's7 headshot', name, noLabel)
    expect(out.map((e) => e.ms)).toEqual([7000])
    expect(searchEvents(SEARCH_LEDGER, 's7 nonsense-word', name, noLabel)).toEqual([])
  })

  it('matches an actor or target gamertag', () => {
    expect(searchEvents(SEARCH_LEDGER, 'bravo', name, noLabel).map((e) => e.ms)).toEqual([7000, 7500])
  })

  it('matches a medal name', () => {
    expect(searchEvents(SEARCH_LEDGER, 'ace', name, noLabel).map((e) => e.ms)).toEqual([2000])
  })

  it('excludes per-shot kinds by default, but includes them when the query names the kind', () => {
    const noName = searchEvents(SEARCH_LEDGER, 'br75', name, noLabel)
    expect(noName.map((e) => e.ms)).toEqual([7500]) // the kill, not the shot
    const named = searchEvents(SEARCH_LEDGER, 'shot br75', name, noLabel)
    expect(named.map((e) => e.ms)).toEqual([100])
    const melee = searchEvents(SEARCH_LEDGER, 'melee', name, noLabel)
    expect(melee.map((e) => e.ms)).toEqual([200])
  })

  it('selects nothing for a blank query', () => {
    expect(searchEvents(SEARCH_LEDGER, '   ', name, noLabel)).toEqual([])
  })
})
