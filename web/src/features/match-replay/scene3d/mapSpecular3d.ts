// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { probeParts } from './probes3d'

export function mapSpecularSnapshot(meshes: readonly THREE.Mesh[], cubes: readonly (THREE.Texture | null)[], lamps: boolean) {
  const materials = new Set<THREE.MeshStandardMaterial>()
  for (const mesh of meshes) {
    for (const m of [mesh.material, ...(probeParts.get(mesh)?.map((p) => p.material) ?? [])].flat()) {
      if (m instanceof THREE.MeshStandardMaterial) materials.add(m)
    }
  }
  const list = [...materials]
  const mean = (f: (m: THREE.MeshStandardMaterial) => number) => list.length ? list.reduce((s, m) => s + f(m), 0) / list.length : 0
  return {
    materials: list.length,
    withEnvMap: list.filter((m) => m.envMap !== null).length,
    withLevelCube: list.filter((m) => m.envMap !== null && cubes.includes(m.envMap)).length,
    meanRoughness: mean((m) => m.roughness),
    meanMetalness: mean((m) => m.metalness),
    meanEnvMapIntensity: mean((m) => m.envMapIntensity),
    specularFromLamps: lamps,
  }
}
