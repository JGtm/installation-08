// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { expect, it } from 'vitest'

import { sixteenByNineBox } from './aspectLockLogic'

it('a 16:9 container needs no bars', () => {
  expect(sixteenByNineBox(1280, 720)).toEqual({ x: 0, y: 0, width: 1280, height: 720 })
})

it('a wide container letterboxes: full height, centered, bars left and right', () => {
  expect(sixteenByNineBox(1600, 720)).toEqual({ x: 160, y: 0, width: 1280, height: 720 })
})

it('a tall container pillarboxes: full width, centered, bars top and bottom', () => {
  expect(sixteenByNineBox(640, 1000)).toEqual({ x: 0, y: 320, width: 640, height: 360 })
})

it('the box is always exactly 16:9', () => {
  for (const [w, h] of [[1920, 1080], [2560, 1080], [800, 1200], [500, 500]] as const) {
    const box = sixteenByNineBox(w, h)
    expect(box.width / box.height).toBeCloseTo(16 / 9, 10)
  }
})

it('a container without a positive size gives a degenerate box', () => {
  expect(sixteenByNineBox(0, 720)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  expect(sixteenByNineBox(1280, 0)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
})
