// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { BACK_FACE_NAME } from './backFaces3d'
import { batchCulling, batchLayer, compactGeometry, fogCullDistance, kindOf, LAYER_BATCH_NAME } from './layerBatch3d'
import { drawnBy } from './surfaceProbe3d'

/** A geometry reading `count` triangles out of a shared vertex buffer of 100 vertices, from `first`. */
function sharedGeometry(position: THREE.BufferAttribute, uv: THREE.BufferAttribute, first: number, count: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', position)
  g.setAttribute('uv', uv)
  g.setIndex(Array.from({ length: count * 3 }, (_, i) => first + i))
  return g
}

function buffers() {
  const position = new THREE.BufferAttribute(new Float32Array(Array.from({ length: 300 }, (_, i) => i)), 3)
  const uv = new THREE.BufferAttribute(new Float32Array(Array.from({ length: 200 }, (_, i) => i / 200)), 2)
  return { position, uv }
}

function place(root: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, name = 'structure'): THREE.Mesh {
  const node = new THREE.Group()
  node.name = name
  node.position.set(x, 0, 0)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.castShadow = true
  node.add(mesh)
  root.add(node)
  return mesh
}

describe('layerBatch3d', () => {
  it('compacts a surface to the vertices its index reads', () => {
    const { position, uv } = buffers()
    const g = sharedGeometry(position, uv, 30, 2) // vertices 30..35 of 100
    const c = compactGeometry(g, ['position', 'uv'])
    expect(c.getAttribute('position').count).toBe(6)
    expect(Array.from(c.index!.array)).toEqual([0, 1, 2, 3, 4, 5])
    expect(c.getAttribute('position').getX(0)).toBe(90)
    expect(c.getAttribute('uv').getX(5)).toBeCloseTo(70 / 200)
    expect(c.getAttribute('normal')).toBeUndefined()
  })

  it('tells batches from instanced meshes by the material', () => {
    expect(kindOf(new THREE.MeshStandardMaterial(), false)).toBe('batch')
    const classic = new THREE.MeshStandardMaterial()
    classic.userData.textures = [new THREE.Texture()]
    expect(kindOf(classic, false)).toBe('instance')
    expect(kindOf(classic, true)).toBe('batch')
  })

  it('draws placements of one material in one batch, hides them and keeps their rays', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const root = new THREE.Group()
      const { position, uv } = buffers()
      const a = sharedGeometry(position, uv, 0, 4)
      const b = sharedGeometry(position, uv, 12, 2)
      const plain = new THREE.MeshStandardMaterial()
      const classic = new THREE.MeshStandardMaterial()
      classic.userData.textures = [new THREE.Texture()]
      const glass = new THREE.MeshStandardMaterial({ transparent: true })
      const placed = [place(root, a, plain, 0), place(root, a, plain, 10), place(root, b, plain, 20)]
      const leaves = [place(root, a, classic, 30), place(root, a, classic, 40)]
      const back = place(root, b, new THREE.MeshBasicMaterial({ side: THREE.BackSide }), 50)
      back.name = BACK_FACE_NAME
      const kept = place(root, a, glass, 60)
      const shadow = place(root, a, plain, 70, 'ombre')
      shadow.parent!.visible = false

      const result = batchLayer(root)
      expect(result.batched).toBe(6)
      const batches = result.meshes.filter((m) => (m as THREE.BatchedMesh).isBatchedMesh) as THREE.BatchedMesh[]
      const instanced = result.meshes.filter((m) => (m as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[]
      expect(batches).toHaveLength(2) // the plain material, the back faces
      expect(instanced).toHaveLength(1)
      expect(instanced[0].count).toBe(2)
      expect(batches.map((m) => m.name).sort()).toEqual([BACK_FACE_NAME, LAYER_BATCH_NAME].sort())
      for (const m of [...placed, ...leaves, back]) {
        expect(m.visible).toBe(false)
        expect(drawnBy(m)).not.toBeNull()
      }
      expect(kept.visible).toBe(true)
      expect(drawnBy(kept)).toBeNull()
      expect(drawnBy(shadow)).toBeNull()
      // The batch places each surface where it was.
      const plainBatch = batches.find((m) => m.name === LAYER_BATCH_NAME)!
      const at = new THREE.Matrix4()
      plainBatch.getMatrixAt(2, at)
      expect(new THREE.Vector3().setFromMatrixPosition(at).x).toBe(20)
      expect(plainBatch.castShadow).toBe(true)
      instanced[0].getMatrixAt(1, at)
      expect(new THREE.Vector3().setFromMatrixPosition(at).x).toBe(40)
      // Rays still find the hidden surfaces, never the batches.
      root.updateMatrixWorld(true)
      const ray = new THREE.Raycaster(new THREE.Vector3(5, 5, -100), new THREE.Vector3(0, 0, 1))
      const hits = ray.intersectObjects(root.children, true).map((h) => h.object)
      expect(hits.every((o) => !result.meshes.includes(o as THREE.Mesh))).toBe(true)

      result.dispose()
      expect(result.meshes.every((m) => m.parent === null)).toBe(true)
      // dispose must undo what batchLayer did to the ORIGINAL surfaces, not just free the batches:
      // a session-cached layer root a later match reattaches is batched again from scratch
      // (`candidate` skips an already-hidden mesh), so a surface left hidden here is lost forever.
      for (const m of [...placed, ...leaves, back]) {
        expect(m.visible).toBe(true)
        expect(drawnBy(m)).toBeNull()
      }
    } finally {
      info.mockRestore()
    }
  })

  it('a reused root batches again exactly as a cold one, after dispose', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const root = new THREE.Group()
      const { position, uv } = buffers()
      const a = sharedGeometry(position, uv, 0, 4)
      const b = sharedGeometry(position, uv, 12, 2)
      const plain = new THREE.MeshStandardMaterial()
      const classic = new THREE.MeshStandardMaterial()
      classic.userData.textures = [new THREE.Texture()]
      place(root, a, plain, 0)
      place(root, a, plain, 10)
      place(root, b, plain, 20)
      place(root, a, classic, 30)
      place(root, a, classic, 40)

      const first = batchLayer(root)
      const firstBatched = first.batched
      const firstMeshCount = first.meshes.length
      first.dispose()

      // The bug this reproduces: without the dispose fix, every surface batchLayer hid on the
      // first pass stays `visible: false` forever, so this second pass (standing in for the next
      // match that reattaches the same session-cached layer) would batch 0 surfaces instead of
      // finding the same candidates again.
      const second = batchLayer(root)
      expect(second.batched).toBe(firstBatched)
      expect(second.meshes.length).toBe(firstMeshCount)
      second.dispose()
    } finally {
      info.mockRestore()
    }
  })

  it('gives a batch the bounds three would measure, without three reading a vertex at the first draw', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      // Scattered coordinates, so that the boxes and spheres are not round numbers.
      const xyz = new Float32Array(300)
      let s = 11
      for (let i = 0; i < xyz.length; i++) {
        s = (s * 1103515245 + 12345) % 2147483648
        xyz[i] = (s / 2147483648) * 80 - 40
      }
      const position = new THREE.BufferAttribute(xyz, 3)
      const uv = buffers().uv
      const a = sharedGeometry(position, uv, 3, 5)
      const b = sharedGeometry(position, uv, 40, 7)
      const plain = new THREE.MeshStandardMaterial()
      const root = new THREE.Group()
      place(root, a, plain, 0)
      place(root, b, plain, 10)
      place(root, a, plain, 20)
      const batch = batchLayer(root).meshes[0] as THREE.BatchedMesh

      // The reference: three's own lazy measure, on a batch of the same compacted surfaces.
      const names = Object.keys(batch.geometry.attributes)
      const compact = [a, b].map((g) => compactGeometry(g, names))
      const sum = (f: (g: THREE.BufferGeometry) => number) => compact.reduce((n, g) => n + f(g), 0)
      const reference = new THREE.BatchedMesh(3, sum((g) => g.getAttribute('position').count), sum((g) => g.index!.count), plain)
      for (const g of compact) reference.addGeometry(g)

      const getX = vi.spyOn(THREE.BufferAttribute.prototype, 'getX')
      const boxes = [0, 1].map((id) => batch.getBoundingBoxAt(id, new THREE.Box3())!)
      const spheres = [0, 1].map((id) => batch.getBoundingSphereAt(id, new THREE.Sphere())!)
      expect(getX).not.toHaveBeenCalled()
      getX.mockRestore()
      ;[0, 1].forEach((id) => {
        const box = reference.getBoundingBoxAt(id, new THREE.Box3())!
        const sphere = reference.getBoundingSphereAt(id, new THREE.Sphere())!
        expect([boxes[id].min.toArray(), boxes[id].max.toArray()]).toEqual([box.min.toArray(), box.max.toArray()])
        expect([spheres[id].center.toArray(), spheres[id].radius]).toEqual([sphere.center.toArray(), sphere.radius])
      })
    } finally {
      info.mockRestore()
    }
  })

  it('puts the fog cull where the haze leaves under half a color level, and nowhere without fog', () => {
    const d = fogCullDistance(new THREE.FogExp2(0x000000, 0.02))!
    expect(1 - Math.exp(-((0.02 * d) ** 2))).toBeGreaterThan(1 - 1 / 512)
    expect(d).toBeGreaterThan(120)
    expect(d).toBeLessThan(140)
    expect(fogCullDistance(new THREE.Fog(0x000000, 60, 220))).toBe(220)
    expect(fogCullDistance(null)).toBeNull()
    expect(fogCullDistance(new THREE.FogExp2(0x000000, 0))).toBeNull()
  })

  it('culls a batch against the fog only when asked, and never in the shadow pass', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const seen: number[] = []
    // The batch's wrapper binds the prototype's method when it is built: spy first.
    const spy = vi.spyOn(THREE.BatchedMesh.prototype, 'onBeforeRender').mockImplementation((_r, _s, camera) => {
      seen.push((camera as THREE.PerspectiveCamera).far)
    })
    try {
      const { position, uv } = buffers()
      const root = new THREE.Group()
      place(root, sharedGeometry(position, uv, 0, 2), new THREE.MeshStandardMaterial(), 0)
      const b = batchLayer(root).meshes[0] as THREE.BatchedMesh
      const scene = new THREE.Scene()
      scene.fog = new THREE.FogExp2(0x000000, 0.02)
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 700)
      const draw = (s: THREE.Scene | null) => b.onBeforeRender({} as THREE.WebGLRenderer, s as THREE.Scene, camera, b.geometry, b.material as THREE.Material, null as unknown as THREE.Group)
      draw(scene)
      batchCulling.fog = true
      draw(scene)
      draw(null) // the shadow pass
      expect(seen[0]).toBe(700)
      expect(seen[1]).toBeCloseTo(fogCullDistance(scene.fog)!)
      expect(seen[2]).toBe(700)
    } finally {
      batchCulling.fog = false
      spy.mockRestore()
      info.mockRestore()
    }
  })
})