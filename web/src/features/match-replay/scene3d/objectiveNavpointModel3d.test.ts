// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  ballHiddenForViewer,
  carrierAffiliationOf,
  carrierImages,
  flagLabelFor,
  flagReturnFraction,
  flagReturnRemaining,
  FLAG_RESET_SECONDS,
  headClamped,
  navpointLift,
  objectiveImageFiles,
  objectiveImages,
  objectiveOwnershipOf,
  objectiveStyleOf,
  parseObjectiveAnchors,
  sideOf,
  zoneGlyphSprite,
  zoneImages,
  zoneOwnershipOf,
  type ObjectiveCarrierStyle,
  type ObjectiveNavpointStyle,
} from './objectiveNavpointModel3d'

const sprite = (file: string, z: number, color: string) => ({ file, width: 116, height: 116, z, color })

/** The style the HUD build writes (objective_navpoint_gamefiles_test.go's values). */
const STYLE: ObjectiveNavpointStyle = {
  states: {
    neutral: { fill: sprite('ObjectiveFill-neutral.png', 1, 'white'), outline: sprite('ObjectiveOutline-neutral.png', 2, 'white'), distanceColor: 'white' },
    enemy: { fill: sprite('ObjectiveFill-enemy.png', 1, 'enemy'), outline: sprite('ObjectiveOutline-enemy.png', 2, 'enemy'), distanceColor: 'enemy' },
    friendly: { fill: sprite('ObjectiveFill-friendly.png', 1, 'friendly'), outline: sprite('ObjectiveOutline-friendly.png', 2, 'friendly'), distanceColor: 'friendly' },
  },
  glyphs: { flag: sprite('ObjectiveGlyph-flag.png', 5, 'white'), ball: sprite('ObjectiveGlyph-ball.png', 5, 'white') },
  arrow: sprite('ObjectiveArrow.png', 0, 'white'),
  arrowOffset: 0,
  distanceOffsetY: 80,
  distanceSize: 32,
  distanceFont: 'Normative Pro Bold Italic',
}

/** The carrier navpoint the HUD build writes (objective_navpoint_gamefiles_test.go's values). */
const CARRIER: ObjectiveCarrierStyle = {
  offsetX: 0,
  offsetY: -125,
  states: {
    neutral: { fill: sprite('ObjectiveCarrierFill-neutral.png', 1, 'white'), outline: sprite('ObjectiveCarrierOutline-neutral.png', 2, 'white'), ring: sprite('ObjectiveCarrierOutline-neutral.png', 2, 'white') },
    enemy: { fill: sprite('ObjectiveCarrierFill-enemy.png', 1, 'enemy'), outline: sprite('ObjectiveCarrierOutline-enemy.png', 2, 'enemy'), ring: sprite('ObjectiveCarrierOutline-enemy.png', 2, 'enemy') },
    friendly: { fill: sprite('ObjectiveCarrierFill-friendly.png', 1, 'friendly'), outline: sprite('ObjectiveCarrierOutline-friendly.png', 2, 'friendly'), ring: sprite('ObjectiveCarrierOutline-friendly.png', 2, 'friendly') },
  },
  glyphs: { flag: { ...sprite('ObjectiveCarrierGlyph-flag.png', 5, ''), width: 96, height: 96 }, ball: { ...sprite('ObjectiveCarrierGlyph-ball.png', 5, ''), width: 96, height: 96 } },
  zOffset: 0.3,
  headClamp: 0.125,
}

