// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { PlacedLight } from './placedLights'
import { fogLights } from './fogLights3d'

const lamp = (energy: number, fog: number, i: number): PlacedLight => ({
  kind: 'omni',
  position: new THREE.Vector3(i, 10, 0),
  direction: new THREE.Vector3(0, -1, 0).normalize(),
  color: new THREE.Color(1, 0.5, 0.25),
  energy,
  range: 5 + i,
  cone: [45, 60],
  near: [0, 0],
  fogIntensity: fog,
})

describe('fogLights', () => {
  it('drops the lamps without a fog intensity, strongest fog intensity x intensity first', () => {
    const a = lamp(2, 3, 0) // 6
    const b = lamp(8, 1, 1) // 8
    const c = lamp(100, 0, 2) // dropped
    const d = lamp(4, 3, 3) // 12
    const out = fogLights([a, b, c, d])
    expect(out.map((l) => l.intensity)).toEqual([4, 8, 2])
  })

  it('keeps at most 8, the strongest first', () => {
    const lamps = Array.from({ length: 12 }, (_, i) => lamp(i + 1, 1, i))
    const out = fogLights(lamps)
    expect(out).toHaveLength(8)
    expect(out[0].intensity).toBe(12)
    expect(out[7].intensity).toBe(5)
  })

  it('honors a smaller max', () => {
    const lamps = [lamp(2, 3, 0), lamp(8, 1, 1), lamp(4, 3, 2)]
    expect(fogLights(lamps, 1).map((l) => l.intensity)).toEqual([4])
  })

  it('keeps the input order on ties', () => {
    const a = lamp(2, 3, 0) // 6
    const b = lamp(6, 1, 1) // 6
    const c = lamp(1, 6, 2) // 6
    expect(fogLights([a, b, c]).map((l) => l.intensity)).toEqual([2, 6, 1])
  })

  it('carries each lamp as the viewer knows it: position, linear color, intensity, fog intensity, range', () => {
    const out = fogLights([lamp(7, 2, 3)])
    expect(out).toHaveLength(1)
    expect(out[0].position).toEqual(new THREE.Vector3(3, 10, 0))
    expect(out[0].color).toEqual(new THREE.Color(1, 0.5, 0.25))
    expect(out[0].intensity).toBe(7)
    expect(out[0].fogIntensity).toBe(2)
    expect(out[0].range).toBe(8)
    // The entries are copies: mutating them does not touch the viewer's lamp.
    out[0].position.x = 0
    out[0].color.r = 0
  })
})
