// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { paintScoreObjectivesScreen } from './ScoreBar3d'
import { scoreObjectivesRegion } from './scoreBarPaint'
import { HUD_WARP_MODE } from '../model/hudWarp'
import { SCORE_OBJECTIVE_LIFT, SCORE_OBJECTIVE_PITCH, SCORE_OBJECTIVE_SIZE } from '../model/scoreBarObjectives'
import { ZONE_ICON_CANVAS } from './scoreZoneIcon'

afterEach(() => vi.restoreAllMocks())

describe('paintScoreObjectivesScreen (the bar\'s objective icons, shared by the live bar and the export)', () => {
  it('paints the icons flat in the objectives region and bends them through the mode warp', () => {
    const drawn: unknown[] = []
    const flat = new Proxy({}, { get: (_t, p) => (p === 'drawImage' ? (...a: unknown[]) => { drawn.push(a[0]) } : p === 'getTransform' ? () => ({ a: 1, b: 0, c: 0, d: 1 }) : () => {}), set: () => true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(flat as never)
    const warp = vi.fn()
    const icon = document.createElement('canvas')
    paintScoreObjectivesScreen({} as CanvasRenderingContext2D, [{ dx: -120, images: [{ src: icon, w: 54, h: 54 }] }], 1920, 1080, 1, warp)
    expect(drawn).toContain(icon)
    const at = scoreObjectivesRegion(SCORE_OBJECTIVE_PITCH, SCORE_OBJECTIVE_LIFT, Math.max(SCORE_OBJECTIVE_SIZE, ZONE_ICON_CANVAS / 2))
    expect(warp).toHaveBeenCalledTimes(1)
    expect(warp.mock.calls[0][2]).toEqual(at)
    expect(warp.mock.calls[0][3]).toBe(HUD_WARP_MODE)
    expect(warp.mock.calls[0].slice(4)).toEqual([1920, 1080, 1])
  })

  it('paints nothing without icons', () => {
    const warp = vi.fn()
    paintScoreObjectivesScreen({} as CanvasRenderingContext2D, [], 1920, 1080, 1, warp)
    expect(warp).not.toHaveBeenCalled()
  })
})
