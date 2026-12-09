// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The export's HUD metrics against the live HUD's own layout: a 1080-row frame exported from a
 * 1080 CSS px view must size and place each layer exactly as the app does (font size, weight,
 * tracking and anchor), read from the app's rendered styles, not from a copy of its numbers.
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ReplayHudFeed3d } from '../ui/ReplayHudFeed3d'
import { killFeedRowHeight, killFeedRowTop, type readKillFeed } from '../model/hud3d_logic'
import { CALLOUT_LABEL } from '../model/mapCallouts'
import { GAME_TEXT, gameTextCss } from '../ui/hudFonts'
import { killFeedText, placeText } from './exportHud'

const VIEW = 1080

/** A CSS length in px at a 1080 view: `cqh` on the view's height, `em` on `em`, `%` on `of`. */
function px(value: string, em: number, of = VIEW): number {
  const n = parseFloat(value)
  if (value.endsWith('cqh')) return (n * VIEW) / 100
  if (value.endsWith('em')) return n * em
  if (value.endsWith('%')) return (n * of) / 100
  if (value.endsWith('px')) return n
  return n * em // a unitless line height
}

describe('the export kill feed equals the live feed at a 1080 view and a 1080 frame', () => {
  const fil = [0, 1].map((i) => ({ kill: { replayMs: i, xuid: 'a', victimXuid: 'b', victimGamertag: 'Bravo', weaponImageUrl: '/w.png' }, opacity: 1, mine: false, killer: true, victim: false })) as unknown as ReturnType<typeof readKillFeed>
  const list = () => render(<ReplayHudFeed3d fil={fil} locale="en" />).container.querySelector('[role="list"]') as HTMLElement

  it('text: size, weight and tracking', () => {
    const style = list().style
    const fontPx = px(style.fontSize, 0)
    const text = killFeedText(VIEW)
    // The CSS writes the cqh to 4 decimals (`canvasCqh`): equal within that rounding.
    expect(text.px).toBeCloseTo(fontPx, 3)
    expect(text.font.startsWith(`${style.fontWeight} ${text.px}px`)).toBe(true)
    expect(parseFloat(text.letterSpacing)).toBeCloseTo(px(style.letterSpacing, fontPx), 3)
  })

  it('anchor: each row\'s center from the list\'s top, gap, line height and padding', () => {
    const el = list()
    const fontPx = px(el.style.fontSize, 0)
    const row = el.querySelector('[role="listitem"]') as HTMLElement
    const [padY] = row.style.padding.split(' ')
    const lineHeight = px(el.style.lineHeight, fontPx)
    const rowHeight = 2 * px(padY, fontPx) + lineHeight
    const top = px(el.style.top, fontPx)
    expect(killFeedRowHeight(fontPx)).toBeCloseTo(rowHeight, 6)
    for (const i of [0, 1, 3]) {
      const center = top + i * (rowHeight + px(el.style.gap, fontPx)) + rowHeight / 2
      expect(killFeedRowTop(VIEW, fontPx, i) + killFeedRowHeight(fontPx) / 2).toBeCloseTo(center, 6)
    }
    expect(el.style.left).toBe('3%')
  })
})

describe('the export place label equals the live label at a 1080 view and a 1080 frame', () => {
  it('text: size, weight, tracking; anchor: left and bottom of the view', () => {
    // The live label's own style object (`ReplayHud3d`, `data-hud-callout`), rendered.
    const el = render(<div data-hud-callout style={{ position: 'absolute', left: `${CALLOUT_LABEL.left * 100}%`, bottom: `${CALLOUT_LABEL.bottom * 100}%`, lineHeight: 1, ...gameTextCss(GAME_TEXT.place) }}>YELLOW TOWER</div>).container.firstElementChild as HTMLElement
    const fontPx = px(el.style.fontSize, 0)
    const text = placeText(VIEW)
    expect(text.px).toBeCloseTo(fontPx, 3)
    expect(text.font.startsWith(`${el.style.fontWeight} ${text.px}px`)).toBe(true)
    expect(parseFloat(text.letterSpacing)).toBeCloseTo(px(el.style.letterSpacing, fontPx), 3)
    expect(el.style.left).toBe('3%')
    expect(el.style.bottom).toBe('6%')
  })
})
