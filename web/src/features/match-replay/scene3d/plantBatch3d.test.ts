// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { attachLevelPick, batchPlants, buildPlantBatch, INSTANCED_SHADOW_NAME, mergeAttributesLike, plantBatchCounts, plantLevelsOf, type GltfParserLike } from './plantBatch3d'
import { SHADOW_PROXY_LAYER } from './shadowProxy3d'
import { probeSurface, tagSurface } from './surfaceProbe3d'

function tri(size: number, extra = false): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, size, 0, 0, 0, size, 0], 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
  if (extra) g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2))
  g.setIndex([0, 1, 2])
  return g
}

function plantMesh(count: number, material: THREE.Material): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(tri(1), material, count)
  const m = new THREE.Matrix4()
  for (let i = 0; i < count; i++) inst.setMatrixAt(i, m.makeTranslation(i * 100, 0, 0))
  inst.castShadow = true
  inst.userData.levelupPlant = { levelMeshes: [7, 8], levelGeometry: [0, 1, 2, -1], starts: Array.from({ length: count }, () => [0, 10, 20, 40]) }
  inst.userData.probe = 3
  return inst
}

const levelsOf = (inst: THREE.InstancedMesh) => inst.userData.levelupPlant

describe('buildPlantBatch', () => {
  it('adds every level as a geometry, every placement as an instance, and shares the material', () => {
    const material = new THREE.MeshStandardMaterial()
    const inst = plantMesh(3, material)
    const built = buildPlantBatch(inst, [tri(0.5), tri(0.25)], levelsOf(inst), false)!
    expect(built).not.toBeNull()
    expect(built.batch.material).toBe(material)
    expect(built.batch.instanceCount).toBe(3)
    expect(built.levelIds).toEqual([0, 1, 2, -1])
    expect(built.batch.castShadow).toBe(true)
    expect(built.batch.userData.probe).toBe(3)
    expect(built.batch.perObjectFrustumCulled).toBe(false)
    expect(built.batch.sortObjects).toBe(false)
    const m = new THREE.Matrix4()
    built.batch.getMatrixAt(2, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).x).toBe(200)
  })

  it('picks each placement by distance through its cell', () => {
    const inst = plantMesh(2, new THREE.MeshStandardMaterial())
    const { batch, cells } = buildPlantBatch(inst, [tri(0.5), tri(0.25)], levelsOf(inst), false)!
    cells!.update(new THREE.Vector3(0, 0, 15), batch)
    expect(batch.getGeometryIdAt(0)).toBe(1) // 15 m: level 1
    expect(batch.getVisibleAt(1)).toBe(false) // ~100 m: level 3 draws nothing
  })

  it('pins every placement to the node mesh, whatever levelGeometry[0] says', () => {
    const inst = plantMesh(2, new THREE.MeshStandardMaterial())
    inst.userData.levelupPlant.levelGeometry = [1, 2]
    const built = buildPlantBatch(inst, [tri(0.5), tri(0.25)], levelsOf(inst), true)!
    expect(built.cells).toBeNull()
    expect(built.batch.getGeometryIdAt(0)).toBe(0)
    expect(built.batch.getGeometryIdAt(1)).toBe(0)
  })

  it('keeps the plant instanced when a level lacks an attribute', () => {
    const inst = new THREE.InstancedMesh(tri(1, true), new THREE.MeshStandardMaterial(), 1)
    expect(buildPlantBatch(inst, [tri(0.5)], { levelMeshes: [7], levelGeometry: [0, 1], starts: [[0, 10]], foliage: false, rtgo: null, mesh: null }, false)).toBeNull()
  })
})

