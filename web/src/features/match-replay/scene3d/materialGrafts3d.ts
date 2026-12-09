// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * materialGrafts3d.ts — THE LIGHT PATCHES A MATERIAL CARRIES, READ FROM ITS PROGRAM KEY, AND THE
 * SAME PATCHES GIVEN TO ANOTHER MATERIAL (a merged draw's, `weaponMerge3d`).
 *
 * Each graft wraps the material's compile hook and appends its token to the program key
 * (`${previousKey()}|token`): the key after the material's own base lists its grafts in the order
 * they were applied, which is the order their hooks run. `replayGrafts` applies the same grafts in
 * that order to a target:
 *
 * - `|level-fog4`: `lighting.guardLevelFog` (shared uniforms);
 * - `|baked-v8|lamps-<bool>|probe-atlas2[-<n>]` (`BAKED_TOKEN`): the source's own baked light (`bakedLightShader.bakedLightOf`),
 *   `BakedLight.apply`, and the source's per-material `uLevelReflection` and `uCvwFlags` values copied;
 * - `|hero-v2`: `heroLightShader3d.graftHeroLights` (shared uniforms).
 *
 * An unknown token, or a baked token without a known baked light, is refused (false): the caller
 * then keeps the source's own draw. The caller compares the keys after the replay.
 */
import * as THREE from 'three'

import { BAKED_TOKEN, bakedLightOf, cvwFlagsOf, levelReflectionOf, setCvwFlags, setLevelReflection } from './bakedLightShader'
import { graftHeroLights } from './heroLightShader3d'
import { guardLevelFog } from './lighting'
import { probeSlotOf, setProbeSlot } from './probeAtlas3d'

/** graftSuffix: `material`'s program key after `base` (its grafts), null when the key does not start with `base`. */
export function graftSuffix(material: THREE.Material, base: string): string | null {
  const key = material.customProgramCacheKey()
  return key.startsWith(base) ? key.slice(base.length) : null
}

const FOG = '|level-fog4'
const HERO = '|hero-v2'
// The baked token, its lamps flag and the probe atlas part (`atlasCacheKey`): `apply` writes all
// three, so replaying it reproduces them. Built from `BAKED_TOKEN`: the bump to v6 with the atlas
// part (2026-11-28) went unseen here and every merged Spartan fell back to its pieces' draws.
const BAKED = new RegExp(`^${BAKED_TOKEN.replace(/[|-]/g, '\\$&')}\\|lamps-(?:true|false)(?:\\|probe-atlas2(?:-\\d+)?)?`)

/**
 * replayGrafts gives `target` the grafts listed by `suffix` (read from `source`, `graftSuffix`), in
 * their order; false when one of them is not known here (the target is then left part-grafted:
 * the caller drops it).
 */
export function replayGrafts(target: THREE.Material, source: THREE.Material, suffix: string): boolean {
  let rest = suffix
  while (rest.length > 0) {
    if (rest.startsWith(FOG)) {
      guardLevelFog(target)
      rest = rest.slice(FOG.length)
      continue
    }
    if (rest.startsWith(HERO)) {
      graftHeroLights(target)
      rest = rest.slice(HERO.length)
      continue
    }
    const baked = BAKED.exec(rest)
    if (baked) {
      const light = bakedLightOf(source)
      if (!light) return false
      light.apply(target)
      setLevelReflection(target, levelReflectionOf(source) > 0.5)
      setCvwFlags(target, cvwFlagsOf(source))
      setProbeSlot(target, probeSlotOf(source).value)
      rest = rest.slice(baked[0].length)
      continue
    }
    return false
  }
  return true
}

/**
 * graftValues: what a material's grafts hold per material (not shared by reference) and its own
 * reflection state, in one string: two materials with the same value draw alike under the same
 * grafts. `uLevelReflection` and `uCvwFlags` (baked light), the environment map and its intensity.
 */
export function graftValues(material: THREE.Material): string {
  const m = material as THREE.MeshStandardMaterial
  return `${levelReflectionOf(material)}|${cvwFlagsOf(material)}|${m.envMap?.uuid ?? '-'}|${m.envMapIntensity ?? '-'}|${probeSlotOf(material).value}`
}
