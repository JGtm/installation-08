// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { expect, it } from 'vitest'
import { mapSpecularSnapshot } from './mapSpecular3d'

it('reports distinct map materials, assigned cubes and their material parameters', () => {
  const cube = new THREE.Texture()
  const a = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0.8, envMap: cube, envMapIntensity: 1 })
  const b = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2, envMapIntensity: 1.5 })
  const meshes = [new THREE.Mesh(undefined, a), new THREE.Mesh(undefined, a), new THREE.Mesh(undefined, b)]
  expect(mapSpecularSnapshot(meshes, [cube], true)).toEqual({
    materials: 2, withEnvMap: 1, withLevelCube: 1,
    meanRoughness: 0.4, meanMetalness: 0.5, meanEnvMapIntensity: 1.25, specularFromLamps: true,
  })
  expect(mapSpecularSnapshot([], [], false)).toEqual({
    materials: 0, withEnvMap: 0, withLevelCube: 0,
    meanRoughness: 0, meanMetalness: 0, meanEnvMapIntensity: 0, specularFromLamps: false,
  })
})
