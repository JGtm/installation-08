// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'

import {
  CLIP_CORNER_RADIUS_NDC,
  CLIP_RECT_NDC,
  clampToClipBounds,
  fromUi,
  ndcToScreen,
  projectToScreen,
  screenToNdc,
  shaderClampNdc,
  toUi,
} from './padNavpointMath3d'

/** A camera at the origin looking down -Z (three.js default), 45-degree vertical FOV. */
function makeCamera(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
  cam.updateMatrixWorld()
  return cam
}

describe('projectToScreen', () => {
  it('projects a point in front of the camera to the centre of the screen', () => {
    const cam = makeCamera()
    const result = projectToScreen([0, 0, -10], cam)
    expect(result).not.toBeNull()
    const [sx, sy] = result!
    expect(sx).toBeCloseTo(0.5, 6)
    expect(sy).toBeCloseTo(0.5, 6)
  })

  it('returns null for a point behind the camera', () => {
    const cam = makeCamera()
    const result = projectToScreen([0, 0, 10], cam)
    expect(result).toBeNull()
  })

  it('projects a point to the right of the camera to the right side of the screen', () => {
    const cam = makeCamera()
    const result = projectToScreen([5, 0, -10], cam)
    expect(result).not.toBeNull()
    const [sx] = result!
    expect(sx).toBeGreaterThan(0.5)
  })

  it('projects a point straight ahead of a 90-degree yaw camera to the screen centre', () => {
    const cam = makeCamera()
    cam.lookAt(10, 0, 0)
    cam.updateMatrixWorld()
    const result = projectToScreen([10, 0, 0], cam)
    expect(result).not.toBeNull()
    const [sx, sy] = result!
    expect(sx).toBeCloseTo(0.5, 6)
    expect(sy).toBeCloseTo(0.5, 6)
  })

  it('returns null for a point behind a 90-degree yaw camera', () => {
    const cam = makeCamera()
    cam.lookAt(10, 0, 0)
    cam.updateMatrixWorld()
    const result = projectToScreen([-10, 0, 0], cam)
    expect(result).toBeNull()
  })
})

describe('clampToClipBounds (exe 0x141471e50, cusc 4c4a162d ClipBounds 200..3640 x 400..1760, radius 800)', () => {
  it('leaves a point inside the rounded rectangle untouched', () => {
    expect(clampToClipBounds(1920, 1080)).toEqual({ x: 1920, y: 1080, clamped: false })
    expect(clampToClipBounds(2800, 500)).toEqual({ x: 2800, y: 500, clamped: false })
  })

  it('clamps straight up and down onto the flat edges', () => {
    const up = clampToClipBounds(1920, -5000)
    expect(up.clamped).toBe(true)
    expect(up.x).toBeCloseTo(1920, 6)
    expect(up.y).toBeCloseTo(400, 6)
    const down = clampToClipBounds(2300, 99999)
    expect(down.y).toBeCloseTo(1760, 3)
  })

  it('meets the two side arcs near x = 1920 + 1711 on the center line', () => {
    // Ray-clamped to (3640, 1080), then pulled radially toward the arc's center (2840, 960).
    const right = clampToClipBounds(9000, 1080)
    expect(right.clamped).toBe(true)
    expect(Math.hypot(right.x - 2840, right.y - 960)).toBeCloseTo(800, 6)
    expect(Math.abs(right.x - (1920 + 1711))).toBeLessThan(1)
    expect(Math.abs(right.y - 1080)).toBeLessThan(2)
    const left = clampToClipBounds(-9000, 1080)
    expect(Math.abs(left.x - (1920 - 1711))).toBeLessThan(1)
  })

  it('puts a corner point on the 800-radius arc centered at (1920 +- 920, 1080 -+ 120)', () => {
    const c = clampToClipBounds(3800, 2100)
    expect(c.clamped).toBe(true)
    // Lower right quadrant: the arc's center is (2840, 960).
    expect(Math.hypot(c.x - 2840, c.y - 960)).toBeCloseTo(800, 6)
    const u = clampToClipBounds(100, 100)
    expect(Math.hypot(u.x - 1000, u.y - 1200)).toBeCloseTo(800, 6)
  })

  it('clamps an on-screen point in the corner zone outside the arc', () => {
    // On a 3840 x 2160 screen, the top-right corner region is outside the rounded rectangle.
    expect(clampToClipBounds(3600, 420).clamped).toBe(true)
  })
})

