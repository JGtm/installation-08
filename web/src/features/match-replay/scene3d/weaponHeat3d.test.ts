// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { findCounterQuads, INPUT_HEAT, showRounds } from './ammoCounter3d'
import { WeaponHeatSimulation, type WeaponHeatRules } from './weaponHeat3d'

const rules: WeaponHeatRules = { heatPerShot: 0.165, recoveryThreshold: 0.02, overheatedThreshold: 1, lossPerSecond: 0.02, overheatedLossPerSecond: 0.35, ventingTime: 0.2, ventingExitHeat: 0.02, warningThreshold: 0.5, illumination: 0 }
const vent = { enter: 0.1, loop: 0.2, exit: 0.1 }
const sim = (shots: number[], reloads: { stages: { t: number; cut: boolean }[]; empty: boolean | null }[] = [], r = rules) => new WeaponHeatSimulation(r, shots, reloads, [], '2cf2bfd1', 10, vent)

describe('weapon heat', () => {
  it('overheats on the seventh shot and vents', () => {
    const s = sim([10, 10, 10, 10, 10, 10, 10])
    expect(s.at(1)).toBe(1)
    expect(s.at(1.1)).toBeCloseTo(0.965)
    expect(s.at(1.2)).toBeCloseTo(0.02)
  })
  it('cools linearly and seeks deterministically', () => {
    const s = sim([10, 20])
    expect(s.at(2)).toBeCloseTo(0.31)
    expect(s.at(5)).toBeCloseTo(0.25)
    expect(s.at(1.5)).toBeCloseTo(0.155)
    expect(s.at(5)).toBeCloseTo(sim([10, 20]).at(5))
  })
  it('lets the film vent override the simulation until the episode ends', () => {
    const s = sim([5, 11], [{ stages: [{ t: 10, cut: false }, { t: 15, cut: true }], empty: null }])
    expect(s.at(1.1)).toBe(1)
    expect(s.at(1.6)).toBeCloseTo(0.02)
  })
  it('never overheats at zero threshold', () => {
    const s = sim(Array(7).fill(10), [], { ...rules, overheatedThreshold: 0 })
    expect(s.at(1.3)).toBeCloseTo(0.994)
  })
  it('only counts events while the weapon is held', () => {
    const s = new WeaponHeatSimulation(rules, [10, 20, 30], [], [{ frame: 15, before: '2cf2bfd1', after: 'other' }, { frame: 25, before: 'other', after: '2cf2bfd1' }], '2cf2bfd1', 10, vent)
    expect(s.at(3)).toBeCloseTo(0.29)
  })
  it('drives the heat image even when the film has no ammo reading', () => {
    const map = new THREE.Texture()
    const material = new THREE.MeshStandardMaterial({ emissiveMap: map })
    material.userData.emissionImages = { entree: INPUT_HEAT, min: 0, max: 10, nombre: 10 }
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
    showRounds(findCounterQuads(mesh), null, null, 0.5)
    expect(map.offset.x).toBeCloseTo(0.5)
  })
})
