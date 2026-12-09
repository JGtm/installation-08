// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * exportMedalFeed — the personal feed (running score, medal rows, "Killed <name>" with its band) in
 * a video frame. The same reads as the live HUD's `ReplayKillPopup3d` (`readKillPopups`,
 * `readComboScore`: pure functions of the FILM frame) and the same layout constants
 * (`MEDAL_FEED`, on the 2160-row HUD canvas) and text styles (`GAME_TEXT`), painted on the frame's
 * canvas instead of laid out in the page. `hudAlpha` is the HUD Opacity, as the live feed takes it.
 */
import { resolveToken } from '@/lib/accessibility/resolveToken'
import { displayPlayerName } from '@/lib/players/displayName'
import { KILL_POPUP_SECONDS, type ComboScore, type KillPopup } from '../model/hud3d_logic'
import { KILL_BAND_LINEAR, MEDAL_FEED, killBandAt } from '../model/medalFeed'
import { REPLAY_TEXT, type ReplayLocale } from '../i18n/i18n'
import { GAME_TEXT, HUD_CANVAS_ROWS, HUD_FONT_FAMILY, HUD_SCORE_FONT_FAMILY, type GameTextStyle } from '../ui/hudFonts'
import { cuiInk } from '../ui/hudColors'
import { medalLabel } from '../ui/MedalBadges'

/** The list's `prop_max_item_count` (as `ReplayKillPopup3d`). */
const MAX_ITEMS = 5

type Item =
  | { kind: 'medal'; label: string; imageUrl?: string | null; alpha: number }
  | { kind: 'killed'; name: string; victimAlly: boolean | null; alpha: number; life: number }

/** The canvas font of a game text style at `unit` px per HUD canvas row (`gameTextCss`'s face). */
function fontOf(s: GameTextStyle, unit: number): string {
  return `${s.weight} ${s.size * unit}px ${s.family === 'Industry' ? HUD_SCORE_FONT_FAMILY : HUD_FONT_FAMILY}`
}

/** A team's color as the live feed's `teamTokenCssVar`, resolved for a canvas. */
function teamInk(ally: boolean | null): string {
  // The neutral side: the page's muted ink (`teamTokenCssVar`'s NEUTRAL_TEAM_COLOR, var(--muted-foreground)).
  if (ally === null) return getComputedStyle(document.documentElement).getPropertyValue('--muted-foreground').trim()
  return resolveToken(ally ? 'team-ally' : 'team-enemy')
}

/**
 * paintMedalFeed paints the feed on `ctx` in the view's logical units (`w` x `h`). Returns the
 * number of rows painted (score row included), for tests.
 */
