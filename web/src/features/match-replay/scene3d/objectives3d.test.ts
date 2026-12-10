// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests — objectives3dModel: THE 3D'S OBJECTIVES FOLLOW THE 2D'S RULES.
 *
 * WHAT THIS FILE LOCKS DOWN:
 *  - the toggles: `show.objectives` alone drives everything, families follow their own;
 *  - zones joined to the catalog follow their activity and their owner;
 *  - a placed object's height hint comes from the carrier closest in time;
 *  - flag: in the hand of the located carrier, on the ground otherwise; skull and bomb: on the
 *    carrier, on the ground otherwise.
 */
import { describe, expect, it } from 'vitest'

import type { XY } from '@/lib/replay/replayLogic'
import type {
  ReplayBombCarry,
  ReplayDocumentReady,
  ReplayFlagCarryReady,
  ReplayObjectiveObjectReady,
  ReplayZoneStateReady,
} from '@/lib/replay/replayNormalize'

import type { ObjectiveElementReady } from '../layers/objectivesLayer'
import { zoneOwnershipOf } from './objectiveNavpointModel3d'
import {
  bombExplosionsOf,
  bombPlaceAt,
  carryHintAt,
  flagPlaceAt3d,
  looseObjectAt,
  markersToDraw,
  objectivesShown,
  prepareFlag,
  prepareObjectives,
  sideInkOf,
  skullPlaceAt,
  KOTH_ZONE_TYPE,
  STRONGHOLD_ZONE_TYPE,
  strongholdWallStateAt,
  zoneDisplayInkAt,
  zoneGlyphOf,
  zoneSpanAt,
  zoneWallKind,
  type ZoneInks,
} from './objectives3dModel'

const ALLY = 'ink-ally'
const ENEMY = 'ink-enemy'
const NEUTRAL = 'ink-neutral'

/** The viewed player is on team 0. */
const allegiance = { ofTeam: (t: number | null | undefined) => (t == null || t < 0 ? null : t === 0) }
const inks: ZoneInks = {
  inkOf: sideInkOf(allegiance, (ally) => (ally ? ALLY : ENEMY)),
  neutral: NEUTRAL,
}

function zone(over: Partial<ObjectiveElementReady> = {}): ObjectiveElementReady {
  return {
    role: 'zone', team: -1, x: 0, y: 0, z: 0, kind: 'zone', family: 'cylinder',
    halfX: 0, halfY: 0, radius: 2, fwd: { x: 1, y: 0 }, upZ: 0, downZ: 0, typeId: 0, ...over,
  }
}

const MARKER: ObjectiveElementReady = {
  role: 'flag_spawn', team: 0, x: 3, y: 3, z: 0, kind: 'marker', halfX: 0, halfY: 0, radius: 0, fwd: { x: 1, y: 0 }, upZ: 0, downZ: 0, typeId: 0,
}

function state(over: Partial<ReplayZoneStateReady> = {}): ReplayZoneStateReady {
  return { zoneRef: 0, spans: [], gauge: [], gaugeRamps: [], ...over }
}

function zoneDoc(states: ReplayZoneStateReady[], catalog: number): Pick<ReplayDocumentReady, 'zoneStates' | 'coverage'> {
  return { zoneStates: states, coverage: { zones: { catalog } } } as unknown as Pick<ReplayDocumentReady, 'zoneStates' | 'coverage'>
}

describe('objectivesShown', () => {
  it('with no families, show.objectives alone drives everything', () => {
    expect(Object.values(objectivesShown(false, null)).every((v) => !v)).toBe(true)
    expect(Object.values(objectivesShown(true, null)).every((v) => v)).toBe(true)
  })

  it('with families, each follows its own, and a skull on the ground stays visible', () => {
    const shown = objectivesShown(false, { flags: true, vipCrown: false, bombCarrier: true })
    expect(shown).toEqual({ zones: false, skullFree: true, flags: true, vipCrown: false, bombCarrier: true })
  })
})

