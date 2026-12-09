// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { ambienceLoopAt, prepareAmbienceZones, prepareReverbZones, prepareSpaceZones, type AmbienceLayout } from './ambienceZones'

function layout(overrides: Partial<AmbienceLayout> = {}): AmbienceLayout {
  return {
    fallback: 'fb',
    files: { fb: 'fb.ogg', big: 'big.ogg', small: 'small.ogg', tall: 'tall.ogg', nofile: 'never.ogg' },
    zones: [
      // A big area, 20 x 20, from floor 0 up 10: volume 4000.
      { zone: 1, loop: 'big', floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
      // A small room inside it, 4 x 4, from floor 0 up 2: volume 32.
      { zone: 2, loop: 'small', floor: 0, height: 2, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
      // A room above the small one, 4 x 4, from floor 5 up 5: volume 80.
      { zone: 3, loop: 'tall', floor: 5, height: 5, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
    ],
    ...overrides,
  }
}

describe('prepareAmbienceZones', () => {
  it('drops a reverb-only zone with an empty loop', () => {
    const l = layout({ zones: [{ zone: 1, loop: '', reverb: 'room', floor: 0, height: 2, points: [[0, 0], [4, 0], [4, 4], [0, 4]] }] })
    expect(prepareAmbienceZones(l).zones).toHaveLength(0)
  })
  it('drops zones with fewer than 3 points, no height, and a loop with no file entry', () => {
    const l = layout({
      zones: [
        { zone: 1, loop: 'big', floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20]] },
        { zone: 2, loop: 'small', floor: 0, height: 0, points: [[0, 0], [4, 0], [4, 4], [0, 4]] },
        { zone: 3, loop: 'ghost', floor: 0, height: 5, points: [[0, 0], [4, 0], [4, 4], [0, 4]] },
      ],
    })
    const prepared = prepareAmbienceZones(l)
    expect(prepared.zones).toHaveLength(1)
    expect(prepared.zones[0].loop).toBe('big')
  })
})

describe('prepareReverbZones', () => {
  it('keeps reverb-only zones and selects the smallest containing room or fallback', () => {
    const l = layout({
      fallbackReverb: 'outside',
      reverbs: { big: { file: 'big.wav', wetDb: 0 }, small: { file: 'small.wav', wetDb: 0 } },
      zones: [
        { zone: 1, loop: '', reverb: 'big', floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
        { zone: 2, loop: '', reverb: 'small', floor: 0, height: 2, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
      ],
    })
    const prepared = prepareReverbZones(l)
    expect(prepared.zones).toHaveLength(2)
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 1 })).toBe('small')
    expect(ambienceLoopAt(prepared, { x: 3, y: 3, z: 1 })).toBe('big')
    expect(ambienceLoopAt(prepared, { x: 50, y: 50 })).toBe('outside')
    expect(ambienceLoopAt(prepareReverbZones({ ...l, fallbackReverb: undefined }), null)).toBe('')
  })
})

