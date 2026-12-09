// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** layerURLsFor: only the layer files of the stems a match plays are preloaded. */
import { expect, it } from 'vitest'

import type { SoundLayer } from './layeredSound'
import { layerURLsFor, windowStems } from './useReplaySound'

it('the decode window holds the stems (every variant) of the events between its ends only', () => {
  const tl = [
    { ms: 0, stem: 'a' },
    { ms: 1000, stem: 'b', variants: ['b', 'b2'] },
    { ms: 5000, stem: 'c' },
    { ms: 25000, stem: 'd' },
  ]
  expect([...windowStems(tl, 500, 5000)].sort()).toEqual(['b', 'b2', 'c'])
  expect([...windowStems(tl, 6000, 20000)]).toEqual([])
  expect([...windowStems(tl, -5000, 100)]).toEqual(['a'])
})

const layer = (...urls: string[]): SoundLayer => ({ urls, offsetMs: 0, gainDb: 0 })

it('preloads the layers of the stems played, never the rest of the manifest', () => {
  const layers = new Map<string, SoundLayer[]>([
    ['frag_blast', [layer('a1.ogg', 'a2.ogg'), layer('b.ogg')]],
    ['plasma_blast', [layer('p.ogg')]],
    ['rocket_blast', [layer('r.ogg')]],
  ])
  expect(layerURLsFor(layers, ['frag_blast', 'shot_br', 'rocket_blast'])).toEqual(['a1.ogg', 'a2.ogg', 'b.ogg', 'r.ogg'])
  expect(layerURLsFor(layers, [])).toEqual([])
})