describe('prepareObjectives', () => {
  it('joins states by zoneRef and reads the letter', () => {
    const p = prepareObjectives([zone(), zone({ x: 5 }), MARKER], zoneDoc([state({ zoneRef: 1, letterRank: 1 })], 2))
    expect(p.zones.map((z) => z.state?.zoneRef ?? null)).toEqual([null, 1])
    expect(p.zones.map((z) => z.letter)).toEqual([null, 'B'])
    expect(p.markers).toEqual([MARKER])
  })

  it('a CTF base gives way to the drawn flag model, the other markers stay', () => {
    const delivery = { ...MARKER, role: 'flag_delivery' }
    const other = { ...MARKER, role: 'bomb_spawn' }
    const markers = [MARKER, delivery, other]
    expect(markersToDraw(markers, true)).toEqual([other])
    expect(markersToDraw(markers, false)).toEqual(markers)
  })

  it('the skull spawn never draws a pole', () => {
    const spawn = { ...MARKER, role: 'oddball_spawn' }
    const other = { ...MARKER, role: 'bomb_spawn' }
    expect(markersToDraw([spawn, other], false)).toEqual([other])
    expect(markersToDraw([spawn, other], true)).toEqual([other])
  })

  it('an unjoinable catalog: no state', () => {
    const p = prepareObjectives([zone()], zoneDoc([state()], 3))
    expect(p.zones[0].state).toBeNull()
  })
})

/** A's feet are at z = 3 as long as they are alive (frames 0 to 100), B never has a height. */
const zOf = (xuid: string, f: number) => (xuid === 'A' && f >= 0 && f <= 100 ? 3 : null)

describe('carryHintAt', () => {
  it('reads the carrier closest in time, at the nearest bound', () => {
    const seen: number[] = []
    const spy = (x: string, f: number) => {
      seen.push(f)
      return zOf(x, f)
    }
    expect(carryHintAt([{ xuid: 'A', t0: 10, t1: 20 }, { xuid: 'B', t0: 60, t1: 70 }], 30, spy)).toBe(3)
    expect(seen).toEqual([20])
    expect(carryHintAt([], 30, zOf)).toBeNull()
  })
})

describe('flagPlaceAt3d', () => {
  const carry: ReplayFlagCarryReady = {
    team: 1,
    spans: [
      { state: 'home', t0: 0, t1: 9, x: 1, y: 1, xuid: null, returnProgress: [] },
      { state: 'carried', t0: 10, t1: 19, x: 1, y: 1, xuid: 'A', returnProgress: [] },
      { state: 'dropped', t0: 20, t1: 29, x: 4, y: 4, xuid: null, returnProgress: [] },
      { state: 'carried_open', t0: 30, t1: 40, x: 4, y: 4, xuid: 'A', returnProgress: [] },
    ],
  }
  const posOf = (xuid: string, f: number): XY | null => (xuid === 'A' && f < 35 ? { x: 9, y: 9 } : null)
  const flag = prepareFlag(carry)

  it('at home: on the floor of its base, at the height of the carrier closest in time', () => {
    expect(flagPlaceAt3d(flag, 5, posOf, zOf)).toEqual({ on: 'floor', at: { x: 1, y: 1 }, hint: 3 })
  })

  it('carried, dated or not: in the hand of its carrier', () => {
    expect(flagPlaceAt3d(flag, 15, posOf, zOf)).toEqual({ on: 'carrier', xuid: 'A' })
    expect(flagPlaceAt3d(flag, 32, posOf, zOf)).toEqual({ on: 'carrier', xuid: 'A' })
  })

  it('dropped: on the floor where it fell, at the height of the last carrier', () => {
    expect(flagPlaceAt3d(flag, 25, posOf, zOf)).toEqual({ on: 'floor', at: { x: 4, y: 4 }, hint: 3 })
  })

  it('carrier lost: free at his last known position', () => {
    expect(flagPlaceAt3d(flag, 38, posOf, zOf)).toEqual({ on: 'floor', at: { x: 9, y: 9 }, hint: 3 })
  })

  it('outside every span: nothing', () => {
    expect(flagPlaceAt3d(flag, 50, posOf, zOf)).toBeNull()
  })
})

