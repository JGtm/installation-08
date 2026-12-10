// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  DAMAGE_HARDLIGHT,
  DAMAGE_KINETIC,
  DAMAGE_MELEE,
  DAMAGE_NONE,
  DAMAGE_TYPE_COLOR,
  damageGlyphUrl,
  damageTypeForIconUrl,
  iconIndexFromUrl,
  iconUrlForWeapId,
  promptIconOf,
  weapIconUrls,
} from './damageTypeGlyph'

describe('weap icon lookup', () => {
  // The built set's own entries for index 26 (the flag's UI display sprite index).
  const entries = [
    { index: 26, style: 'contour', file: 'contour-26.png', tags_weap: ['0000398f', '2a392328'] },
    { index: 26, style: 'silhouette', file: 'silhouette-26.png', tags_weap: ['0000398f', '2a392328'] },
    { index: 26, style: 'killfeed', file: 'killfeed-26.png' },
  ]
  const byWeap = weapIconUrls(entries)

  it('maps each weap tag to its contour icon only', () => {
    expect(byWeap.get('2a392328')).toBe('/static/weapons-assets/halo_infinite/jeu/contour-26.png')
    expect(byWeap.size).toBe(2)
  })

  it('reads a weapon id in any case, with or without 0x', () => {
    expect(iconUrlForWeapId('0x2A392328', byWeap)).toBe('/static/weapons-assets/halo_infinite/jeu/contour-26.png')
    expect(iconUrlForWeapId('2a392328', byWeap)).toBe('/static/weapons-assets/halo_infinite/jeu/contour-26.png')
    expect(iconUrlForWeapId('0x12345678', byWeap)).toBeNull()
    expect(iconUrlForWeapId('repulsor', byWeap)).toBeNull()
  })

  it('the prompt keeps a label icon and gives the unlabeled flag its tinted weap icon', () => {
    expect(promptIconOf({ img: '/x/contour-03.png', tinted: false }, '0x2A392328', byWeap)).toEqual({ img: '/x/contour-03.png', tinted: false })
    expect(promptIconOf({}, '0x2A392328', byWeap)).toEqual({ img: '/static/weapons-assets/halo_infinite/jeu/contour-26.png', tinted: true })
    expect(promptIconOf({}, 'repulsor', byWeap)).toBeNull()
  })
})

describe('iconIndexFromUrl', () => {
  it('reads the atlas index off any of the four built icon styles', () => {
    expect(iconIndexFromUrl('/static/weapons-assets/halo_infinite/jeu/contour-07.png')).toBe(7)
    expect(iconIndexFromUrl('/static/weapons-assets/halo_infinite/jeu/silhouette-33.png')).toBe(33)
    expect(iconIndexFromUrl('/static/weapons-assets/halo_infinite/jeu/hudline-02.png')).toBe(2)
    expect(iconIndexFromUrl('/static/weapons-assets/halo_infinite/jeu/hudbody-02.png')).toBe(2)
  })

  it('is null for a URL with no baked-in index, or none at all', () => {
    expect(iconIndexFromUrl('/static/weapons-assets/halo_infinite/Melee.png')).toBeNull()
    expect(iconIndexFromUrl(undefined)).toBeNull()
    expect(iconIndexFromUrl(null)).toBeNull()
  })
})

describe('damageTypeForIconUrl', () => {
  const byIndex = new Map([[1, DAMAGE_KINETIC], [33, DAMAGE_HARDLIGHT]])

  it('looks the URL\'s atlas index up in the built index', () => {
    expect(damageTypeForIconUrl('/jeu/contour-01.png', byIndex)).toBe(DAMAGE_KINETIC)
    expect(damageTypeForIconUrl('/jeu/silhouette-33.png', byIndex)).toBe(DAMAGE_HARDLIGHT)
  })

  it('is null for an index the built set has no entry for, or no index at all', () => {
    expect(damageTypeForIconUrl('/jeu/contour-99.png', byIndex)).toBeNull()
    expect(damageTypeForIconUrl(undefined, byIndex)).toBeNull()
  })
})

describe('DAMAGE_TYPE_COLOR', () => {
  it('has no color for None or Melee/Fist (the game hides the glyph box for both)', () => {
    expect(DAMAGE_TYPE_COLOR[DAMAGE_NONE]).toBeUndefined()
    expect(DAMAGE_TYPE_COLOR[DAMAGE_MELEE]).toBeUndefined()
  })

  it('has one of the five confirmed colors for every other type', () => {
    expect(DAMAGE_TYPE_COLOR[DAMAGE_KINETIC]).toBe('#e4b318')
  })
})

describe('damageGlyphUrl', () => {
  it('names the boxed glyph atlas frame, zero-padded', () => {
    expect(damageGlyphUrl(1)).toBe('/static/weapons-assets/halo_infinite/jeu/dmgtile-01.png')
    expect(damageGlyphUrl(0)).toBe('/static/weapons-assets/halo_infinite/jeu/dmgtile-00.png')
  })
})
