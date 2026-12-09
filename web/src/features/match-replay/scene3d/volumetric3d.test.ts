// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { marchBounds, packFogLights, transmittance, VolumetricPass } from './volumetric3d'
import { coneCosines } from './clusteredLights'
import type { PlacedLight } from './placedLights'

describe('volumetric integration', () => {
  it('limits each lamp march to the ray intersection with its range', () => {
    const pass = new VolumetricPass(new THREE.PerspectiveCamera(), () => null, new THREE.DirectionalLight())
    const fragment = (pass as unknown as { march: THREE.ShaderMaterial }).march.fragmentShader
    expect(fragment).toContain('float halfChord=sqrt(range*range-h2)')
    expect(fragment).toContain('float lampStep=(lampEnd-lampStart)/12.0')
    pass.dispose()
  })
  it('clamps the march to the fog window and the surface', () => {
    expect(marchBounds(2, 20, 8)).toEqual([2, 8])
    expect(marchBounds(2, 20, 40)).toEqual([2, 20])
    expect(marchBounds(2, 20, 1)).toEqual([2, 2])
    expect(marchBounds(-2, 20, 5)).toEqual([0, 5])
  })
  it('uses Beer-Lambert transmittance since the window start', () => {
    expect(transmittance(0.2, 5)).toBeCloseTo(Math.exp(-1))
    expect(transmittance(0.2, -1)).toBe(1)
  })
  it('packs the strongest eight lights and zero pads unused slots', () => {
    const lamp = (n: number): PlacedLight => ({ kind: 'omni', position: new THREE.Vector3(n, 0, 0), direction: new THREE.Vector3(), color: new THREE.Color(1, 0.5, 0.25), energy: n, range: 5, cone: [0, 0], near: [0, 0], fogIntensity: 2 })
    const few = packFogLights([lamp(1)])
    expect(few.positions).toHaveLength(8)
    expect(few.colors[0].w).toBeCloseTo(2)
    const spot = packFogLights([{ ...lamp(1), kind: 'spot', direction: new THREE.Vector3(0, -1, 0), cone: [30, 60], near: [1, 2] }])
    // w: the far window's start (lampFar); the spot's cosines as the lamp records take them (coneCosines).
    expect(spot.directions[0].toArray()).toEqual([0, -1, 0, 0])
    expect(spot.shapes[0].toArray()).toEqual([...coneCosines([30, 60]), 1, 2])
    expect(few.shapes[0].x).toBe(-2)
    expect(few.positions[1].toArray()).toEqual([0, 0, 0, 0])
    expect(few.colors[1].toArray()).toEqual([0, 0, 0, 0])
    const many = packFogLights(Array.from({ length: 10 }, (_, i) => lamp(i + 1)))
    expect(many.positions.map((p) => p.x)).toEqual([10, 9, 8, 7, 6, 5, 4, 3])
  })
  it('uses density, per-step length and camera transmittance without an extra phase multiplier', () => {
    const pass = new VolumetricPass(new THREE.PerspectiveCamera(), () => null, new THREE.DirectionalLight())
    const shader = (pass as unknown as { march: THREE.ShaderMaterial }).march.fragmentShader
    expect(shader).toContain('lampSum+=lit*ramp*terrainFactor(eye+ray*t)*exp(-density*lod)')
    // The light record's falloff and the spot's static shadow, as the surfaces take them.
    expect(shader).toContain('float lit=lampFar(r,directions[i].w,range);')
    expect(shader).toContain('lit*=spotT*spotT;')
    expect(shader).toContain('lit*=fogLampShadow(tiles[i],shUv,shZ);')
    expect(shader).toContain('lightIntensity*lampSum*lampStep;')
    expect(shader).toContain('(sum+lamps*fogTint)*density*(1.0-fade)')
    expect(shader).not.toContain('lampStep*3.141592653589793')
    const sigma = 0.02, path = 40, steps = 12
    expect(transmittance(sigma, path / steps) ** steps).toBeCloseTo(Math.exp(-sigma * path), 12)
    pass.dispose()
  })
  it('uses isotropic tinted lamp scattering with view-ray extinction', () => {
    const pass = new VolumetricPass(new THREE.PerspectiveCamera(), () => null, new THREE.DirectionalLight())
    pass.setFog({ tint: [0.2, 0.4, 0.8], density: 0.02, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5 }, [])
    const march = (pass as unknown as { march: THREE.ShaderMaterial }).march
    expect(march.uniforms.fogTint.value.toArray()).toEqual([0.2, 0.4, 0.8])
    expect(march.uniforms.lightIntensity.value).toBe(0.5)
    expect(march.uniforms.nearFade.value.toArray()).toEqual([0, 0])
    pass.setFog({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5, nearFade: [0.3, 0.2] }, [])
    expect(march.uniforms.nearFade.value.toArray()).toEqual([0.3, 0.2])
    expect(march.fragmentShader).toContain('lampSum+=lit*ramp*terrainFactor(eye+ray*t)*exp(-density*lod)')
    expect(march.fragmentShader).toContain('(sum+lamps*fogTint)*density*(1.0-fade)')
    // The natural term samples the probe field at every slice (the game's froxel march), not once.
    expect(march.fragmentShader).toContain('float rest=hazeAir(pos,ray,air)')
    expect(march.fragmentShader).not.toContain('0.079577')
    expect(transmittance(0.02, 10)).toBeLessThan(transmittance(0.02, 4))
    expect(transmittance(0.02, 40)).toBeLessThan(transmittance(0.02, 10))
    pass.dispose()
  })
})

describe('the lamps in the fog (Library forge-light-bag.md section 2, aaf54e36)', () => {
  it("hands a shadowed spot's tile and its own up to the march", () => {
    const spot: PlacedLight = { kind: 'spot', position: new THREE.Vector3(0, 5, 0), direction: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1), color: new THREE.Color(0, 0.5, 1), energy: 1000, range: 15, cone: [0, 70], near: [0, 0], fogIntensity: 1, farStart: 2, forge: true }
    const omni: PlacedLight = { ...spot, kind: 'omni', up: undefined, forge: undefined, energy: 10 }
    const packed = packFogLights([omni, spot], (l) => (l === spot ? { offset: 4096, side: 512, near: 0.15, far: 15 } : undefined))
    expect(packed.colors[0].toArray()).toEqual([0, 0.5, 1, 1000])
    expect(packed.directions[0].w).toBe(2)
    expect(packed.tiles[0].toArray()).toEqual([4096, 512, 0.15, 15])
    expect(packed.ups[0].toArray()).toEqual([0, 0, 1, 3])
    expect(packed.tiles[1].toArray()).toEqual([0, 0, 0, 0])
  })
})