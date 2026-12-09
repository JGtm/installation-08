// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { readPlacedLights } from './placedLights'

describe('readPlacedLights', () => {
  it("passes from Halo's axes to three's frame and discards unusable entries", () => {
    const lamps = readPlacedLights({
      levelupLights: [
        { type: 'spot', position: [1, 2, 3], direction: [0, 0, -1], color: [1, 0.5, 0], energy: 5, range: 4, cone: [70, 105], near: [1.5, 2], texture: 7 },
        { type: 'omni', position: [4, 5, 6], color: [1, 1, 1], energy: 1, range: 2, texture: 9 },
        { type: 'planar', position: [0, 0, 0], color: [1, 1, 1], energy: 1, range: 1 },
        { type: 'omni', position: [0, 0, 0], color: [1, 1, 1], energy: 0, range: 1 },
        { type: 'spot', position: [0, 0, 0], color: [1, 1, 1], energy: 1 },
      ],
    })
    expect(lamps).toHaveLength(2)
    expect(lamps[0].position.toArray()).toEqual([1, 3, -2])
    expect(lamps[0].direction.toArray()).toEqual([0, -1, -0])
    expect(lamps[0].cone).toEqual([70, 105])
    expect(lamps[0].near).toEqual([1.5, 3.5]) // a build without farStart carried (start, width)
    expect(lamps[0].texture).toBe(7)
    expect(lamps[1].near).toEqual([0, 0])
    expect(lamps[1].texture).toBeUndefined()
    expect(lamps[1].kind).toBe('omni')
    expect(lamps[1].cone).toEqual([0, 90])
  })

  it('returns an empty list with no lamps', () => {
    expect(readPlacedLights(null)).toEqual([])
    expect(readPlacedLights({})).toEqual([])
  })
})

it('draws no lamp for a Forge light switched off (forge.active false) and keeps the switched-on ones', () => {
  const lamps = readPlacedLights({
    levelupLights: [
      { type: 'spot', position: [0, 0, 0], color: [0, 0, 1], energy: 1000, range: 20, cone: [0, 90], near: [0, 0.1], farStart: 0, forge: { active: false, staticShadows: true, dynamicShadows: false } },
      { type: 'spot', position: [1, 0, 0], color: [1, 1, 1], energy: 32, range: 6.2, cone: [0, 70], near: [0, 0.1], farStart: 0, forge: { active: true, staticShadows: true, dynamicShadows: false } },
      { type: 'omni', position: [2, 0, 0], color: [1, 1, 1], energy: 5, range: 3, near: [0, 0], farStart: 0 },
    ],
  })
  expect(lamps.map((l) => l.energy)).toEqual([32, 5])
  expect(lamps[0].near).toEqual([0, 0.1])
})

it('reads the start and end of the near window and the far start of a build that carries farStart', () => {
  const [l] = readPlacedLights({ levelupLights: [{ type: 'omni', position: [0, 0, 0], color: [1, 1, 1], energy: 150, range: 6, near: [2, 3], farStart: 4 }] })
  expect(l.near).toEqual([2, 3])
  expect(l.farStart).toBe(4)
})

it("reads a Forge light's OBB into three's frame and skips a rotated or malformed one", () => {
  const lamps = readPlacedLights({
    levelupLights: [
      { type: 'spot', position: [0, 0, 0], color: [1, 1, 1], energy: 1000, range: 15, forge: { active: true, box: { min: [-1, -2, -3], max: [4, 5, 6] } } },
      { type: 'spot', position: [0, 0, 0], color: [1, 1, 1], energy: 10, range: 15, forge: { active: true, box: { min: [-1, -2, -3], max: [4, 5, 6], yawPitchRoll: [0, 0, 30] } } },
      { type: 'spot', position: [0, 0, 0], color: [1, 1, 1], energy: 5, range: 15, forge: { active: true, box: { min: [-1, -2], max: [4, 5, 6] } } },
    ],
  })
  expect(lamps).toHaveLength(3)
  expect(lamps[0].box?.min.toArray()).toEqual([-1, -3, -5])
  expect(lamps[0].box?.max.toArray()).toEqual([4, 6, 2])
  expect(lamps[1].box).toBeUndefined()
  expect(lamps[2].box).toBeUndefined()
})