export function paintMedalFeed(ctx: CanvasRenderingContext2D, view: { width: number; height: number }, popups: readonly KillPopup[], combo: ComboScore | null, locale: ReplayLocale, images: ReadonlyMap<string, CanvasImageSource>, hudAlpha = 1): number {
  if (popups.length === 0 && !combo) return 0
  const { width: w, height: h } = view
  const unit = h / HUD_CANVAS_ROWS
  const t = REPLAY_TEXT[locale]
  const [before, after = ''] = t.killPopupVictimFmt('\u0000').split('\u0000')
  const lifeMs = KILL_POPUP_SECONDS * 1000
  const items: Item[] = popups.flatMap(({ kill, opacity, ageMs, victimAlly }): Item[] => [
    ...[...(kill.medals ?? [])].reverse().map((m): Item => ({ kind: 'medal', label: medalLabel(m), imageUrl: m.imageUrl, alpha: opacity * hudAlpha })),
    ...(kill.victimGamertag ? [{ kind: 'killed', name: displayPlayerName(kill.victimGamertag, kill.victimXuid), victimAlly, alpha: opacity * hudAlpha, life: ageMs / lifeMs } as Item] : []),
  ]).slice(0, MAX_ITEMS)
  const right = w / 2 - MEDAL_FEED.rightOfCenter * unit
  let y = h / 2 - MEDAL_FEED.aboveCenter * unit
  let rows = 0
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  if (combo) {
    const s = GAME_TEXT.comboScore
    ctx.font = fontOf(s, unit)
    ctx.letterSpacing = `${(s.tracking / 1000) * s.size * unit}px`
    ctx.shadowColor = 'transparent'
    ctx.globalAlpha = Math.min(1, combo.opacity * hudAlpha)
    ctx.fillStyle = '#fff'
    const text = String(combo.total)
    const x = right - MEDAL_FEED.scoreInsetRight * unit - ctx.measureText(text).width
    // The row's bottom holds the line box (`scoreLeading`), the text centered in it.
    ctx.fillText(text, x, y + (MEDAL_FEED.scoreRowHeight - MEDAL_FEED.scoreLeading / 2) * unit)
    y += MEDAL_FEED.scoreRowHeight * unit
    rows++
  }
  const s = GAME_TEXT.medalRow
  const pad = MEDAL_FEED.text
  const spanH = (pad.top + pad.leading + pad.bottom) * unit
  const bandInk = cuiInk(KILL_BAND_LINEAR)
  for (const [i, item] of items.entries()) {
    if (i > 0) y += MEDAL_FEED.gutter * unit
    const cy = y + (MEDAL_FEED.itemHeight * unit) / 2
    ctx.font = fontOf(s, unit)
    ctx.letterSpacing = `${(s.tracking / 1000) * s.size * unit}px`
    const parts = item.kind === 'medal' ? [{ text: item.label, ink: '#fff' }] : [{ text: before, ink: '#fff' }, { text: item.name, ink: teamInk(item.victimAlly) }, { text: after, ink: '#fff' }]
    const textW = parts.reduce((sum, p) => sum + (p.text ? ctx.measureText(p.text).width : 0), 0)
    const iconLeft = right - MEDAL_FEED.iconBox * unit
    const spanRight = iconLeft - MEDAL_FEED.iconGap * unit
    const spanW = (pad.left + pad.right) * unit + textW
    const spanLeft = spanRight - spanW
    const spanTop = cy - spanH / 2
    // The "Killed" line's additive band behind its text (`killBandAt`), as `plus-lighter`.
    const band = item.kind === 'killed' ? killBandAt(item.life) : null
    if (band && band.scaleX > 0) {
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = Math.min(1, band.opacity * item.alpha)
      ctx.fillStyle = bandInk
      const bw = spanW * band.scaleX
      ctx.fillRect(spanLeft + (spanW - bw) * band.pivotX, spanTop, bw, spanH)
      ctx.restore()
    }
    // The text, its drop shadow (3, 3) at the screen's color (`MEDAL_FEED.shadowAlpha`).
    ctx.globalAlpha = Math.min(1, item.alpha)
    ctx.shadowColor = `rgba(0, 0, 0, ${MEDAL_FEED.shadowAlpha})`
    ctx.shadowOffsetX = ctx.shadowOffsetY = 3 * unit * ((ctx.getTransform?.().a) || 1)
    ctx.shadowBlur = 0
    let x = spanLeft + pad.left * unit
    const textY = spanTop + (pad.top + pad.leading / 2) * unit
    for (const p of parts) {
      if (!p.text) continue
      ctx.fillStyle = p.ink
      ctx.fillText(p.text, x, textY)
      x += ctx.measureText(p.text).width
    }
    ctx.shadowColor = 'transparent'
    // The medal's icon, 1.8 em, contained and centered in its 105-unit box.
    const img = item.kind === 'medal' && item.imageUrl ? images.get(item.imageUrl) as (CanvasImageSource & { width: number; height: number }) | undefined : undefined
    if (img && img.width > 0 && img.height > 0) {
      const box = 1.8 * s.size * unit
      const k = Math.min(box / img.width, box / img.height)
      const iw = img.width * k, ih = img.height * k
      ctx.drawImage(img, iconLeft + (MEDAL_FEED.iconBox * unit - iw) / 2, cy - ih / 2, iw, ih)
    }
    y += (MEDAL_FEED.itemHeight + MEDAL_FEED.itemMarginBottom) * unit
    rows++
  }
  ctx.restore()
  return rows
}
