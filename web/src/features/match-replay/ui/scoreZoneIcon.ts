// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * scoreZoneIcon.ts — A STRONGHOLDS ZONE ICON ON THE SCORE BAR, as the game's area list screen draws
 * it: cusc 56410710 (`miniscoreboardarealistdc`, placed by the Strongholds scoreboard 17140f5f),
 * whose list items are template 66d56c01 (via a4fb1ce5). Read with `libtool cui 56410710`.
 *
 * CONFIRMED (tags, Res4k units = the HUD canvas's): each item is 100 x 100 with a 20 gutter (the
 * 120 pitch); the icon's box @62a80c is 70 x 70; its shape container @744133 takes padding -10 when
 * the ownership is 1 (friendly, state @273289) and 0 otherwise, so the shape's room is 90 or 70;
 * the fill @a0b50f (fill opacity 0.85, stroke 2) and the outline @db03de (stroke 3, outside, 0.65
 * opacity, tint 0.157 grey) fill that room with `roundness` 40 for friendly and 0 else; the capture
 * ring @258f03 sits in @ce5ad6, padding -5 (room + 10), stroke 0 -> 8 outside while a capture runs
 * (state @36426e, which also takes the outline to 14), `endcompletion` bound to the capture
 * progress, `endingangle` 360; the letter quad @aa1555 (bitm 32806c27, frame from the data
 * context) stretches over the 70 box (alignment -1).
 * INFERRED: polygons have four corners from 12 o'clock (a diamond) and their outline runs 12
 * o'clock clockwise, `strokealignment` 2 is outside (both as `reticleScreens.ts` reads them); a
 * `roundness` past half an edge rounds the diamond into its inscribed circle (40 > 31.8 on the 90
 * room); the ring takes the capturing side's ink (`#ca740b3c` bound to its tint) and the fill the
 * owner's; the navpoint's letter art (ebaaf3b4) stands in for 32806c27's same-numbered frame.
 * NOT DRAWN: the ring's opacity pulse (1 -> 0.5 -> 1, looping), the ownership-change pop (scale 1.2).
 */

/** The icon box, the item and the pitch (CUI units). */
export const ZONE_ICON_BOX = 70
/** The canvas the icon paints into, around its center (CUI units): the outermost stroke fits. */
export const ZONE_ICON_CANVAS = 120
const FRIENDLY_PAD = 10
const RING_PAD = 5
const RING_STROKE = 8
const OUTLINE_STROKE = 3
const OUTLINE_STROKE_CAPTURING = 14
const OUTLINE_RGBA = 'rgba(40, 40, 40, 0.65)'
const FILL_OPACITY = 0.85
const FILL_STROKE = 2
const ROUNDNESS_FRIENDLY = 40

/** A shape of the icon: a diamond of half-diagonal `r`, or a circle of radius `r`. */
export interface ZoneShape { round: boolean; r: number }

/**
 * zoneIconShapes: the fill's and the ring's shapes for an ownership (CUI units, around the icon's
 * center). The room is 90 (friendly) or 70; the ring's is 10 more. A rounded room is its diamond's
 * inscribed circle (radius room / (2 sqrt 2)), when the roundness reaches half the diamond's edge.
 */
export function zoneIconShapes(friendly: boolean): { fill: ZoneShape; ring: ZoneShape } {
  const room = ZONE_ICON_BOX + (friendly ? 2 * FRIENDLY_PAD : 0)
  const shape = (side: number): ZoneShape => {
    const halfEdge = side / Math.SQRT2 / 2
    const round = friendly && ROUNDNESS_FRIENDLY >= halfEdge
    return { round, r: round ? halfEdge : side / 2 }
  }
  return { fill: shape(room), ring: shape(room + 2 * RING_PAD) }
}

/** The shape grown by `d` along its normals (an outside stroke's center line). */
function grown(s: ZoneShape, d: number): ZoneShape {
  return { round: s.round, r: s.r + (s.round ? d : d * Math.SQRT2) }
}

/** The outline of `s` from 12 o'clock clockwise over `part` of the turn, as a path on `g` (center cx, cy, `k` px a unit). */
function tracePath(g: CanvasRenderingContext2D, s: ZoneShape, cx: number, cy: number, k: number, part: number): void {
  const to = Math.max(0, Math.min(1, part)) * 360
  g.beginPath()
  if (s.round) {
    g.arc(cx, cy, s.r * k, -Math.PI / 2, -Math.PI / 2 + (to * Math.PI) / 180)
    return
  }
  // A diamond |x| + |y| = r, sampled each degree (its corners fall on whole degrees).
  for (let deg = 0; deg <= to; deg += 1) {
    const t = (deg * Math.PI) / 180
    const sx = Math.sin(t), sy = -Math.cos(t)
    const rr = s.r / (Math.abs(sx) + Math.abs(sy))
    const x = cx + sx * rr * k, y = cy + sy * rr * k
    if (deg === 0) g.moveTo(x, y)
    else g.lineTo(x, y)
  }
  if (to >= 360) g.closePath()
}

/**
 * paintZoneIcon: paint one zone icon onto `g`, centered at (cx, cy), `k` px a CUI unit: the dark
 * outline, the fill in `fillInk`, the capture ring in `ringInk` over `progress` (0..1, null: no
 * capture running) and the letter image `glyph` (inked) over the 70 box.
 */
export function paintZoneIcon(g: CanvasRenderingContext2D, cx: number, cy: number, k: number, friendly: boolean, fillInk: string, glyph: CanvasImageSource | null, progress: number | null, ringInk: string): void {
  const { fill, ring } = zoneIconShapes(friendly)
  const capturing = progress !== null && progress > 0
  g.save()
  g.lineJoin = 'miter'
  g.lineCap = 'butt'
  const outline = capturing ? OUTLINE_STROKE_CAPTURING : OUTLINE_STROKE
  tracePath(g, grown(fill, outline / 2), cx, cy, k, 1)
  g.strokeStyle = OUTLINE_RGBA
  g.lineWidth = outline * k
  g.stroke()
  tracePath(g, fill, cx, cy, k, 1)
  g.globalAlpha = FILL_OPACITY
  g.fillStyle = fillInk
  g.fill()
  g.globalAlpha = 1
  g.strokeStyle = fillInk
  g.lineWidth = FILL_STROKE * k
  g.stroke()
  if (capturing) {
    tracePath(g, grown(ring, RING_STROKE / 2), cx, cy, k, progress)
    g.strokeStyle = ringInk
    g.lineWidth = RING_STROKE * k
    g.stroke()
  }
  if (glyph) g.drawImage(glyph, cx - (ZONE_ICON_BOX / 2) * k, cy - (ZONE_ICON_BOX / 2) * k, ZONE_ICON_BOX * k, ZONE_ICON_BOX * k)
  g.restore()
}
