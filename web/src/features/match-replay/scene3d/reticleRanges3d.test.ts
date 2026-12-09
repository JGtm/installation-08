// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it, vi } from 'vitest'
import { ReticleRanges, parseReticleRanges, reticleRangeAt } from './reticleRanges3d'
import * as THREE from 'three'
import { placedPart, WeaponModels } from './weaponModels3d'

const index = {
  schema: 1,
  weapons: ['2b1824d5', '0a1992bc', 'f408190f', '000025ad'],
  reticle_ranges: {
    '2b1824d5': { unscoped: 18, zoomed: [36], magnifications: [2] },
    '0a1992bc': { unscoped: 17, zoomed: [68, 153], magnifications: [4, 9] },
    'f408190f': { unscoped: 15, zoomed: [], magnifications: [] },
  },
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('red reticle ranges', () => {
  it('reads the range per weapon and per zoom level', () => {
    const table = parseReticleRanges(index)!
    expect(reticleRangeAt(table['2b1824d5'], 0)).toBe(18)
    expect(reticleRangeAt(table['2b1824d5'], 1)).toBe(36)
    expect(reticleRangeAt(table['0a1992bc'], 2)).toBe(153)
    // A level past the declared ones reads the last; a weapon without zoom keeps its unscoped range.
    expect(reticleRangeAt(table['2b1824d5'], 2)).toBe(36)
    expect(reticleRangeAt(table['f408190f'], 1)).toBe(15)
    // A weapon absent from the table has no range.
    expect(reticleRangeAt(table['000025ad'], 0)).toBeNull()
  })

  it('treats an index without the field as having no ranges yet', () => {
    expect(parseReticleRanges({ schema: 1, weapons: [] })).toBeNull()
    expect(parseReticleRanges({ reticle_ranges: { a: { unscoped: 0, zoomed: [], magnifications: [] } } })).toEqual({})
  })

  it('drops an entry whose magnifications are missing (an index built before the field)', () => {
    expect(parseReticleRanges({ reticle_ranges: { a: { unscoped: 18, zoomed: [36] } } })).toEqual({})
    expect(parseReticleRanges({ reticle_ranges: { a: { unscoped: 18, zoomed: [36], magnifications: [2] } } })).toEqual({ a: { unscoped: 18, zoomed: [36], magnifications: [2] } })
  })

  it('answers the zoom magnifications of the held weapon, null without them', async () => {
    const fetchJson = vi.fn((_url: string, _signal: AbortSignal) => Promise.resolve<unknown>(index))
    const ranges = new ReticleRanges('/api/weapons', fetchJson)
    expect(ranges.magnifications('0a1992bc')).toBeNull() // not loaded yet
    await flush()
    expect(ranges.magnifications('0a1992bc')).toEqual([4, 9])
    expect(ranges.magnifications('2b1824d5')).toEqual([2])
    // A weapon without a zoom level (an empty list) has no magnification.
    expect(ranges.magnifications('f408190f')).toBeNull()
    // A weapon absent from the table has none.
    expect(ranges.magnifications('000025ad')).toBeNull()
    ranges.dispose()
  })

  it('loads the index once and answers by held weapon id', async () => {
    const fetchJson = vi.fn((_url: string, _signal: AbortSignal) => Promise.resolve<unknown>(index))
    const models = new WeaponModels('/api/weapons', undefined, new ReticleRanges('/api/weapons', fetchJson))
    expect(models.reticleRange('0x2b1824d5cafebabe', 0)).toBeNull() // not loaded yet
    await flush()
    expect(models.reticleRange('0x2b1824d5cafebabe', 0)).toBe(18)
    expect(models.reticleRange('0xf408190fcafebabe', 0)).toBe(15)
    expect(models.reticleRange('0x000025adcafebabe', 0)).toBeNull()
    expect(models.reticleRange('not-a-weapon', 0)).toBeNull()
    expect(fetchJson).toHaveBeenCalledTimes(1)
    expect(fetchJson.mock.calls[0][0]).toBe('/api/weapons')
    models.dispose()
  })

  it("reads the objects a sight puts on its weapon (the Bandit Evo's Holopoint), dropping malformed ones", async () => {
    const evo = {
      unscoped: 20, zoomed: [32], magnifications: [1.6],
      sight: { adsIn: 0.1, adsOut: 0.1, levelSeconds: [0], hideWeapon: true, attachments: [
        { model: 'attach-0000c1f5', marker: '37605002', p: [0.0319, 0.0747, 0], q: [0, 0, 0, 1] },
        { model: 'attach-../x', marker: '37605002', p: [0, 0, 0], q: [0, 0, 0, 1] },
        { model: 'attach-0000b240', marker: 'aa592002', p: [0, 0], q: [0, 0, 0, 1] },
      ] },
    }
    const doc = { reticle_ranges: { '6acdc44d': evo, '2fb21c87': { unscoped: 20, zoomed: [28], magnifications: [1.4], sight: { adsIn: 0.1, adsOut: 0.1 } } } }
    const table = parseReticleRanges(doc)!
    expect(table['6acdc44d'].parts).toEqual([{ model: 'attach-0000c1f5', marker: '37605002', p: [0.0319, 0.0747, 0], q: [0, 0, 0, 1] }])
    expect(table['2fb21c87'].parts).toBeUndefined()
    const ranges = new ReticleRanges('/api/weapons', () => Promise.resolve<unknown>(doc))
    expect(await ranges.sightParts('6acdc44d')).toHaveLength(1)
    expect(await ranges.sightParts('2fb21c87')).toEqual([])
    ranges.dispose()
  })

  it('poses a sight part at its marker frame and marks it', () => {
    const o = placedPart(new THREE.Group(), { model: 'attach-0000c1f5', marker: '37605002', p: [0.0319, 0.0747, 0], q: [0, 0, 0, 1] })
    expect(o.position.toArray()).toEqual([0.0319, 0.0747, 0])
    expect(o.quaternion.toArray()).toEqual([0, 0, 0, 1])
    expect(o.userData.sightPart).toBe('attach-0000c1f5')
  })
})