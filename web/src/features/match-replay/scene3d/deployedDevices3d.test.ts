// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { DeployedDevices3d, parseDeployedModels } from './deployedDevices3d'

describe('parseDeployedModels', () => {
  it('keeps the well-formed projectile keys by family', () => {
    expect(parseDeployedModels({ deployed_models: { sensor: 'proj149cabec', threat_seeker: 'proj452c58b1', bad: 'attach-1', n: 3 } }))
      .toEqual({ sensor: 'proj149cabec', threat_seeker: 'proj452c58b1' })
  })
  it('answers null for an index without the field (schema 98)', () => {
    expect(parseDeployedModels({ schema: 98 })).toBeNull()
    expect(parseDeployedModels(null)).toBeNull()
  })
})

describe('DeployedDevices3d', () => {
  const index = { deployed_models: { sensor: 'proj149cabec', threat_seeker: 'proj452c58b1' } }
  const model = (name: string) => {
    const g = new THREE.Group()
    g.name = name
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial()))
    return g
  }
  const models: Record<string, THREE.Object3D> = { proj149cabec: model('sensor'), proj452c58b1: model('seeker') }

  it('makes one hidden copy of each used model at load, and draws it at the placement', async () => {
    const root = new THREE.Group()
    const d = new DeployedDevices3d(root, () => '/lib', async (k) => models[k] ?? null, async () => index)
    const copies = await d.prepare(new Set(['sensor'] as const))
    expect(copies).toHaveLength(1)
    expect(copies[0].visible).toBe(false)
    expect(root.children).toContain(copies[0])
    d.begin()
    expect(d.device('sensor', new THREE.Vector3(1, 2, 3))).toBe(true)
    expect(copies[0].visible).toBe(true)
    expect(copies[0].position.toArray()).toEqual([1, 2, 3])
    // The seeker was not prepared (the film placed none): nothing is drawn for it.
    expect(d.device('seeker', new THREE.Vector3())).toBe(false)
    d.dispose()
  })

  it('draws nothing without the library entry (never a puck)', async () => {
    const root = new THREE.Group()
    const d = new DeployedDevices3d(root, () => '/lib', async (k) => models[k] ?? null, async () => ({ schema: 98 }))
    expect(await d.prepare(new Set(['sensor', 'seeker'] as const))).toEqual([])
    d.begin()
    expect(d.device('sensor', new THREE.Vector3())).toBe(false)
    expect(root.children).toHaveLength(0)
  })
})
