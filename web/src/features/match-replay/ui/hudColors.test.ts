// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { cuiInk, hudTokens } from './hudColors'
import { canvasCqh, GAME_TEXT, gameTextCss } from './hudFonts'

describe('cuiInk', () => {
  it('shows the 8-bit value itself: pack, vertex sRGB decode and display encode cancel', () => {
    expect(cuiInk('#8dc8ff')).toBe('#8dc8ff')
    expect(cuiInk('#FFB83F')).toBe('#ffb83f')
  })
  it('keeps black and white', () => {
    expect(cuiInk('#000000')).toBe('#000000')
    expect(cuiInk('#ffffff')).toBe('#ffffff')
  })
})

describe('hudTokens', () => {
  it('passes every served color through and leaves the weapon corner to its chain (weaponCornerInk)', () => {
    const t = hudTokens({ primary: '#8dc8ff', warning: '#ffb83f', critical: '#ff3e3e', overshield: '#fae58d', power: '#e2bc52', waypoint: '#499eea' })
    expect(t['--replay-hud-weapon']).toBeUndefined()
    expect(t['--replay-hud-on-dark']).toBe('#8dc8ff')
    expect(t['--replay-hud-weapon-mag']).toBeUndefined()
    expect(t['--replay-hud-shield-alert']).toBe(cuiInk('#ff3e3e'))
  })
})

describe('gameTextCss', () => {
  it('sizes a 2160-row canvas length on the view height', () => {
    expect(canvasCqh(36)).toBe('1.6667cqh')
    expect(canvasCqh(2160)).toBe('100cqh')
  })
  it('writes the kill feed in Industry Demi 36 with its tracking and shadow', () => {
    const css = gameTextCss(GAME_TEXT.killFeed)
    expect(css.fontFamily.startsWith('Industry')).toBe(true)
    expect(css.fontWeight).toBe(600)
    expect(css.fontSize).toBe('1.6667cqh')
    expect(css.letterSpacing).toBe('0.02em')
    expect(css.textTransform).toBeUndefined()
    expect(css.textShadow).toBe('0cqh 0.1389cqh 0 #000')
  })
  it('upper-cases the place name', () => {
    expect(gameTextCss(GAME_TEXT.place).textTransform).toBe('uppercase')
  })
})
