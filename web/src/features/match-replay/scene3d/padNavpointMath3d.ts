// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * padNavpointMath3d.ts — pure math for the navpoints' screen projection and off-screen docking.
 *
 * The pad navpoint follows the game's native `nav_point_widget` (Library
 * `docs/research/pad-navpoint.md`, "Round 2: exe trace"): off screen, or on screen outside its
 * ClipBounds, the marker takes the offscreen state (the CPU test `clampToClipBounds`, on the
 * 3840 x 2160 UI canvas) and is drawn clamped onto the vertex shader's rounded rectangle
 * (`shaderClampNdc`, NDC, elliptical corners). It does not stack, spread or ease: the `uihg` 2D docking (spacing 128,
 * move fraction 0.2, docking position (1920, 760)) is for navpoints with a docking filter, and the
 * pad script creates none (R2.6, CONFIRMED).
 *
 * The objective and ping navpoints dock on the same rounded rectangle (`gameClampPoint`, below):
 * their own widgets are not ported, but there is one game clamp shape, so they share the pad's.
 */
import * as THREE from 'three'

/** The HUD's UI frame: a 3840 x 2160 screen (the navpoint's units are those of its 2160-unit height). */
export const UI_WIDTH = 3840
export const UI_HEIGHT = 2160

/**
 * The navpoint widget's screen center, UI units: ScreenBounds 0..3840 x 0..2160 (not set by
 * `cusc 4c4a162d`, the widget constructor's defaults at 0x1415a26b0), center at widget
 * +0x708/+0x70c (CONFIRMED, R2.2).
 */
export const SCREEN_CENTER_X_UI = 1920
export const SCREEN_CENTER_Y_UI = 1080

/**
 * The pad navpoint's ClipBounds, UI units: left 200, right 3640, top 400, bottom 1760
 * (`cusc 4c4a162d` `hudnavpointsdc`, widget +0x710..+0x71c, CONFIRMED, R2.2).
 */
export const CLIP_BOUNDS_UI = { left: 200, right: 3640, top: 400, bottom: 1760 } as const

/** ClipBoundedCornerRadius, UI units (`cusc 4c4a162d`, widget +0x720, CONFIRMED, R2.2). */
export const CLIP_CORNER_RADIUS_UI = 800

/**
 * clampToClipBounds — the exe's rounded-rectangle clamp (0x141471e50, CONFIRMED, R2.4), on UI
 * units. With c the rect's center, (hw, hh) its half extents and r the corner radius: the offset
 * from c is first clamped along the ray from c (|dx| > hw: dy *= hw/|dx|, dx = hw; then the same
 * for |dy| > hh); if it then lies in a corner zone (|dx| > hw - r and |dy| > hh - r) and outside
 * the corner circle of radius r centered at (hw - r, hh - r) (signed by the quadrant), it is
 * pulled radially onto that circle. In force (hh = 680 < r = 800) each side is two 800-radius
 * arcs meeting near x = 1920 +/- 1711, joined by flat edges at y = 400 and y = 1760 for
 * |x - 1920| <= 920. `clamped` says whether the point moved (the exe's return: outside, the
 * marker is in the offscreen state). The navpoint update calls it as a test only (null output
 * pointer, 0x1415a34d9): the drawn position is `shaderClampNdc`'s.
 */
export function clampToClipBounds(
  x: number,
  y: number,
  rect: { left: number; right: number; top: number; bottom: number } = CLIP_BOUNDS_UI,
  r: number = CLIP_CORNER_RADIUS_UI,
): { x: number; y: number; clamped: boolean } {
  const cx = (rect.left + rect.right) / 2
  const cy = (rect.top + rect.bottom) / 2
  const hw = (rect.right - rect.left) / 2
  const hh = (rect.bottom - rect.top) / 2
  let dx = x - cx
  let dy = y - cy
  let clamped = false
  if (Math.abs(dx) > hw) {
    dy *= hw / Math.abs(dx)
    dx = Math.sign(dx) * hw
    clamped = true
  }
  if (Math.abs(dy) > hh) {
    dx *= hh / Math.abs(dy)
    dy = Math.sign(dy) * hh
    clamped = true
  }
  if (Math.abs(dx) > hw - r && Math.abs(dy) > hh - r) {
    const sx = dx < 0 ? -1 : 1
    const sy = dy < 0 ? -1 : 1
    const ccx = sx * (hw - r)
    const ccy = sy * (hh - r)
    const ox = dx - ccx
    const oy = dy - ccy
    const len = Math.hypot(ox, oy)
    if (len > r) {
      dx = ccx + (ox * r) / len
      dy = ccy + (oy * r) / len
      clamped = true
    }
  }
  return { x: cx + dx, y: cy + dy, clamped }
}

/**
 * The clamp rectangle the navpoint vertex shader draws with (`shbc 2eaba1e7`, `screenSpaceClamp`,
 * cbNavPointGlobalConstants reg 1): the ClipBounds as NDC (x * 2/3840 - 1, 1 - y * 2/2160), stored
 * as (min, size). Its corner radius `screenSpaceClampCornerRadius` (reg 3.x) is 2r/3840 (setter
 * 0x1415a2110, Library pad-navpoint.md R2.2), ONE NDC value used on both axes, so on screen the
 * corners are ellipses 800 UI units wide and 450 tall, not the CPU test's 800-unit circles.
 */
export const CLIP_RECT_NDC = {
  minX: (CLIP_BOUNDS_UI.left * 2) / UI_WIDTH - 1,
  maxX: (CLIP_BOUNDS_UI.right * 2) / UI_WIDTH - 1,
  minY: 1 - (CLIP_BOUNDS_UI.bottom * 2) / UI_HEIGHT,
  maxY: 1 - (CLIP_BOUNDS_UI.top * 2) / UI_HEIGHT,
} as const
export const CLIP_CORNER_RADIUS_NDC = (2 * CLIP_CORNER_RADIUS_UI) / UI_WIDTH