describe('skullPlaceAt', () => {
  /** Two instant-lives at the same point: that is the pedestal. */
  const instant = (t: number): ReplayObjectiveObjectReady =>
    ({ t0: t, t1: t, pts: [{ t, x: 2, y: 2 }], family: 'skull', fr: '', en: '' })
  const lives = [instant(0), instant(50)]
  const carries = [{ xuid: 'A', t0: 10, t1: 20, closed: true }]
  const sources = { lives, carries, socle: { x: 2, y: 2 } }
  const posOf = (xuid: string): XY | null => (xuid === 'A' ? { x: 7, y: 7 } : null)

  it('carried by a located player: above them', () => {
    expect(skullPlaceAt(sources, 15, posOf, zOf)).toEqual({ on: 'carrier', xuid: 'A' })
  })

  it('at rest: on its pedestal, at the neighboring carrier\'s height', () => {
    expect(skullPlaceAt(sources, 30, posOf, zOf)).toEqual({ on: 'floor', at: { x: 2, y: 2 }, hint: 3 })
  })

  it('with no life and no carry: nothing', () => {
    expect(skullPlaceAt({ lives: [], carries: [], socle: null }, 30, posOf, zOf)).toBeNull()
  })

  it('thrown with heights (schema 152): between its samples and in the air, landing on its rest', () => {
    const thrown: ReplayObjectiveObjectReady = {
      t0: 30, t1: 32, family: 'skull', fr: '', en: '',
      pts: [{ t: 30, x: 0, y: 0, z: 6 }, { t: 31, x: 2, y: 0, z: 5 }, { t: 32, x: 3, y: 0, z: 1 }],
    }
    const s = { lives: [instant(0), thrown, instant(50)], carries, socle: { x: 2, y: 2 } }
    expect(skullPlaceAt(s, 30.5, posOf, zOf)).toEqual({
      on: 'floor', at: { x: 1, y: 0 }, hint: 3, fall: { z: 5.5, zRest: 1, rest: { x: 3, y: 0 } },
    })
    const rest = skullPlaceAt(s, 32, posOf, zOf)
    expect(rest).toEqual({ on: 'floor', at: { x: 3, y: 0 }, hint: 3, fall: { z: 1, zRest: 1, rest: { x: 3, y: 0 } } })
  })

  it('thrown without heights (older document): its last point, on the floor, as before', () => {
    const thrown: ReplayObjectiveObjectReady = {
      t0: 30, t1: 32, family: 'skull', fr: '', en: '',
      pts: [{ t: 30, x: 0, y: 0 }, { t: 31, x: 2, y: 0 }, { t: 32, x: 3, y: 0 }],
    }
    const s = { lives: [instant(0), thrown, instant(50)], carries, socle: { x: 2, y: 2 } }
    expect(skullPlaceAt(s, 30.5, posOf, zOf)).toEqual({ on: 'floor', at: { x: 0, y: 0 }, hint: 3 })
  })
})

describe('looseObjectAt', () => {
  const rest = { x: 4, y: 4 }
  const path = [{ t: 20, x: 0, y: 0, z: 10 }, { t: 21, x: 2, y: 2, z: 8 }, { t: 22, x: 4, y: 4, z: 2 }]

  it('interpolates x, y and z between two samples at the fractional frame', () => {
    const p = looseObjectAt(path, 20.25, rest)
    expect(p?.at).toEqual({ x: 0.5, y: 0.5 })
    expect(p?.fall.z).toBeCloseTo(9.5)
    expect(p?.fall.zRest).toBe(2)
  })

  it('at and after the last sample: the rest point, no height above it (the standing pose)', () => {
    for (const f of [22, 25]) {
      const p = looseObjectAt(path, f, rest)
      expect(p?.at).toEqual(rest)
      expect(p ? p.fall.z - p.fall.zRest : null).toBe(0)
    }
  })

  it('before the first sample: the first', () => {
    expect(looseObjectAt(path, 19.5, rest)).toEqual({ at: { x: 0, y: 0 }, fall: { z: 10, zRest: 2, rest } })
  })

  it('no samples, or samples without height: null (the caller keeps its old answer)', () => {
    expect(looseObjectAt([], 20, rest)).toBeNull()
    expect(looseObjectAt([{ t: 20, x: 0, y: 0 }], 20, rest)).toBeNull()
  })
})

