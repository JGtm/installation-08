// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { dockEase, dockSlot, insideZone, zoneTextStateFor } from './zoneDock3d'

describe('zoneDock3d', () => {
  it('centers the docked row on the uihg anchor, 128 apart', () => {
    expect(dockSlot(0, 1)).toEqual([0.5, 760 / 2160])
    expect(dockSlot(0, 2)[0] * 3840).toBeCloseTo(1856)
    expect(dockSlot(1, 2)[0] * 3840).toBeCloseTo(1984)
  })

  it('eases 0.2 of the way and snaps when close', () => {
    expect(dockEase(0, 1)).toBeCloseTo(0.2)
    expect(dockEase(0.99995, 1)).toBe(1)
  })

  it('picks the label state from who is inside', () => {
    expect(zoneTextStateFor(false, true, false)).toBe('none')
    expect(zoneTextStateFor(false, false, false)).toBe('secure')
    expect(zoneTextStateFor(true, true, false)).toBe('defend')
    expect(zoneTextStateFor(true, true, true)).toBe('contested')
    expect(zoneTextStateFor(true, false, true)).toBe('contested')
    expect(zoneTextStateFor(true, false, false)).toBe('capturing')
  })

  it('tests a point against a cylinder and a turned box', () => {
    const cyl = { family: 'cylinder', x: 10, y: 0, z: 0, radius: 3, halfX: 0, halfY: 0, upZ: 2, downZ: 1, fwd: { x: 1, y: 0 } }
    expect(insideZone(cyl, 12, 0, 0.5)).toBe(true)
    expect(insideZone(cyl, 14, 0, 0.5)).toBe(false)
    expect(insideZone(cyl, 12, 0, 3)).toBe(false)
    const box = { family: 'box', x: 0, y: 0, z: 0, radius: 0, halfX: 4, halfY: 1, upZ: 2, downZ: 1, fwd: { x: 0, y: 1 } }
    expect(insideZone(box, 0, 3, 0)).toBe(true)
    expect(insideZone(box, 3, 0, 0)).toBe(false)
  })
})