describe('toUi / fromUi', () => {
  it('maps a 16:9 view to the 3840 x 2160 canvas and back', () => {
    expect(toUi(0, 0, 16 / 9)).toEqual([0, 0])
    const [x, y] = toUi(1, 1, 16 / 9)
    expect(x).toBeCloseTo(3840, 6)
    expect(y).toBeCloseTo(2160, 6)
    const [nx, ny] = fromUi(3640, 400, 16 / 9)
    expect(nx).toBeCloseTo(3640 / 3840, 6)
    expect(ny).toBeCloseTo(400 / 2160, 6)
  })
})

describe('shaderClampNdc (shbc 2eaba1e7 screenSpaceClamp = ClipBounds as NDC, corner 2r/3840)', () => {
  // ClipBounds 200..3640 x 400..1760 on 3840x2160: x in +-0.8958, y in +-0.6296, r = 0.4167.
  const ndc = (ux: number, uy: number): [number, number] => [(ux * 2) / 3840 - 1, 1 - (uy * 2) / 2160]

  it('leaves an on-screen target near the left edge at its own position', () => {
    // UI (300, 1080): outside the CPU test's 800-unit lens corners, inside the shader's shape.
    const [x, y] = ndc(300, 1080)
    expect(shaderClampNdc(x, y)).toEqual({ x, y, moved: false })
    const [x2, y2] = ndc(300, 700)
    expect(shaderClampNdc(x2, y2).moved).toBe(false)
  })

  it('puts a far off-screen target on the boundary along its ray', () => {
    const left = shaderClampNdc(-50, 0)
    expect(left.moved).toBe(true)
    expect(left.x).toBeCloseTo(200 / 1920 - 1, 6)
    expect(left.y).toBeCloseTo(0, 6)
    const down = shaderClampNdc(0, -50)
    expect(down.y).toBeCloseTo(1 - 3520 / 2160, 6)
    // A far diagonal lands on the corner circle (radius r around (maxX - r, maxY - r)).
    const c = shaderClampNdc(40, 30)
    expect(c.moved).toBe(true)
    expect(Math.hypot(c.x - (CLIP_RECT_NDC.maxX - CLIP_CORNER_RADIUS_NDC), c.y - (CLIP_RECT_NDC.maxY - CLIP_CORNER_RADIUS_NDC))).toBeCloseTo(CLIP_CORNER_RADIUS_NDC, 6)
  })

  it('clamps an on-screen target below the bottom ClipBound onto the flat bottom edge', () => {
    const [x, y] = ndc(1900, 2000)
    const p = shaderClampNdc(x, y)
    expect(p.moved).toBe(true)
    expect(p.y).toBeCloseTo(CLIP_RECT_NDC.minY, 6)
  })

  it('round-trips screen and NDC', () => {
    expect(screenToNdc(0, 0)).toEqual([-1, 1])
    expect(ndcToScreen(...screenToNdc(0.25, 0.75))).toEqual([0.25, 0.75])
  })
})

describe('a behind-camera target (I08 mirrored direction, 1e5 UI units out)', () => {
  it('lands on the shader boundary in that direction', () => {
    const [nx, ny] = fromUi(1920 - 1e5, 1080 + 0.3e5, 16 / 9)
    const p = shaderClampNdc(...screenToNdc(nx, ny))
    expect(p.moved).toBe(true)
    expect(p.x).toBeLessThan(0)
    expect(p.y).toBeLessThan(0)
    expect(p.x).toBeGreaterThanOrEqual(CLIP_RECT_NDC.minX - 1e-9)
    expect(p.y).toBeGreaterThanOrEqual(CLIP_RECT_NDC.minY - 1e-9)
  })
})