describe('flagPlaceAt3d with a fall (schema 152)', () => {
  const span = (path?: { t: number; x: number; y: number; z: number }[]): ReplayFlagCarryReady => ({
    team: 0,
    spans: [
      { state: 'carried', t0: 10, t1: 19, x: 1, y: 1, xuid: 'A', returnProgress: [] },
      { state: 'dropped', t0: 20, t1: 29, x: 4, y: 4, xuid: null, returnProgress: [], path },
    ],
  })
  const posOf = (xuid: string): XY | null => (xuid === 'A' ? { x: 9, y: 9 } : null)
  const path = [{ t: 20, x: 0, y: 0, z: 10 }, { t: 21, x: 2, y: 2, z: 8 }, { t: 22, x: 4, y: 4, z: 2 }]

  it('mid-fall: between its samples, its height from the path', () => {
    const p = flagPlaceAt3d(prepareFlag(span(path)), 21.5, posOf, zOf)
    expect(p).toEqual({ on: 'floor', at: { x: 3, y: 3 }, hint: 3, fall: { z: 5, zRest: 2, rest: { x: 4, y: 4 } } })
  })

  it('at rest: the span point at zero height above it (the standing pose as before)', () => {
    const p = flagPlaceAt3d(prepareFlag(span(path)), 25, posOf, zOf)
    expect(p).toEqual({ on: 'floor', at: { x: 4, y: 4 }, hint: 3, fall: { z: 2, zRest: 2, rest: { x: 4, y: 4 } } })
  })

  it('no path (older document): at its rest from the drop, as before', () => {
    expect(flagPlaceAt3d(prepareFlag(span()), 20.5, posOf, zOf)).toEqual({ on: 'floor', at: { x: 4, y: 4 }, hint: 3 })
  })
})

describe('bombPlaceAt', () => {
  const carries: ReplayBombCarry[] = [{ xuid: 'A', t0: 10, t1: 20, closed: true }]
  const posOf = (xuid: string, f: number): XY | null => (xuid === 'A' && f <= 20 ? { x: 6, y: 6 } : null)

  it('carried: on its carrier; dropped: on the ground at the dropper\'s point', () => {
    expect(bombPlaceAt(carries, [], 15, posOf, zOf)).toEqual({ on: 'carrier', xuid: 'A' })
    expect(bombPlaceAt(carries, [], 30, posOf, zOf)).toEqual({ on: 'floor', at: { x: 6, y: 6 }, hint: 3 })
  })

  it('exploded, or with no trusted clock: no longer on the ground', () => {
    expect(bombPlaceAt(carries, [25], 30, posOf, zOf)).toBeNull()
    expect(bombPlaceAt(carries, null, 30, posOf, zOf)).toBeNull()
  })

  it('explosions are read from actions, sorted, guarded by the clock', () => {
    const objectives = [{ stat: 'bomb_detonations', t: 40 }, { stat: 'kills', t: 5 }, { stat: 'bomb_detonations', t: 12 }]
    const doc = { objectives, coverage: {} } as unknown as ReplayDocumentReady
    expect(bombExplosionsOf(doc)).toEqual([12, 40])
    const untrusted = { objectives, coverage: { originResolved: false } } as unknown as ReplayDocumentReady
    expect(bombExplosionsOf(untrusted)).toBeNull()
  })
})


describe('visibility and color of 3D objectives', () => {
  const prep = (role: string, st: ReplayZoneStateReady | null) =>
    prepareObjectives([zone({ role })], zoneDoc(st ? [st] : [], 1)).zones[0]

  it('only draws a hill during an active span, with its owner', () => {
    const st = state({ spans: [
      { t0: 10, t1: 19, owner: null, active: true },
      { t0: 20, t1: 29, owner: 0, active: true },
      { t0: 30, t1: 39, owner: 1, active: false },
    ], gauge: [{ t: 20, v: 0.5 }], gaugeRamps: [{ t0: 20, t1: 29, capturingTeam: 1 }] })
    const hill = prep('hill', st)
    expect(zoneDisplayInkAt(hill, 5, inks)).toBeNull()
    expect(zoneDisplayInkAt(hill, 15, inks)).toBe(NEUTRAL)
    expect(zoneDisplayInkAt(hill, 25, inks)).toBe(ALLY)
    expect(zoneDisplayInkAt(hill, 35, inks)).toBeNull()
    expect(zoneDisplayInkAt(prep('hill', null), 15, inks)).toBeNull()
    const unjoined = prepareObjectives([zone({ role: 'hill' })], zoneDoc([st], 2)).zones[0]
    expect(zoneDisplayInkAt(unjoined, 15, inks)).toBeNull()
  })

  it('shows a measured Strongholds zone, neutral or held, without inventing an absent state', () => {
    const st = state({ spans: [{ t0: 0, t1: 9, owner: null, active: false }, { t0: 10, t1: 19, owner: 1, active: false }] })
    const stronghold = prep('zone', st)
    expect(zoneDisplayInkAt(stronghold, 5, inks)).toBe(NEUTRAL)
    expect(zoneDisplayInkAt(stronghold, 15, inks)).toBe(ENEMY)
    expect(zoneDisplayInkAt(stronghold, 25, inks)).toBeNull()
    expect(zoneDisplayInkAt(prep('zone', null), 5, inks)).toBeNull()
  })
})