describe('batchPlants, several nodes', () => {
  const parser = (associations: [THREE.Material, number][]): GltfParserLike => ({
    getDependency: async () => new THREE.Group(),
    associations: new Map<unknown, { materials?: number }>(associations.map(([m, i]) => [m, { materials: i }])),
  })
  const node = (material: THREE.Material, x: number, starts: number[]) => {
    const inst = new THREE.InstancedMesh(tri(1), material, 2)
    const m = new THREE.Matrix4()
    inst.setMatrixAt(0, m.makeTranslation(0, 0, 0))
    inst.setMatrixAt(1, m.makeTranslation(0, 0, 50))
    inst.position.set(x, 0, 0) // a node transform, folded into the placements
    inst.userData.levelupPlant = { levelMeshes: [], levelGeometry: [0], starts: [starts, starts], foliage: false }
    return inst
  }

  it('draws every node of one material as ONE batch, each placement where its node put it', async () => {
    const material = new THREE.MeshStandardMaterial()
    const source = new THREE.MeshStandardMaterial()
    const scene = new THREE.Group()
    const a = node(material, 10, [0])
    const b = node(material, 20, [0])
    const holder = new THREE.Group()
    holder.add(b)
    scene.add(a, holder)
    scene.updateMatrixWorld(true)
    const draws = await batchPlants([{ mesh: a, source }, { mesh: b, source }], parser([[source, 1]]), false)
    expect(draws).toHaveLength(2)
    expect(draws[0].draw).toBe(draws[1].draw)
    const batch = draws[0].draw as unknown as THREE.BatchedMesh
    expect(batch.isBatchedMesh).toBe(true)
    expect(batch.parent).toBe(scene)
    expect(batch.instanceCount).toBe(4)
    expect(a.parent).toBeNull()
    expect(b.parent).toBeNull()
    const m = new THREE.Matrix4()
    const xs = [0, 1, 2, 3].map((i) => new THREE.Vector3().setFromMatrixPosition(batch.getMatrixAt(i, m)).x)
    expect(xs).toEqual([10, 10, 20, 20])
  })

  it('the inspector names the hit node\'s own material, not the batch\'s first', async () => {
    const material = new THREE.MeshStandardMaterial()
    const source = new THREE.MeshStandardMaterial()
    const scene = new THREE.Group()
    const a = node(material, 10, [0])
    const b = node(material, 20, [0])
    tagSurface(a, Object.assign(new THREE.MeshStandardMaterial(), { name: 'mat_first' }), 1, 'structure')
    tagSurface(b, Object.assign(new THREE.MeshStandardMaterial(), { name: 'mat_second' }), 2, 'structure')
    scene.add(a, b)
    scene.updateMatrixWorld(true)
    await batchPlants([{ mesh: a, source }, { mesh: b, source }], parser([[source, 1]]), false)
    scene.updateMatrixWorld(true)
    const at = (x: number) => {
      const camera = new THREE.PerspectiveCamera(10, 1, 0.1, 100)
      camera.position.set(x, 0.2, 10)
      camera.lookAt(x, 0.2, 0)
      camera.updateMatrixWorld(true)
      return probeSurface([scene], camera, new THREE.Vector2(0, 0))?.material
    }
    expect(at(20.2)).toBe('mat_second')
    expect(at(10.2)).toBe('mat_first')
  })

  it('keeps nodes of different materials in different batches', async () => {
    const source = new THREE.MeshStandardMaterial()
    const scene = new THREE.Group()
    const a = node(new THREE.MeshStandardMaterial(), 0, [0])
    const b = node(new THREE.MeshStandardMaterial(), 5, [0])
    scene.add(a, b)
    scene.updateMatrixWorld(true)
    const draws = await batchPlants([{ mesh: a, source }, { mesh: b, source }], parser([[source, 1]]), false)
    expect(draws[0].draw).not.toBe(draws[1].draw)
    expect(scene.children).toHaveLength(2)
  })
})

describe('mergeAttributesLike', () => {
  it('gives a level the finest primitive\'s merged row and its folded mask set', () => {
    const finest = tri(1, true)
    finest.setAttribute('cRow', new THREE.BufferAttribute(new Float32Array([7, 7, 7]), 1))
    finest.setAttribute('cMacro', finest.getAttribute('uv'))
    const level = tri(0.5, true)
    mergeAttributesLike(level, finest)
    expect(Array.from(level.getAttribute('cRow').array)).toEqual([7, 7, 7])
    expect(level.getAttribute('cMacro')).toBe(level.getAttribute('uv'))
  })

  it('adds nothing to a level of an unmerged node', () => {
    const level = tri(0.5)
    mergeAttributesLike(level, tri(1))
    expect(level.getAttribute('cRow')).toBeUndefined()
    expect(level.getAttribute('cMacro')).toBeUndefined()
  })
})

