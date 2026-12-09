// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { packAtlas } from './bakedLight'
import { BakedLight } from './bakedLightShader'
import { graftHeroLights } from './heroLightShader3d'
import { guardLevelFog } from './lighting'
import { graftSuffix, replayGrafts } from './materialGrafts3d'

/**
 * The contract the merged draws (`pieceMerge3d`: painted weapons, Spartans) stand on: whatever
 * token the light grafts write into a program key TODAY, `replayGrafts` must reproduce it. The
 * grafts are applied through their real functions, never as pinned strings, so a renamed token
 * (b5a1f2f8 renamed baked-v5 to baked-v6 and every Spartan merge fell back for a day) fails here.
 */
describe('replayGrafts against the live graft tokens', () => {
  const keyed = (m: THREE.MeshStandardMaterial, base: string) => { m.customProgramCacheKey = () => base; return m }
  const grafted = (order: readonly ('fog' | 'baked' | 'hero')[]) => {
    // A fixed base key, as the painted materials have (ARMOR_PROGRAM_KEY): three's default key is
    // the compile hook's source text, which the grafts replace.
    const source = keyed(new THREE.MeshStandardMaterial(), 'test-source')
    const base = 'test-source'
    const light = new BakedLight([], packAtlas([]), 1, [])
    for (const g of order) {
      if (g === 'fog') guardLevelFog(source)
      else if (g === 'baked') light.apply(source)
      else graftHeroLights(source)
    }
    return { source, suffix: graftSuffix(source, base) }
  }

  for (const order of [['fog', 'baked', 'hero'], ['hero', 'baked'], ['baked'], ['fog', 'hero']] as const) {
    it(`replays ${order.join(' + ')} onto a fresh material with the same key suffix`, () => {
      const { source, suffix } = grafted(order)
      expect(suffix).not.toBeNull()
      const target = keyed(new THREE.MeshStandardMaterial(), 'test-merged')
      const targetBase = 'test-merged'
      expect(replayGrafts(target, source, suffix as string)).toBe(true)
      expect(graftSuffix(target, targetBase)).toBe(suffix)
    })
  }

  it('accepts the probe atlas part with its tile count (a live atlas)', () => {
    const { source, suffix } = grafted(['baked'])
    const withCount = (suffix as string).replace(/\|probe-atlas2(-\d+)?/, '|probe-atlas2-64')
    expect(replayGrafts(new THREE.MeshStandardMaterial(), source, withCount)).toBe(true)
  })

  it('refuses a token it does not know', () => {
    const { source } = grafted(['baked'])
    expect(replayGrafts(new THREE.MeshStandardMaterial(), source, '|some-new-graft-v1')).toBe(false)
  })
})