describe("the zone's game wall", () => {
  it("is chosen by the zone object's type, not its role", () => {
    expect(zoneWallKind(zone({ role: 'zone', typeId: KOTH_ZONE_TYPE }))).toBe('hill')
    expect(zoneWallKind(zone({ role: 'hill', typeId: STRONGHOLD_ZONE_TYPE }))).toBe('stronghold')
    expect(zoneWallKind(zone({ role: 'hill', typeId: 850884602 }))).toBe('flat') // Total Control Zone
    expect(zoneWallKind(zone({ role: 'hill', typeId: 0 }))).toBe('flat') // an older server
  })

  it('maps the zone state to the Strongholds wall inputs (neutral, capturing, captured)', () => {
    const st = state({
      spans: [{ t0: 0, t1: 9, owner: null, active: false }, { t0: 10, t1: 29, owner: 0, active: false }],
      gauge: [],
      gaugeRamps: [{ t0: 4, t1: 9, capturingTeam: 0 }, { t0: 20, t1: 24, capturingTeam: 1 }],
    })
    const z = prepareObjectives([zone({ role: 'zone', typeId: STRONGHOLD_ZONE_TYPE })], zoneDoc([st], 1)).zones[0]
    expect(strongholdWallStateAt(z, 2, inks, 0)).toEqual({ team: null, opposing: null, neutralCapturing: 0, capturingCaptured: 0, capturedContested: 0 })
    // The ramp holds `holdFrames` past its end, as the 2D's staircase.
    expect(strongholdWallStateAt(z, 6, inks, 0)).toEqual({ team: ALLY, opposing: null, neutralCapturing: 1, capturingCaptured: 0, capturedContested: 0 })
    expect(strongholdWallStateAt(z, 15, inks, 0)).toEqual({ team: ALLY, opposing: null, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 0 })
    // A ramp by the other side on a held zone is not the game's contested: the owner still shows.
    expect(strongholdWallStateAt(z, 22, inks, 0)).toEqual({ team: ALLY, opposing: null, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 0 })
    // No measured state: no wall.
    expect(strongholdWallStateAt(z, 40, inks, 0)).toBeNull()
  })

  /**
   * Live Fire Strongholds 19628ee2, zone B (its served zoneStates): Cobra (team 1) holds it while
   * Eagle (team 0) captures it (ramp capturingTeam 0), then Eagle holds it under a ramp naming
   * Cobra over its whole ownership. The wall's color must be the waypoint's owner color in both,
   * with personal colors (ally/enemy relative to the followed player) and with broadcast's
   * observer colors (each team keeps its plate color: the ally slot carries the followed team's).
   */
  describe('takes the waypoint owner color (19628ee2 zone B)', () => {
    const st = state({
      spans: [{ t0: 4741, t1: 5836, owner: 1, active: false }, { t0: 5837, t1: 6720, owner: 0, active: false }],
      gauge: [],
      gaugeRamps: [{ t0: 5536, t1: 5836, capturingTeam: 0 }, { t0: 5839, t1: 6719, capturingTeam: 1 }],
    })
    const z = prepareObjectives([zone({ role: 'strongholds_zone', typeId: STRONGHOLD_ZONE_TYPE })], zoneDoc([st], 1)).zones[0]
    const EAGLE_PLATE = 'ink-magenta'
    const COBRA_PLATE = 'ink-blue'
    const side = (allyTeam: number) => (t: number | null | undefined) => (t == null || t < 0 ? null : t === allyTeam)
    const modes: [string, (team: number | null | undefined) => boolean | null, (ally: boolean) => string][] = [
      // Personal colors, following an Eagle player: Eagle is ally.
      ['personal, following Eagle', side(0), (ally) => (ally ? ALLY : ENEMY)],
      // Personal colors, following a Cobra player: Cobra is ally.
      ['personal, following Cobra', side(1), (ally) => (ally ? ALLY : ENEMY)],
      // Observer colors, following Eagle: the ally slot carries Eagle's plate.
      ['observer, following Eagle', side(0), (ally) => (ally ? EAGLE_PLATE : COBRA_PLATE)],
      // Observer colors, following Cobra: the ally slot carries Cobra's plate.
      ['observer, following Cobra', side(1), (ally) => (ally ? COBRA_PLATE : EAGLE_PLATE)],
    ]
    for (const [name, ofTeam, teamWorldOf] of modes) {
      it(name, () => {
        const k: ZoneInks = { inkOf: sideInkOf({ ofTeam }, teamWorldOf), neutral: NEUTRAL }
        // The waypoint's ink for the owner: its ownership's slot (`zoneOwnershipOf`, friendly or enemy).
        const waypointInk = (owner: number) => teamWorldOf(zoneOwnershipOf(owner, ofTeam) === 'friendly')
        // 3:08.6 (frame 5715): Cobra holds B, Eagle is capturing it.
        expect(strongholdWallStateAt(z, 5715, k, 0)?.team).toBe(waypointInk(1))
        expect(strongholdWallStateAt(z, 5715, k, 0)?.capturedContested).toBe(0)
        // After Eagle's capture.
        expect(strongholdWallStateAt(z, 6000, k, 0)?.team).toBe(waypointInk(0))
        expect(strongholdWallStateAt(z, 6000, k, 0)?.capturedContested).toBe(0)
        // The flat or hill wall's ink (`zoneDisplayInkAt`) is the same owner color.
        expect(zoneDisplayInkAt(z, 5715, k)).toBe(waypointInk(1))
        expect(zoneDisplayInkAt(z, 6000, k)).toBe(waypointInk(0))
      })
    }
    it('the observer case reads as the plates: Cobra blue, then Eagle magenta', () => {
      const k: ZoneInks = { inkOf: sideInkOf({ ofTeam: side(0) },(ally) => (ally ? EAGLE_PLATE : COBRA_PLATE)), neutral: NEUTRAL }
      expect(strongholdWallStateAt(z, 5715, k, 0)).toEqual({ team: COBRA_PLATE, opposing: null, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 0 })
      expect(strongholdWallStateAt(z, 6000, k, 0)).toEqual({ team: EAGLE_PLATE, opposing: null, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 0 })
    })
  })

  it('never names a pusher the film does not: an unnamed ramp on a held zone stays captured', () => {
    const st = state({ spans: [{ t0: 0, t1: 9, owner: 1, active: false }], gauge: [], gaugeRamps: [{ t0: 0, t1: 9 }] })
    const z = prepareObjectives([zone({ typeId: STRONGHOLD_ZONE_TYPE })], zoneDoc([st], 1)).zones[0]
    expect(strongholdWallStateAt(z, 5, inks, 0)).toEqual({ team: ENEMY, opposing: null, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 0 })
  })
})