/**
 * shaderClampNdc — where the navpoint vertex shader (`shbc 2eaba1e7` DXIL lines 623-702) draws a
 * clamped marker, in NDC (x right, y up, the screen is -1..1). This, not the CPU test
 * `clampToClipBounds`, places the drawn marker: the exe calls 0x141471e50 with a null output
 * pointer (`xor r9d, r9d` at 0x1415a34d9, the store at 0x141471fff skipped), so the CPU result only
 * picks the screen state. The shader, with the record's `clamp` > 0:
 * 1. clamps the point to the rect along the ray from the screen center: each axis is clamped to
 *    [min, min + size], and the point is scaled by min(|clamped / p|) over both axes;
 * 2. if the corner radius r > 0 and the point is within r of a vertical side AND within r of a
 *    horizontal side, it is pulled radially onto the circle of radius r (NDC) around that corner's
 *    center (min + r or max - r per axis) when farther than r from it.
 * A point inside the rounded rectangle is returned unchanged (`moved` false).
 */
export function shaderClampNdc(
  x: number,
  y: number,
  rect: { minX: number; maxX: number; minY: number; maxY: number } = CLIP_RECT_NDC,
  r: number = CLIP_CORNER_RADIUS_NDC,
): { x: number; y: number; moved: boolean } {
  const cx = Math.min(Math.max(x, rect.minX), rect.maxX)
  const cy = Math.min(Math.max(y, rect.minY), rect.maxY)
  // The ray scale: an axis with p = 0 is never clamped (its ratio is 1).
  const sx = x === 0 ? 1 : Math.abs(cx / x)
  const sy = y === 0 ? 1 : Math.abs(cy / y)
  const s = Math.min(sx, sy, 1)
  let px = x * s
  let py = y * s
  let moved = s < 1
  if (r > 0) {
    const kx = px < rect.minX + r ? rect.minX + r : px > rect.maxX - r ? rect.maxX - r : null
    const ky = py < rect.minY + r ? rect.minY + r : py > rect.maxY - r ? rect.maxY - r : null
    if (kx != null && ky != null) {
      const ox = px - kx
      const oy = py - ky
      const len = Math.hypot(ox, oy)
      if (len > r) {
        px = kx + (ox * r) / len
        py = ky + (oy * r) / len
        moved = true
      }
    }
  }
  return { x: px, y: py, moved }
}

/** A normalised screen point (0-1, top-left origin) as NDC (y up). */
export function screenToNdc(nx: number, ny: number): [number, number] {
  return [nx * 2 - 1, 1 - ny * 2]
}

/** NDC (y up) as a normalised screen point (0-1, top-left origin). */
export function ndcToScreen(x: number, y: number): [number, number] {
  return [(x + 1) / 2, (1 - y) / 2]
}

/**
 * toUi — a normalised screen point (0-1, top-left origin) in UI units: 2160 units tall, the width
 * following the view's `aspect` around the center x 1920 (3840 wide at 16:9). How the game maps
 * a non-16:9 view is INFERRED (height-scaled, centered).
 */
export function toUi(nx: number, ny: number, aspect: number): [number, number] {
  return [SCREEN_CENTER_X_UI + (nx - 0.5) * aspect * UI_HEIGHT, ny * UI_HEIGHT]
}

/** fromUi — the inverse of `toUi`: a UI point as a normalised screen point. */
export function fromUi(ux: number, uy: number, aspect: number): [number, number] {
  return [0.5 + (ux - SCREEN_CENTER_X_UI) / (aspect * UI_HEIGHT), uy / UI_HEIGHT]
}

/**
 * The clamp rectangle's centre, in normalised screen coordinates (0-1, y down): the ClipBounds'
 * own centre (1920, 1080 UI, CONFIRMED), which is also the screen's centre. Every navpoint kind
 * docks around this point, not a separate docking position.
 */
export const DOCK_CENTER_X = SCREEN_CENTER_X_UI / UI_WIDTH
export const DOCK_CENTER_Y = SCREEN_CENTER_Y_UI / UI_HEIGHT

/**
 * projectToScreen — projects a world point to normalised screen coordinates (0-1,
 * origin at the top-left) using the camera. Returns null when the point is behind
 * the camera.
 */
export function projectToScreen(
  point: readonly [number, number, number],
  camera: THREE.Camera,
): [number, number] | null {
  const v = new THREE.Vector3(point[0], point[1], point[2]).project(camera)
  const behind = new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(camera.matrixWorldInverse)
  if (behind.z >= 0) return null
  return [(v.x + 1) / 2, (1 - v.y) / 2]
}

/**
 * gameClampPoint — the normalised screen position (0-1, y down) where the navpoint vertex
 * shader's rounded-rectangle clamp (`shaderClampNdc`) docks a marker whose off-screen direction
 * from the clamp centre, in screen space (y down), is `dir` radians. Used by every navpoint kind
 * (pad, objective, ping): there is one game clamp shape, ported once in `shaderClampNdc`, not a
 * per-kind oval. A point far along `dir` always lies outside the rounded rectangle, so clamping it
 * lands on the boundary in that direction.
 */
export function gameClampPoint(dir: number): [number, number] {
  const FAR = 10
  // Screen y is down, NDC y is up: flip the y component.
  const { x, y } = shaderClampNdc(Math.cos(dir) * FAR, -Math.sin(dir) * FAR)
  return ndcToScreen(x, y)
}