describe('plantLevelsOf', () => {
  it('reads foliage, and takes a node without it (BuildFormat 130) as a plant', () => {
    const o = new THREE.Object3D()
    o.userData.levelupPlant = { levelMeshes: [], levelGeometry: [0], starts: [], foliage: false }
    expect(plantLevelsOf(o)?.foliage).toBe(false)
    o.userData.levelupPlant = { levelMeshes: [], levelGeometry: [0], starts: [] }
    expect(plantLevelsOf(o)?.foliage).toBe(true)
  })
})

describe('attachLevelPick', () => {
  const renderer = {} as THREE.WebGLRenderer
  const scene = new THREE.Scene()
  const placed = (camera: THREE.Camera, x: number) => {
    camera.position.set(x, 0, 0)
    camera.updateMatrixWorld(true)
    return camera
  }
  it('picks for a perspective camera, not for an orthographic one or a shadow render', () => {
    const inst = plantMesh(2, new THREE.MeshStandardMaterial())
    const { batch, cells } = buildPlantBatch(inst, [tri(0.5), tri(0.25)], levelsOf(inst), false)!
    attachLevelPick(batch, cells!)
    const g = batch.geometry
    const m = batch.material as THREE.Material
    const group = null as unknown as THREE.Group
    batch.onBeforeRender(renderer, scene, placed(new THREE.PerspectiveCamera(), 15), g, m, group)
    expect(batch.getGeometryIdAt(0)).toBe(1) // 15 m: level 1
    batch.onBeforeRender(renderer, scene, placed(new THREE.OrthographicCamera(), 0), g, m, group)
    expect(batch.getGeometryIdAt(0)).toBe(1) // the top-down view draws what the view picked
    const lamp = placed(new THREE.PerspectiveCamera(), 30)
    batch.onBeforeShadow(renderer, scene, lamp, lamp, g, m, group)
    expect(batch.getGeometryIdAt(0)).toBe(1) // a spot lamp's shadow camera does not re-pick
  })
})