describe('zone waypoints on a Strongholds film', () => {
  // Live Fire Strongholds 19628ee2's served zones: three strongholds_zone, Stronghold Capture Zones.
  const zones = [
    zone({ role: 'strongholds_zone', typeId: STRONGHOLD_ZONE_TYPE, family: 'box', x: -2.4, y: 30.2 }),
    zone({ role: 'strongholds_zone', typeId: STRONGHOLD_ZONE_TYPE, x: 13.2, y: 21.4 }),
    zone({ role: 'strongholds_zone', typeId: STRONGHOLD_ZONE_TYPE, family: 'box', x: 22, y: 37.4 }),
  ]

  it('gives each lettered zone its control point and its owner from the zone state', () => {
    const states = [0, 1, 2].map((ref) => state({ zoneRef: ref, letterRank: ref, spans: [{ t0: 0, t1: 99, owner: ref === 1 ? 0 : null, active: false }] }))
    const p = prepareObjectives(zones, zoneDoc(states, 3))
    expect(p.zones.map(zoneGlyphOf)).toEqual(['a', 'b', 'c'])
    expect(p.zones.map((z) => zoneSpanAt(z, 50)?.owner ?? null)).toEqual([null, 0, null])
  })

  it('has no waypoint where the document publishes no zone state (19628ee2: catalog 3, no zoneStates)', () => {
    const p = prepareObjectives(zones, zoneDoc([], 3))
    expect(p.zones.map((z) => z.letter)).toEqual([null, null, null])
    expect(p.zones.map(zoneGlyphOf)).toEqual([null, null, null])
    expect(p.zones.map((z) => zoneSpanAt(z, 50))).toEqual([null, null, null])
  })

  it('a hill is the koth control point', () => {
    expect(zoneGlyphOf({ e: zone({ role: 'hill', typeId: KOTH_ZONE_TYPE }), letter: null })).toBe('koth')
  })
})