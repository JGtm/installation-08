// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { spaceLookupOf } from './acousticSpace'
import type { AmbienceLayout } from './ambienceZones'
import type { FootstepManifest } from './footstepManifest'
import { withGameShots } from './gameShotSound'
import { layerPlaysIn, type SoundLayer } from './layeredSound'

const take = (n: number) => ({ file: `foot_${n}.ogg`, media: n, durationMs: 1000, gainDb: 0 })

// The Bandit's first-person shape (snd! 781c84c6, switch 19cf2457): a click layer and the tail
// layer, a switch on acoustic_space_type. interiornarrow (09c1d050) plays the short tails 11-12,
// interiorsmall/interiormed the mid ones 13-14, the default exterioropen (and the other exteriors)
// the long ones 15-16.
const MANIFEST: FootstepManifest = {
  version: 17,
  feet: {},
  movement: {},
  shots: { hinf_bandit: { takes: [take(1)], layers: [[0]] } },
  shotsFirstPerson: {
    hinf_bandit: {
      takes: [take(10), take(11), take(12), take(13), take(14), take(15), take(16)],
      layers: [[0], [1, 2, 3, 4, 5, 6]],
      spaces: [
        null,
        {
          default: 'd44dad57',
          branches: [
            { values: ['09c1d050'], takes: [1, 2] },
            { values: ['4a695f35', 'dcfff122'], takes: [3, 4] },
            { values: ['1542dac0', '75c5a7a8', '89c28a2f', 'd44dad57'], takes: [5, 6] },
          ],
        },
      ],
    },
  },
}

// A narrow corridor (Interior Narrow, snde 0f717847) inside the map's catch-all (Exterior Open, a519ed76).
const LAYOUT: AmbienceLayout = {
  fallback: '',
  files: {},
  zones: [
    { zone: 0, loop: '', reverb: 'a519ed76', floor: -100, height: 200, points: [[-100, -100], [100, -100], [100, 100], [-100, 100]] },
    { zone: 1, loop: '', reverb: '0f717847', floor: 0, height: 5, points: [[0, 0], [10, 0], [10, 2], [0, 2]] },
  ],
  fallbackReverb: 'a519ed76',
}

const tailOf = (out: ReturnType<typeof withGameShots>) => out.find((e) => e.stem !== 'foot_10')

describe('acoustic space of the own shot', () => {
  it('draws the tail from the Interior Narrow branch only, in a narrow zone', () => {
    const space = spaceLookupOf(LAYOUT)
    expect(space({ x: 5, y: 1 })).toBe('09c1d050')
    const out = withGameShots([{ ms: 0, stem: 'hinf_bandit', spaceAt: { x: 5, y: 1 } }], MANIFEST, undefined, space)
    expect(tailOf(out)!.variants).toEqual(['foot_11', 'foot_12'])
  })

  it('draws from the catch-all zone outside every room, and from the default branch with no zone at all', () => {
    const space = spaceLookupOf(LAYOUT)
    expect(space({ x: 50, y: 50 })).toBe('d44dad57')
    const noZone = withGameShots([{ ms: 0, stem: 'hinf_bandit' }], MANIFEST, undefined, spaceLookupOf({ ...LAYOUT, zones: [], fallbackReverb: undefined }))
    expect(tailOf(noZone)!.variants).toEqual(['foot_15', 'foot_16'])
    // No layout loaded yet: nothing sets the switch, its default plays.
    const noLayout = withGameShots([{ ms: 0, stem: 'hinf_bandit', spaceAt: { x: 5, y: 1 } }], MANIFEST)
    expect(tailOf(noLayout)!.variants).toEqual(['foot_15', 'foot_16'])
  })
})

describe('acoustic space of a layered blast', () => {
  // Frag's shape (version 19): an interior branch and an exterior one (default d44dad57), one pool
  // each here, and an unspaced tail.
  const interior: SoundLayer = { urls: ['i'], offsetMs: 0, gainDb: 0, space: { values: ['09c1d050', '43c34786', '4a695f35', 'dcfff122'], default: 'd44dad57' } }
  const exterior: SoundLayer = { urls: ['e'], offsetMs: 0, gainDb: 0, space: { values: ['1542dac0', '41340480', '75c5a7a8', '89c28a2f', 'd44dad57'], default: 'd44dad57' } }
  const tail: SoundLayer = { urls: ['t'], offsetMs: 0, gainDb: 0 }
  const layers = [interior, exterior, tail]
  const playing = (value: string | null) => layers.filter((l) => layerPlaysIn(l, layers, value)).map((l) => l.urls[0])

  it('plays the branch the zone selects, and the unspaced layers always', () => {
    expect(playing('09c1d050')).toEqual(['i', 't'])
    expect(playing('41340480')).toEqual(['e', 't'])
  })

  it('plays the default branch with no zone or a value no branch lists', () => {
    expect(playing(null)).toEqual(['e', 't'])
    expect(playing('00000000')).toEqual(['e', 't'])
  })
})