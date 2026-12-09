// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { LevelLensFlares3d, parseLevelLensFlares, particleCastOccluded } from './levelLensFlares3d'

const curve = (v: number, color?: [number, number, number]) => ({ min: v, max: v, ...(color ? { color } : {}) })

// One lens flare entry as the sidecar serves it (internal/weapons/level_effects.go LevelLensFlare),
// trimmed to one reflection; shaped exactly like a pad glow flare (parsePadFlare reads both).
const servedFlare = {
  falloff: [1.134464, 1.3962634],
  farFade: [10, 20],
  nearFade: [0, 0],
  reflections: [
    { texture: 'fx-426b31d5.png', srgb: true, rotationOffset: 0, radius: curve(0.7), scaleX: curve(0.3), scaleY: curve(0.3), intensity: curve(10), color: curve(0, [0.1, 0.2, 0.3]) },
  ],
}

const served = {
  lensFlares: { '11223344': servedFlare, aabbccdd: { ...servedFlare, reflections: [] } },
  lensPlacements: [
    { lens: '11223344', position: [1, 2, 3], orientation: [0, 0, 0] },
    { lens: 'aabbccdd', position: [4, 5, 6], orientation: [0, 0, 0] }, // its flare has no drawable reflection
    { lens: 'deadbeef', position: [7, 8, 9], orientation: [0, 0, 0] }, // no matching lensFlares entry
  ],
}

describe('parseLevelLensFlares', () => {
  it('keeps only placements whose lens decoded to a drawable flare', () => {
    const data = parseLevelLensFlares(served)!
    expect([...data.flares.keys()]).toEqual(['11223344'])
    expect(data.placements).toEqual([{ lens: '11223344', position: [1, 2, 3] }])
  })
  it('is null without the fields or any drawable placement', () => {
    expect(parseLevelLensFlares({})).toBeNull()
    expect(parseLevelLensFlares({ lensFlares: {}, lensPlacements: [] })).toBeNull()
    expect(parseLevelLensFlares({ lensFlares: { aabbccdd: { ...servedFlare, reflections: [] } }, lensPlacements: [{ lens: 'aabbccdd', position: [0, 0, 0] }] })).toBeNull()
  })
})

describe('particleCastOccluded', () => {
  it('casts up to the target less float slack only (no margin), and is blocked when it hits', () => {
    const eye = new THREE.Vector3(0, 0, 0)
    const target = new THREE.Vector3(10, 0, 0)
    const clear = particleCastOccluded(() => null, eye)
    expect(clear(target)).toBe(false)
    let asked = 0
    const blocked = particleCastOccluded((_, __, length) => ((asked = length), { point: new THREE.Vector3() }), eye)
    expect(blocked(target)).toBe(true)
    expect(asked).toBeGreaterThan(9.99)
  })
  it('never occludes a target at the eye', () => {
    const eye = new THREE.Vector3(0, 0, 0)
    const occluded = particleCastOccluded(() => ({ point: new THREE.Vector3() }), eye)
    expect(occluded(new THREE.Vector3(1e-4, 0, 0))).toBe(false)
  })
})

describe('LevelLensFlares3d', () => {
  // The placement's position [1, 2, 3] (Halo axes) is toThree'd to the scene's (1, 3, -2); the
  // camera stands 5 units back along +Z from it, looking straight at it (angle 0, distance 5: well
  // inside the served flare's farFade [10, 20] and falloff [1.134, 1.396] rad).
  const source = new THREE.Vector3(1, 3, -2)
  const cameraPosition = source.clone().add(new THREE.Vector3(0, 0, -5))
  const cameraForward = new THREE.Vector3(0, 0, 1)

  it('places a built flare at its placement, converted to the scene axes, and weighs it visible when clear', () => {
    const data = parseLevelLensFlares(served)!
    const flares = new LevelLensFlares3d(new THREE.Group(), 'base')
    flares.build(data)
    const identity = new THREE.Matrix4()
    flares.update(identity, identity, cameraPosition, cameraForward, () => false)
    const sprites = (flares as unknown as { drawn: { sprite: THREE.Sprite }[] }).drawn
    expect(sprites).toHaveLength(1)
    expect(sprites[0].sprite.visible).toBe(true)
  })
  it('hides the flare once occluded', () => {
    const data = parseLevelLensFlares(served)!
    const flares = new LevelLensFlares3d(new THREE.Group(), 'base')
    flares.build(data)
    const identity = new THREE.Matrix4()
    flares.update(identity, identity, cameraPosition, cameraForward, () => true)
    const sprites = (flares as unknown as { drawn: { sprite: THREE.Sprite }[] }).drawn
    expect(sprites[0].sprite.visible).toBe(false)
  })
  it('a moving source draws only in frames it is placed, where it is placed, and retests occlusion when it moves', () => {
    const flares = new LevelLensFlares3d(new THREE.Group(), 'base', '', false)
    const flare = parseLevelLensFlares(served)!.flares.get('11223344')!
    flares.buildMoving('p1:gadget:0:0', flare)
    flares.buildMoving('p1:gadget:0:0', flare) // built once
    expect(flares.movingCount).toBe(1)
    const identity = new THREE.Matrix4()
    const sprites = (flares as unknown as { drawn: { sprite: THREE.Sprite }[] }).drawn
    expect(sprites).toHaveLength(1)
    // Not placed: hidden.
    flares.update(identity, identity, cameraPosition, cameraForward, () => false)
    expect(sprites[0].sprite.visible).toBe(false)
    // Placed: drawn at its source (toward the camera by its radius), clear.
    let tests = 0
    expect(flares.place('p1:gadget:0:0', source, identity)).toBe(true)
    flares.update(identity, identity, cameraPosition, cameraForward, () => (tests++, false))
    expect(sprites[0].sprite.visible).toBe(true)
    expect(sprites[0].sprite.position.x).toBeCloseTo(1)
    expect(sprites[0].sprite.position.y).toBeCloseTo(3)
    const tested = tests
    // The next frame without a place: hidden again.
    flares.update(identity, identity, cameraPosition, cameraForward, () => false)
    expect(sprites[0].sprite.visible).toBe(false)
    // Moved far behind a wall with a still eye: the occlusion is tested again, not the last answer.
    flares.place('p1:gadget:0:0', source.clone().add(new THREE.Vector3(0, 2, 0)), identity)
    flares.update(identity, identity, cameraPosition, cameraForward, () => (tests++, true))
    expect(tests).toBeGreaterThan(tested)
    expect(sprites[0].sprite.visible).toBe(false)
    expect(flares.place('unknown', source, identity)).toBe(false)
  })
})
