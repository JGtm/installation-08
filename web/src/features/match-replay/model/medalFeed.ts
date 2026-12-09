// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * medalFeed.ts — the first-person personal feed (points, medal rows, the "Killed <name>" line) as
 * its CUI screens declare it: cusc c3e4d873 (`medalfeedandscorecombofeeddc`, Res4k), its list item
 * cusc 89e6074b (`combofeeditem`), and the HUD canvas template e84a6b22 (3840 x 2160, 120 units of
 * padding left and right). Read with the Library's `libtool cui c3e4d873`. Lengths are units of the
 * 3840 x 2160 canvas (`canvasCqh` turns them into the view's height). Alignment is the reticle
 * code's reading (`reticleScreens.layoutBox`, seen on the BR75): 0 left/top, 0.5 center, 1
 * right/bottom, -1 stretch.
 */
import { evalTrack } from './reticleScreens'

/** The HUD canvas's center (template e84a6b22's 3840 x 2160 container). */
const CANVAS_CENTER_X = 1920
const CANVAS_CENTER_Y = 1080

/**
 * The feed's stack `#72153660` (c3e4d873): alignment 0 / 0, margin_left 900, margin_top 870,
 * width 500, inside the canvas container's 120-unit left padding. Its box is x 1020..1520, top 870.
 */
const STACK_LEFT = 120 + 900
const STACK_WIDTH = 500
const STACK_TOP = 870

export const MEDAL_FEED = {
  /** The list's right edge (1520), this far left of the canvas center: 400. */
  rightOfCenter: CANVAS_CENTER_X - (STACK_LEFT + STACK_WIDTH),
  /** The stack's top (870), this far above the canvas center: 210. */
  aboveCenter: CANVAS_CENTER_Y - STACK_TOP,
  /** The points row `#c7ec0fc7`: 92 tall (its parent `#ee8dcfee` resizes its height to it). */
  scoreRowHeight: 92,
  /**
   * The points text `#3bcd3981` is 397 wide at alignment 0 in the 550-wide `#d8e8343a` from the
   * stack's left edge, its text right-aligned (text alignment 2, INFERRED right): it ends at 1417,
   * 103 short of the list's right edge.
   */
  scoreInsetRight: STACK_WIDTH - 397,
  /** The points text's leading (`prop_text_leading_vertical`). */
  scoreLeading: 64,
  /** An item `#d582d845` (89e6074b): 80 tall, right-aligned in the 500-wide list. */
  itemHeight: 80,
  /** The list item widget `#6a3a8c41`'s bottom margin. */
  itemMarginBottom: 5,
  /** The list `#112a4deb`'s `gutterheight`. */
  gutter: 9,
  /**
   * The item text `#55a9de5a` with c3e4d873's overrides: margins left 15, right 5, top 5, bottom 10;
   * leading 34. Its container `#51bc0be7` resizes to it, and the band fills that container.
   */
  text: { left: 15, right: 5, top: 5, bottom: 10, leading: 34 },
  /**
   * The medal icon's container `#be91f6ca`: 105 x 105 with a 30 left margin, right of the text. It
   * does not collapse when hidden (`prop_collapse_when_not_visible` 0), so the "Killed" line keeps
   * its room and its text ends where the medal rows' text ends.
   */
  iconBox: 105,
  iconGap: 30,
  /** The item text's drop shadow color, resource #e9fd984a in cure b1241e79: argb(0.651, 0, 0, 0). */
  shadowAlpha: 0.651,
} as const

/**
 * The "Killed" line's band: the vector polygon `#7580073d` (89e6074b), four corners at base angle
 * 45 expanded to its bounds (a rectangle), stretched over the text container (alignment -1 / -1),
 * alpha blend mode 41 (Additive), opacity 1, shown only on an item of the text kind
 * (`#4029f8cf` == 0; a medal item shows the icon instead). Its tint is the CUI resource #5583f6c5,
 * whose only definition is in the UI globals' resource list cure 3ae89c24 (wigl 000038cb
 * `Resources tags[0]`): argb(1, 0.427451, 0.737255, 0.909804), linear, carried here as the 8-bit
 * hex of those floats (`cuiInk` encodes it). The screen's own list (cure b1241e79) does not hold
 * it; that the engine falls back to the global list is INFERRED (the authored fallback is
 * argb(1, 0.153, 0.349, 0.392)). It is a fixed UI color, not a disposition color: no dcgd
 * a8677112 entry has it, and no binding sets the polygon's tint.
 */
export const KILL_BAND_LINEAR = '#6dbce8'

/**
 * The item's overlay animation #0e7460d1 on the band, absolute key times in ms: the band wipes in
 * from the left (pivot 0, scale x 0 to 1 by 133), then out to the right (pivot to 1 by 167, scale
 * x to 0 by 267), its opacity 0.3 to 0.6 and back. The animation's input is the item's
 * `#b5e2be4f` through the expression `a` (c3e4d873 binds it to `prop_animation_input`), evaluated
 * 0..1 over 0..1000 ms as the reticle screens are; the item's own animation ends at 1000 (the
 * icon's opacity reaches 0 there), so the input is INFERRED to be the item's life, 0 to 1. The
 * last key holds: the band is gone after 26.7% of the item's life.
 */
const BAND_PIVOT_X = [[0, 0], [133, 0], [167, 1]]
const BAND_SCALE_X = [[0, 0], [133, 1], [267, 0]]
const BAND_OPACITY = [[0, 0.3], [133, 0.6], [267, 0.3]]

/** The band at a moment of its item's life (0..1): its width share, the side it holds, its opacity; null once gone. */
export function killBandAt(life: number): { scaleX: number; pivotX: number; opacity: number } | null {
  if (!(life >= 0)) return null
  const t = Math.min(1, life) * 1000
  const scaleX = evalTrack(BAND_SCALE_X, t, [0])[0]
  if (scaleX <= 0) return null
  return { scaleX, pivotX: evalTrack(BAND_PIVOT_X, t, [0])[0], opacity: evalTrack(BAND_OPACITY, t, [0.3])[0] }
}