describe('objective waypoint model', () => {
  it('accepts the served style and refuses a partial one', () => {
    expect(objectiveStyleOf(STYLE)).toEqual({ ...STYLE, carrier: null })
    expect(objectiveStyleOf(null)).toBeNull()
    expect(objectiveStyleOf({ ...STYLE, glyphs: { flag: STYLE.glyphs.flag } })).toBeNull()
    expect(objectiveStyleOf({ ...STYLE, states: { ...STYLE.states, friendly: undefined } })).toBeNull()
  })

  it('reads the side as the ownership state', () => {
    expect(sideOf(true)).toBe('friendly')
    expect(sideOf(false)).toBe('enemy')
    expect(sideOf(null)).toBe('neutral')
  })

  it('owns a flag by its team, carried or not, and never the ball', () => {
    const ofTeam = (t: number) => (t === 0 ? true : t === 1 ? false : null)
    expect(objectiveOwnershipOf({ kind: 'flag', team: 0, carrier: null }, ofTeam)).toBe('friendly')
    expect(objectiveOwnershipOf({ kind: 'flag', team: 1, carrier: 'mate' }, ofTeam)).toBe('enemy')
    expect(objectiveOwnershipOf({ kind: 'flag', team: 5, carrier: null }, ofTeam)).toBe('neutral')
    expect(objectiveOwnershipOf({ kind: 'ball', team: null, carrier: null }, ofTeam)).toBe('neutral')
    expect(objectiveOwnershipOf({ kind: 'ball', team: null, carrier: 'foe' }, ofTeam)).toBe('neutral')
  })

  it('sides a flag carrier by the carrier, the ball carrier neutral', () => {
    const ofXuid = (x: string) => (x === 'mate' ? true : x === 'foe' ? false : null)
    expect(carrierAffiliationOf('flag', 'mate', ofXuid)).toBe('friendly')
    expect(carrierAffiliationOf('flag', 'foe', ofXuid)).toBe('enemy')
    expect(carrierAffiliationOf('flag', 'who', ofXuid)).toBe('neutral')
    expect(carrierAffiliationOf('ball', 'mate', ofXuid)).toBe('neutral')
  })

  it('stacks the fill, the outline and the glyph in z-order', () => {
    expect(objectiveImages(STYLE, 'friendly', 'ball').map((s) => s.file)).toEqual(['ObjectiveFill-friendly.png', 'ObjectiveOutline-friendly.png', 'ObjectiveGlyph-ball.png'])
    expect(carrierImages(CARRIER, 'enemy', 'flag').map((s) => s.file)).toEqual(['ObjectiveCarrierFill-enemy.png', 'ObjectiveCarrierOutline-enemy.png', 'ObjectiveCarrierOutline-enemy.png', 'ObjectiveCarrierGlyph-flag.png'])
  })

  it('lists every image once', () => {
    expect(objectiveImageFiles(STYLE)).toHaveLength(9)
    expect(objectiveImageFiles(objectiveStyleOf({ ...STYLE, carrier: CARRIER })!)).toHaveLength(17)
  })

  it('keeps a whole carrier and drops a partial one', () => {
    expect(objectiveStyleOf({ ...STYLE, carrier: CARRIER })?.carrier).toBe(CARRIER)
    expect(objectiveStyleOf({ ...STYLE, carrier: { ...CARRIER, glyphs: { flag: CARRIER.glyphs.flag } } })?.carrier).toBeNull()
    expect(objectiveStyleOf(STYLE)?.carrier).toBeNull()
  })

  it('lifts by the object offset times the scale plus the script offset', () => {
    const style = { ...STYLE, navpointOffsetScale: 0.328084, objects: { flag: { id: '2a392328', navpointOffset: 0, scriptOffset: 0 }, ball: { id: '0017592c', navpointOffset: -0.25, scriptOffset: 0.1 } } }
    expect(navpointLift(style, 'flag')).toBe(0)
    expect(navpointLift(style, 'ball')).toBeCloseTo(0.1 - 0.25 * 0.328084, 6)
    expect(navpointLift(STYLE, 'ball')).toBe(0)
  })

  it('hides the ball waypoint only for its carrier seen in first person', () => {
    // By player: a carrier in a later life rides another biped slot than his first track's.
    expect(ballHiddenForViewer('ball', 'carrier', 'carrier')).toBe(true)
    expect(ballHiddenForViewer('ball', 'viewer', 'carrier')).toBe(false)
    expect(ballHiddenForViewer('ball', null, 'carrier')).toBe(false)
    expect(ballHiddenForViewer('ball', 'carrier', null)).toBe(false)
    expect(ballHiddenForViewer('flag', 'carrier', 'carrier')).toBe(false)
  })

  it('keeps an anchor within the clamp above the head', () => {
    expect(headClamped(0.73, 0.7, 0.125)).toBe(0.73)
    expect(headClamped(0.73, 0.5, 0.125)).toBe(0.625)
    expect(headClamped(0.73, null, 0.125)).toBe(0.73)
  })

  it('reads the anchors out of the weapon index', () => {
    const marker = (bone: string) => ({ bone, position: [0, 0.73, 0], rotation: [0, 0, 0, 1] })
    const doc = {
      navpoint_markers: { '2a392328': [[0, 0.7347, 0], [0, 1.0879, 0]], '0017592c': [[0, 0, 0]] },
      body_markers: { chud_nav_point: [marker('b_pedestal')], head: [marker('b_head')] },
      held_equipment: {},
    }
    const a = parseObjectiveAnchors(doc)!
    expect(a.objects.get('2a392328')?.y).toBeCloseTo(0.7347)
    expect(a.objects.get('0017592c')?.length()).toBe(0)
    expect(a.chud?.bone).toBe('b_pedestal')
    expect(a.head?.bone).toBe('b_head')
    expect(parseObjectiveAnchors({ body_markers: {} })).toBeNull()
  })
})