describe('batchPlants', () => {
  it('loads the level meshes, takes the same material primitive and replaces the instanced mesh', async () => {
    const source = new THREE.MeshStandardMaterial()
    const other = new THREE.MeshStandardMaterial()
    const placed = new THREE.MeshStandardMaterial()
    const inst = plantMesh(2, placed)
    const parent = new THREE.Group()
    parent.add(inst)
    const level = (size: number) => {
      const g = new THREE.Group()
      g.add(new THREE.Mesh(tri(9), other), new THREE.Mesh(tri(size), source))
      return g
    }
    const meshes = new Map<number, THREE.Object3D>([[7, level(0.5)], [8, level(0.25)]])
    const parser: GltfParserLike = {
      getDependency: async (_type, index) => meshes.get(index),
      associations: new Map<unknown, { materials?: number }>([[source, { materials: 4 }], [other, { materials: 5 }]]),
    }
    const prepared: THREE.BufferGeometry[] = []
    const draws = await batchPlants([{ mesh: inst, source, prepare: (g) => prepared.push(g) }], parser, false)
    expect(inst.parent).toBeNull()
    const batch = parent.children[0] as THREE.BatchedMesh
    expect(batch.isBatchedMesh).toBe(true)
    expect(draws).toHaveLength(1)
    expect(draws[0].draw).toBe(batch)
    expect(draws[0].entry.mesh).toBe(inst)
    expect(batch.material).toBe(placed)
    expect(prepared).toHaveLength(2)
    expect(prepared[0].getAttribute('position').getX(1)).toBe(0.5)
  })

  /** Two nodes of one material, each with two levels loaded from the parser (meshes 7 and 8). */
  const withLevels = (finest: () => THREE.BufferGeometry, levelGeometry: (size: number) => THREE.BufferGeometry, material: THREE.Material = new THREE.MeshStandardMaterial()) => {
    const source = new THREE.MeshStandardMaterial()
    const scene = new THREE.Group()
    const nodes = [0, 1].map((n) => {
      const inst = new THREE.InstancedMesh(finest(), material, 2)
      const m = new THREE.Matrix4()
      inst.setMatrixAt(0, m.makeTranslation(n * 10, 0, 0))
      inst.setMatrixAt(1, m.makeTranslation(n * 10, 0, 100))
      inst.userData.levelupPlant = { levelMeshes: [7, 8], levelGeometry: [0, 1, 2, -1], starts: [[0, 10, 20, 40], [0, 10, 20, 40]], foliage: false }
      scene.add(inst)
      return inst
    })
    scene.updateMatrixWorld(true)
    const meshes = new Map<number, THREE.Object3D>([[7, new THREE.Mesh(levelGeometry(0.5), source)], [8, new THREE.Mesh(levelGeometry(0.25), source)]])
    const parser: GltfParserLike = {
      getDependency: async (_type, index) => meshes.get(index),
      associations: new Map<unknown, { materials?: number }>([[source, { materials: 4 }]]),
    }
    return { scene, nodes, parser, entries: nodes.map((mesh) => ({ mesh, source })) }
  }
  /** A finest whose normals `packNormals` packed (the scene's), as the map's are at load. */
  const packedFinest = () => {
    const g = tri(1)
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]), 3, true))
    return g
  }

  it('packs the levels\' float normals like the finest\'s, so the nodes with levels batch (Batch H: every one stayed instanced)', async () => {
    const { scene, nodes, parser, entries } = withLevels(packedFinest, (s) => tri(s))
    const draws = await batchPlants(entries, parser, false)
    expect(draws[0].draw).toBe(draws[1].draw)
    expect((draws[0].draw as unknown as THREE.BatchedMesh).isBatchedMesh).toBe(true)
    expect(nodes.every((n) => n.parent === null)).toBe(true)
    expect(scene.children).toHaveLength(1)
    expect(plantBatchCounts).toMatchObject({ batches: 1, batched: 2, kept: 0, levelsAtFinest: 0 })
    // The levels' normals are the finest's packing (8-bit normalized), the levels themselves in the batch.
    const level = (await parser.getDependency('mesh', 7)) as THREE.Mesh
    const n = level.geometry.getAttribute('normal')
    expect(n.normalized).toBe(true)
    expect(n.array).toBeInstanceOf(Int8Array)
    expect(n.getZ(0)).toBe(1)
  })

  it('draws a level that still differs with the finest, and keeps the batch', async () => {
    const { parser, entries } = withLevels(() => tri(1, true), (s) => tri(s))
    const draws = await batchPlants(entries, parser, false)
    expect(draws[0].draw).toBe(draws[1].draw)
    expect((draws[0].draw as unknown as THREE.BatchedMesh).isBatchedMesh).toBe(true)
    expect(plantBatchCounts).toMatchObject({ batches: 1, batched: 2, levelsAtFinest: 4 })
    // Levels 1 and 2 of each node draw its finest: placement 0 seen from 15 m (level 1) keeps the
    // finest's geometry, and no level geometry was added (one per node).
    const batch = draws[0].draw as unknown as THREE.BatchedMesh
    const finestId = batch.getGeometryIdAt(0)
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 0, 15)
    camera.updateMatrixWorld(true)
    batch.onBeforeRender({} as THREE.WebGLRenderer, new THREE.Scene(), camera, batch.geometry, batch.material as THREE.Material, null as unknown as THREE.Group)
    expect(batch.getVisibleAt(0)).toBe(true)
    expect(batch.getGeometryIdAt(0)).toBe(finestId)
    expect((batch as unknown as { _geometryInfo: unknown[] })._geometryInfo).toHaveLength(2)
  })

  it('keeps a node with a layered material of its own instanced (its maps fill the texture units; a batch binds two more)', async () => {
    const layered = new THREE.MeshStandardMaterial()
    layered.userData.textures = [new THREE.Texture()]
    const { nodes, parser, entries } = withLevels(packedFinest, (s) => tri(s), layered)
    const draws = await batchPlants(entries, parser, false)
    expect(draws.map((d) => d.draw)).toEqual(nodes)
    expect(nodes.every((n) => n.parent !== null)).toBe(true)
    expect(plantBatchCounts).toMatchObject({ batches: 0, kept: 2, ownLayered: 2 })
  })

  it('moves a batch\'s cast shadow to a sun-only sibling (the merged map\'s shadow layer), drawing the batch\'s own list in the shadow pass only', async () => {
    const { scene, parser, entries } = withLevels(packedFinest, (s) => tri(s))
    for (const e of entries) e.mesh.castShadow = true
    const draws = await batchPlants(entries, parser, false)
    const batch = draws[0].draw as unknown as THREE.BatchedMesh
    expect(batch.castShadow).toBe(false)
    const sibling = scene.children.find((o) => o.name === INSTANCED_SHADOW_NAME) as unknown as THREE.BatchedMesh
    expect(sibling).toBeDefined()
    expect(sibling.castShadow).toBe(true)
    expect(sibling.layers.mask).toBe(1 << SHADOW_PROXY_LAYER)
    expect(plantBatchCounts.shadows).toBe(1)
    const list = (o: THREE.BatchedMesh) => (o as unknown as { _multiDrawCount: number })._multiDrawCount
    const renderer = { info: { render: { frame: 1 } } } as unknown as THREE.WebGLRenderer
    const sun = new THREE.OrthographicCamera()
    const g = batch.geometry
    const m = batch.material as THREE.Material
    const group = null as unknown as THREE.Group
    sibling.onBeforeShadow(renderer, new THREE.Scene(), sun, sun, g, m, group)
    expect(list(sibling)).toBe(list(batch))
    expect(list(sibling)).toBeGreaterThan(0)
    // A camera that sees every layer (not a shadow pass): nothing.
    sibling.onBeforeRender(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), g, m, group)
    expect(list(sibling)).toBe(0)
  })

  it('leaves the plants casting as they did (instanced since 128, never on the merged map\'s shadow layer)', async () => {
    const { scene, parser, entries } = withLevels(packedFinest, (s) => tri(s))
    for (const e of entries) {
      e.mesh.castShadow = true
      e.mesh.userData.levelupPlant.foliage = true
    }
    const draws = await batchPlants(entries, parser, false)
    expect((draws[0].draw as THREE.Mesh).castShadow).toBe(true)
    expect(scene.children.some((o) => o.name === INSTANCED_SHADOW_NAME)).toBe(false)
  })

  it('pins a marked mesh to its coarsest level everywhere (Jordan\'s Aquarius plants), out of the distance pick', async () => {
    const { parser, entries } = withLevels(packedFinest, (s) => tri(s))
    entries[0].mesh.userData.levelupPlant.foliage = true
    entries[0].mesh.userData.levelupPlant.levelGeometry = [0, 1, 2, -1]
    const draws = await batchPlants(entries, parser, false, 'ctf_aquarius')
    const batch = draws[0].draw as unknown as THREE.BatchedMesh
    expect(plantBatchCounts).toMatchObject({ batches: 1, pinnedNodes: 1, pinnedPlacements: 2 })
    expect(plantBatchCounts.marks).toEqual(['ctf_aquarius foliage_decorators -> coarsest (2026-12-05)'])
    // Node 0's placements (instances 0, 1) draw its level 2 (the last that draws); node 1's start at the finest.
    const pinned = batch.getGeometryIdAt(0)
    expect(batch.getGeometryIdAt(1)).toBe(pinned)
    expect(pinned).not.toBe(batch.getGeometryIdAt(2))
    // A camera on top of them: node 1 picks its finest, node 0 stays pinned (it is out of the pick).
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 0, 0.5)
    camera.updateMatrixWorld(true)
    batch.onBeforeRender({} as THREE.WebGLRenderer, new THREE.Scene(), camera, batch.geometry, batch.material as THREE.Material, null as unknown as THREE.Group)
    expect(batch.getGeometryIdAt(0)).toBe(pinned)
    expect(batch.getVisibleAt(0)).toBe(true)
    // The same nodes on another map: no mark.
    const other = withLevels(packedFinest, (s) => tri(s))
    other.entries[0].mesh.userData.levelupPlant.foliage = true
    await batchPlants(other.entries, other.parser, false, 'ctf_live_fire')
    expect(plantBatchCounts).toMatchObject({ pinnedNodes: 0, marks: [] })
  })

  it('keeps only the node whose finest cannot join, and batches the rest', async () => {
    const material = new THREE.MeshStandardMaterial()
    const { parser, entries } = withLevels(packedFinest, (s) => tri(s), material)
    entries[1].mesh.geometry.setIndex(null)
    const draws = await batchPlants(entries, parser, false)
    expect((draws.find((d) => d.entry === entries[0])!.draw as unknown as THREE.BatchedMesh).isBatchedMesh).toBe(true)
    expect(draws.find((d) => d.entry === entries[1])!.draw).toBe(entries[1].mesh)
    expect(plantBatchCounts).toMatchObject({ batches: 1, batched: 1, unjoined: 1 })
  })
})
