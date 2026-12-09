// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { litSeconds, litStep, newLitPlay, type LitEntry, type LitMaterial } from './litGenerators3d'

const k = (constant: number) => ({ constant, input: 0, function: 0 })

/** dd02e9b2 generator 0's material as exported (TestLitGeneratorFromGame), its curves made constants. */
function dynamoChunks(): LitEntry {
  const lit: LitMaterial = {
    ints: { initialCount: 25, max_count: 100, applyOrientToVel: 1, enableCollisions: 1, stoppedBehavior: 2, stopBounceThreshold: 8, collisionBehavior: 0 },
    floats: { particleLifetime: [1], particleLifetimeVar: [0.75], emitVelocity: [1.5, 0, 0], emitVar: [0.5], emitterSpread: [1.134464],
      sizeVar: [0.02], emitLocation: [0, 0, 0], emitterScaleFactor: [1, 1, 1], rotationRate: [0, 0], rotationVar: [0],
      collisionRange: [0.1], collisionOffset: [0.01], stopSpeedThreshold: [0.02] },
    properties: { size: k(0.03), emissionRadius: k(0.05), emitRate: k(0), gravityMultiplier: k(7.5), airResistance: k(0),
      instanceOverallScale: k(1), instanceScaleX: k(1), instanceScaleY: k(1), alphaProperty: k(1), rotation: k(0),
      collisionBounce: k(0.5), collisionBounceForward: k(1) },
    colorProperties: { colorProperty: { constant: 0, input: 0, function: 0, from: 0, to: 0 } },
    functions: [], colors: [[0.093, 0.105, 0.13]], textures: {}, maxInstances: 100,
  }
  return { kind: 'litparticles', name: 'b1c2aaad', shader: 'f45bd0ca', blend: 3, maxLifetime: 1, delay: [0, 0], duration: [0, 0], lit }
}

describe('lit particle generators (f45bd0ca)', () => {
  it('bursts initialCount chunks, each living 0.25 to 1 s, 0.01 to 0.05 u, flying 1 to 2 u/s within 65 degrees of the emitter X', () => {
    const gen = dynamoChunks()
    const st = newLitPlay(new THREE.Vector3(), 1, new THREE.Quaternion(), 7)
    litStep(gen, st, 0, null)
    expect(st.particles).toHaveLength(25)
    for (const p of st.particles) {
      expect(1 / p.inv).toBeGreaterThanOrEqual(0.25 - 1e-6)
      expect(1 / p.inv).toBeLessThanOrEqual(1 + 1e-6)
      expect(p.size).toBeGreaterThanOrEqual(0.01 - 1e-6)
      expect(p.size).toBeLessThanOrEqual(0.05 + 1e-6)
      const speed = p.vel.length()
      expect(speed).toBeGreaterThanOrEqual(1 - 1e-6)
      expect(speed).toBeLessThanOrEqual(2 + 1e-6)
      expect(p.vel.angleTo(new THREE.Vector3(1, 0, 0))).toBeLessThanOrEqual(1.134464 + 1e-6)
    }
    expect(litSeconds(gen)).toBe(1)
  })

  it('falls under gravityMultiplier / 2 and is gone after its life', () => {
    const gen = dynamoChunks()
    const st = newLitPlay(new THREE.Vector3(), 1, new THREE.Quaternion(), 7)
    litStep(gen, st, 0, null)
    const vz = st.particles[0].vel.z
    litStep(gen, st, 0.1, null)
    expect(st.particles[0].vel.z).toBeCloseTo(vz - 0.5 * 7.5 * 0.1)
    for (let i = 0; i < 40; i++) litStep(gen, st, 1 / 30, null)
    expect(st.particles).toHaveLength(0)
  })

  it('bounces off a floor at collisionBounce and stops (stoppedBehavior 2) once slower than stopSpeedThreshold', () => {
    const gen = dynamoChunks()
    const st = newLitPlay(new THREE.Vector3(), 1, new THREE.Quaternion(), 3)
    litStep(gen, st, 0, null)
    st.particles.length = 1
    const p = st.particles[0]
    p.pos.set(0, 0, 0.05)
    p.vel.set(0, 0, -1)
    p.inv = 0.1
    // The floor: game z = 0 is the view's y = 0.
    const floor = (from: THREE.Vector3, dir: THREE.Vector3, length: number) => {
      if (dir.y >= 0) return null
      const t = -from.y / dir.y
      return t >= 0 && t <= length ? { point: from.clone().addScaledVector(dir, t), normal: new THREE.Vector3(0, 1, 0) } : null
    }
    litStep(gen, st, 1 / 15, floor)
    expect(p.bounces).toBe(1)
    expect(p.vel.z).toBeGreaterThan(0)
    expect(p.pos.z).toBeGreaterThanOrEqual(0)
    // A slow hit (no gravity): bounced at 0.5, slower than 0.02, it stops where it is.
    gen.lit.properties.gravityMultiplier = k(0)
    p.pos.set(0, 0, 0.01)
    p.vel.set(0, 0, -0.03)
    for (let i = 0; i < 30 && p.active; i++) litStep(gen, st, 1 / 30, floor)
    expect(p.active).toBe(false)
    expect(p.vel.length()).toBe(0)
    expect(p.pos.z).toBeGreaterThanOrEqual(0)
  })
})