describe('zone waypoint', () => {
  const zoned: ObjectiveNavpointStyle = { ...STYLE, zoneGlyphs: { koth: sprite('ObjectiveZoneGlyph-koth.png', 5, 'white'), a: sprite('ObjectiveZoneGlyph-a.png', 5, 'white') } }
  it('reads the owner as the viewpoint sees it, nobody as neutral', () => {
    expect(zoneOwnershipOf(null, () => true)).toBe('neutral')
    expect(zoneOwnershipOf(0, (t) => t === 0)).toBe('friendly')
    expect(zoneOwnershipOf(1, (t) => t === 0)).toBe('enemy')
    expect(zoneOwnershipOf(1, () => null)).toBe('neutral')
  })
  it('stacks the shape under the control point glyph, and serves its file', () => {
    const g = zoneGlyphSprite(zoned, 'a')
    expect(g?.file).toBe('ObjectiveZoneGlyph-a.png')
    expect(zoneGlyphSprite(zoned, 'b')).toBeNull()
    expect(zoneGlyphSprite(STYLE, 'koth')).toBeNull()
    expect(zoneImages(zoned, 'enemy', g!).map((s) => s.file)).toEqual(['ObjectiveFill-enemy.png', 'ObjectiveOutline-enemy.png', 'ObjectiveZoneGlyph-a.png'])
    expect(objectiveImageFiles(zoned)).toContain('ObjectiveZoneGlyph-koth.png')
  })
})

describe('flag waypoint label and return gauge', () => {
  it('shows the parcel word for each state and side', () => {
    expect(flagLabelFor('home', 'friendly', false)).toBe('DEFEND')
    expect(flagLabelFor('home', 'friendly', true)).toBe('DELIVER')
    expect(flagLabelFor('home', 'enemy', false)).toBe('CAPTURE')
    expect(flagLabelFor('home', 'enemy', true)).toBe('CAPTURE')
    expect(flagLabelFor('dropped', 'friendly', false)).toBe('RETURN')
    expect(flagLabelFor('dropped', 'enemy', false)).toBe('RETURN')
    expect(flagLabelFor('carried', 'friendly', false)).toBe('DEFEND')
    expect(flagLabelFor('carried', 'enemy', false)).toBe('CAPTURE')
    expect(flagLabelFor('home', 'neutral', false)).toBe('')
  })

  it('uses the film gauge when published, clamped', () => {
    expect(flagReturnFraction(0.4, 0, 999, 1000 / 60)).toBe(0.4)
    expect(flagReturnFraction(1.3, 0, 0, 1000 / 60)).toBe(1)
    expect(flagReturnFraction(-0.1, 0, 0, 1000 / 60)).toBe(0)
  })

  it('without a gauge, fills over the reset seconds at rate 1', () => {
    const fi = 1000 / 30
    expect(flagReturnFraction(null, 100, 100, fi)).toBe(0)
    expect(flagReturnFraction(null, 100, 100 + 30 * (FLAG_RESET_SECONDS / 2), fi)).toBeCloseTo(0.5, 6)
    expect(flagReturnFraction(null, 100, 100 + 30 * FLAG_RESET_SECONDS * 2, fi)).toBe(1)
    expect(flagReturnFraction(null, null, 100, fi)).toBeNull()
    expect(flagReturnFraction(null, 100, 50, fi)).toBe(0)
  })

  it('before the first film reading the ring runs at the CTF mode\'s 24 s, so it does not jump at that reading', () => {
    // Ranked films: the first reading is 0.021, about 1 s after the drop.
    expect(flagReturnFraction(null, 0, 60, 1000 / 60)).toBeCloseTo(1 / 24, 6)
    expect(Math.abs(flagReturnFraction(null, 0, 60, 1000 / 60)! - 0.021)).toBeLessThan(0.03)
  })

  it('the drawn return meter is the remaining share: full at the drop, empty at the return', () => {
    const fi = 1000 / 30
    expect(flagReturnRemaining(null, 100, 100, fi)).toBe(1)
    expect(flagReturnRemaining(null, 100, 100 + 30 * (FLAG_RESET_SECONDS / 2), fi)).toBeCloseTo(0.5, 6)
    expect(flagReturnRemaining(null, 100, 100 + 30 * FLAG_RESET_SECONDS * 2, fi)).toBe(0)
    expect(flagReturnRemaining(0.25, 0, 0, fi)).toBe(0.75)
    expect(flagReturnRemaining(1.3, 0, 0, fi)).toBe(0)
    expect(flagReturnRemaining(null, null, 100, fi)).toBeNull()
  })
})