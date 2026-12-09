// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'

import { dispenserGrenadeAlive, dispenserGrenadesOf } from './dispenserGrenades'
import { buildGrenadeRestFx, explosionSeedOf } from './grenadeFx'
import { buildRestFx } from './shotImpactFx'

// deb8c6b1 (Live Fire): the plasma dispenser's first pair taken at 2661/2662, the next pair shot
// (detonations at 3652 and 3663), and a frag on another dispenser until the end.
const grenadeItems = [
  { t0: 14, t1: 2661, x: 11.37, y: 23.22, z: 0.41, r: 1, family: 'grenade_plasma', holder: 1382 },
  { t0: 14, t1: 2662, x: 11.37, y: 23.22, z: 0.41, r: 1, family: 'grenade_plasma', holder: 1382 },
  { t0: 14, x: -6.6, y: 30.2, z: 1.7, r: 0, family: 'grenade_frag', holder: 1399 },
  { t0: 3587, t1: 3652, x: 11.37, y: 23.22, z: 0.41, r: 1, family: 'grenade_plasma', holder: 1382, deto: { t: 3652, x: 11.33, y: 23.17, z: 0.72 } },
  { t0: 3587, t1: 3663, x: 11.37, y: 23.22, z: 0.41, r: 1, family: 'grenade_plasma', holder: 1382, deto: { t: 3663, x: 11.45, y: 23.29, z: 0.59 } },
]

const doc = (items: unknown) => ({ grenades: [], projectiles: [], shots: [], grenadeItems: items }) as unknown as ReplayDocumentReady

describe('dispenserGrenadesOf', () => {
  it('reads the document\'s dispenser grenades with their index, and none before schema 136', () => {
    const out = dispenserGrenadesOf(doc(grenadeItems))
    expect(out.map((g) => g.i)).toEqual([0, 1, 2, 3, 4])
    expect(out[2].t1).toBeUndefined()
    expect(out[3].deto).toEqual({ t: 3652, x: 11.33, y: 23.17, z: 0.72 })
    expect(dispenserGrenadesOf({ grenades: [] })).toEqual([])
  })

  it('keeps an entry only whole, and the index of the ones kept', () => {
    const out = dispenserGrenadesOf(doc([null, { t0: 1 }, grenadeItems[3]]))
    expect(out.map((g) => g.i)).toEqual([2])
  })

  it('says a grenade lies on its dispenser from its creation until its end', () => {
    const [taken, , frag, shot] = dispenserGrenadesOf(doc(grenadeItems))
    expect([13, 14, 2660, 2661].map((f) => dispenserGrenadeAlive(taken, f))).toEqual([false, true, true, false])
    expect(dispenserGrenadeAlive(frag, 1e6)).toBe(true)
    expect(dispenserGrenadeAlive(shot, 3651)).toBe(true)
    expect(dispenserGrenadeAlive(shot, 3652)).toBe(false)
  })
})

describe('a shot dispenser grenade in the end-of-flight effects', () => {
  it('detonates like a thrown grenade of its rank, at its place and frame, with the ledger id', () => {
    const fx = buildGrenadeRestFx(doc(grenadeItems))
    expect(fx).toEqual([
      { frame: 3652, x: 11.33, y: 23.17, z: 0.72, rank: 1, rest: false, seed: explosionSeedOf(3652), id: 'detonation/item/3' },
      { frame: 3663, x: 11.45, y: 23.29, z: 0.59, rank: 1, rest: false, seed: explosionSeedOf(3663), id: 'detonation/item/4' },
    ])
    // The list the screen and the sound read carries them too.
    expect(buildRestFx(doc(grenadeItems)).map((f) => f.id)).toEqual(['detonation/item/3', 'detonation/item/4'])
  })
})