describe('priority ranking of the sound environment (Recharge-like zones)', () => {
  // The catch-all (priority -300, 71d2752f) covers the world; a priority 93 room (88f39f4a) and a
  // priority 120 room (0f717847) overlap at (10, 10), the 93 one smaller; a priority 205 volume
  // naming no environment covers (10, 10) too.
  const ranked = layout({
    fallbackReverb: 'other',
    reverbs: {
      '71d2752f': { file: 'a.wav', wetDb: 0 },
      '88f39f4a': { file: 'b.wav', wetDb: 0 },
      '0f717847': { file: 'c.wav', wetDb: 0 },
    },
    zones: [
      { zone: 0, loop: '', reverb: '71d2752f', priority: -300, floor: -100, height: 1000, points: [[-100, -100], [100, -100], [100, 100], [-100, 100]] },
      { zone: 1, loop: '', reverb: '88f39f4a', priority: 93, floor: 0, height: 2, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
      { zone: 2, loop: '', reverb: '0f717847', priority: 120, floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
      { zone: 17, loop: 'big', priority: 205, type: 4, floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
    ],
  })

  it('picks the higher priority over the smaller zone', () => {
    expect(ambienceLoopAt(prepareReverbZones(ranked), { x: 10, y: 10, z: 1 })).toBe('0f717847')
    expect(ambienceLoopAt(prepareSpaceZones(ranked), { x: 10, y: 10, z: 1 })).toBe('0f717847')
  })

  it('picks the catch-all where only it contains the point, and outside every zone', () => {
    const prepared = prepareReverbZones(ranked)
    expect(ambienceLoopAt(prepared, { x: 50, y: 50, z: 1 })).toBe('71d2752f')
    expect(ambienceLoopAt(prepared, { x: 500, y: 500, z: 1 })).toBe('71d2752f')
    expect(ambienceLoopAt(prepared, null)).toBe('71d2752f')
  })

  it('skips a containing zone that names no environment', () => {
    const prepared = prepareSpaceZones(ranked)
    expect(prepared.zones.map((z) => z.loop)).not.toContain('big')
    expect(ambienceLoopAt(prepared, { x: 3, y: 3, z: 1 })).toBe('0f717847')
  })

  it('breaks equal priorities by the smallest zone', () => {
    const l = layout({
      reverbs: { big: { file: 'big.wav', wetDb: 0 }, small: { file: 'small.wav', wetDb: 0 } },
      zones: [
        { zone: 1, loop: '', reverb: 'big', priority: 50, floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
        { zone: 2, loop: '', reverb: 'small', priority: 50, floor: 0, height: 2, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
      ],
    })
    expect(ambienceLoopAt(prepareReverbZones(l), { x: 10, y: 10, z: 1 })).toBe('small')
  })

  it('keeps the smallest-zone rule and fallbackReverb when the data has no priorities', () => {
    const old = layout({ ...ranked, zones: ranked.zones.map(({ priority: _p, type: _t, ...z }) => z) })
    const prepared = prepareReverbZones(old)
    expect(prepared.ranked).toBe(false)
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 1 })).toBe('88f39f4a')
    expect(ambienceLoopAt(prepared, null)).toBe('other')
  })

  it('leaves the beds on the smallest-zone rule', () => {
    const prepared = prepareAmbienceZones(ranked)
    expect(prepared.ranked).toBe(false)
  })
})

describe('ambienceLoopAt', () => {
  it('gives the smallest volume to the zone inside the enclosing one', () => {
    const prepared = prepareAmbienceZones(layout())
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 1 })).toBe('small')
    expect(ambienceLoopAt(prepared, { x: 3, y: 3, z: 1 })).toBe('big')
  })

  it('excludes a zone when z is above its top or below its floor', () => {
    const prepared = prepareAmbienceZones(layout())
    // z = 3 is inside the small room (0..2)? no: above its top, still in the big one.
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 3 })).toBe('big')
    // z = 7 is inside the tall room (5..10) and inside the big one: the tall one wins by volume.
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 7 })).toBe('tall')
    // z = -2 is below every floor: nothing contains the listener.
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: -2 })).toBe('fb')
  })

  it('falls back when no zone contains the point and when there is no listener', () => {
    const prepared = prepareAmbienceZones(layout())
    expect(ambienceLoopAt(prepared, { x: 50, y: 50, z: 1 })).toBe('fb')
    expect(ambienceLoopAt(prepared, null)).toBe('fb')
  })

  it('tests XY only when z is absent', () => {
    const prepared = prepareAmbienceZones(layout())
    // Without a z the height is not tested at all: the small room wins on XY alone.
    expect(ambienceLoopAt(prepared, { x: 10, y: 10 })).toBe('small')
    // The same XY with a z above every zone's top falls back instead.
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 99 })).toBe('fb')
  })

  it('ignores zones without a file entry in the lookup', () => {
    const l = layout({
      zones: [
        { zone: 1, loop: 'big', floor: 0, height: 10, points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
        { zone: 2, loop: 'ghost', floor: 0, height: 2, points: [[8, 8], [12, 8], [12, 12], [8, 12]] },
      ],
    })
    const prepared = prepareAmbienceZones(l)
    expect(ambienceLoopAt(prepared, { x: 10, y: 10, z: 1 })).toBe('big')
  })
})
