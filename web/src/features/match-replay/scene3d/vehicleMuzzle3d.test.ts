// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { VehicleShotSource } from '../model/shotFx'
import { mountFlashSite } from './muzzleFlash3d'
import { vehicleShotMount } from './vehicleMuzzle3d'

function source(over: Partial<VehicleShotSource> = {}): VehicleShotSource {
  return { mount: null, weaponSource: 'vehicle', family: 'ghost', vehicle: 3, headingDeg: 90, shooterHeadingDeg: 45, ...over }
}

describe('vehicleShotMount', () => {
  it('fires a fixed gun from primary_trigger along the chassis heading', () => {
    const m = vehicleShotMount(source({ mount: { mountClass: 'fixed', ax: 0, ay: -0.4 } }))
    expect(m).toEqual({ markers: ['primary_trigger', 'turret'], headingDeg: 90, reach: 0 })
  })

  it('fires a turret from its pivot, its barrel reach along the shooter aim', () => {
    const m = vehicleShotMount(source({ mount: { mountClass: 'turret', ax: 0, ay: 0.2, reach: 0.3 } }))
    expect(m).toEqual({ markers: ['turret', 'primary_trigger'], headingDeg: 45, reach: 0.3 })
  })

  it('gives a turret whose shooter aim is not read no direction', () => {
    const m = vehicleShotMount(source({ mount: { mountClass: 'turret', ax: 0, ay: 0.2 }, shooterHeadingDeg: null }))
    expect(m?.headingDeg).toBeNull()
  })

  it('fires a vehicle weapon without a mount along the chassis heading', () => {
    expect(vehicleShotMount(source())?.headingDeg).toBe(90)
  })

  it('leaves a player weapon fired from a seat off the chassis', () => {
    expect(vehicleShotMount(source({ weaponSource: 'player' }))).toBeNull()
  })
})

describe('mountFlashSite', () => {
  const pos = new THREE.Vector3()
  const barrel = new THREE.Vector3()

  it('bursts at a mounted flight start, along the flight', () => {
    const path = { from: new THREE.Vector3(1, 2, 3), to: new THREE.Vector3(1, 2, 13), mounted: true }
    expect(mountFlashSite(path, pos, barrel)).toBe(true)
    expect(pos.toArray()).toEqual([1, 2, 3])
    expect(barrel.toArray()).toEqual([0, 0, 1])
  })

  it('does not burst for a flight off the chassis, or a mounted one with no direction', () => {
    expect(mountFlashSite({ from: new THREE.Vector3(), to: new THREE.Vector3(1, 0, 0) }, pos, barrel)).toBe(false)
    expect(mountFlashSite({ from: new THREE.Vector3(), to: null, mounted: true }, pos, barrel)).toBe(false)
  })
})
