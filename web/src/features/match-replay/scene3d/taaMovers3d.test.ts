// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { movingMaterial, movingMesh, TaaMovers } from './taaMovers3d'
import { WeaponModelPool } from './weaponModels3d'

/** A renderer that records what it is asked to draw. */
function fakeRenderer(): { renderer: THREE.WebGLRenderer; drawn: THREE.Object3D[] } {
  const drawn: THREE.Object3D[] = []
  const renderer = {
    autoClear: true,
    getClearColor: (c: THREE.Color) => c.set(0x123456),
    getClearAlpha: () => 1,
    setClearColor: vi.fn(),
    setRenderTarget: vi.fn(),
    clear: vi.fn(),
    render: (scene: THREE.Object3D) => { drawn.push(scene) },
  } as unknown as THREE.WebGLRenderer
  return { renderer, drawn }
}

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(70, 1, 0.1, 1000)
  c.updateMatrixWorld()
  return c
}

describe('taaMovers3d — what the object velocity draw redraws', () => {
  it('takes opaque depth-writing materials only (the depth\'s own surface)', () => {
    expect(movingMaterial(new THREE.MeshStandardMaterial())).toBe(true)
    expect(movingMaterial(new THREE.MeshStandardMaterial({ transparent: true }))).toBe(false)
    expect(movingMaterial(new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending }))).toBe(false)
    expect(movingMaterial(new THREE.MeshStandardMaterial({ alphaTest: 0.5 }))).toBe(false)
    expect(movingMaterial(new THREE.MeshStandardMaterial({ depthWrite: false }))).toBe(false)
  })

  it('takes plain and skinned meshes, not instances or morph targets', () => {
    const g = new THREE.BoxGeometry()
    expect(movingMesh(new THREE.Mesh(g))).toBe(true)
    expect(movingMesh(new THREE.InstancedMesh(g, undefined, 2))).toBe(false)
    const morph = new THREE.BoxGeometry()
    morph.morphAttributes.position = [morph.getAttribute('position').clone()]
    expect(movingMesh(new THREE.Mesh(morph))).toBe(false)
    // A skinned mesh without its skin attributes draws nothing skinned.
    const s = new THREE.SkinnedMesh(g)
    s.bind(new THREE.Skeleton([new THREE.Bone()]), new THREE.Matrix4())
    expect(movingMesh(s)).toBe(false)
  })
})

describe('taaMovers3d — the draw', () => {
  it('draws the four programs once at the warm-up, then the movers, into the target with its colour cleared', () => {
    const movers = new TaaMovers()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    mesh.updateMatrixWorld()
    movers.roots = (out) => out.push(mesh)
    const { renderer, drawn } = fakeRenderer()
    const target = new THREE.WebGLRenderTarget(4, 4)
    const vp = new THREE.Matrix4()
    movers.draw(renderer, camera(), target, vp, null, 4, 4)
    expect(drawn).toHaveLength(2)
    expect((drawn[0] as THREE.Scene).children).toHaveLength(4)
    expect(movers.drawn).toBe(1)
    expect(renderer.clear).toHaveBeenCalledWith(true, false, false)
    movers.draw(renderer, camera(), target, vp, vp, 4, 4)
    expect(drawn).toHaveLength(3)
    // Nothing to draw: the colour is still cleared, no scene drawn.
    movers.roots = () => {}
    movers.draw(renderer, camera(), target, vp, vp, 4, 4)
    expect(drawn).toHaveLength(3)
    expect(movers.drawn).toBe(0)
    expect((drawn[1] as THREE.Scene).children).toHaveLength(0)
  })

  it('reads the previous draw\'s world matrix, and none after a frame it did not draw', () => {
    const movers = new TaaMovers()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    movers.roots = (out) => out.push(mesh)
    const { renderer, drawn } = fakeRenderer()
    const target = new THREE.WebGLRenderTarget(4, 4)
    const vp = new THREE.Matrix4()
    const prevModel = () => {
      const proxy = (drawn[drawn.length - 1] as THREE.Scene).children[0] as THREE.Mesh
      return ((proxy.material as THREE.ShaderMaterial).uniforms.uPrevModel.value as THREE.Matrix4).elements[12]
    }
    mesh.position.x = 1
    mesh.updateMatrixWorld()
    movers.draw(renderer, camera(), target, vp, null, 4, 4)
    expect(prevModel()).toBe(1)
    mesh.position.x = 2
    mesh.updateMatrixWorld()
    movers.draw(renderer, camera(), target, vp, vp, 4, 4)
    expect(prevModel()).toBe(1)
    // No previous frame (the TAA did not draw one): the object reads as still.
    mesh.position.x = 3
    mesh.updateMatrixWorld()
    movers.draw(renderer, camera(), target, vp, null, 4, 4)
    expect(prevModel()).toBe(3)
  })

  it('starts over when a pool copy draws another film object', () => {
    const movers = new TaaMovers()
    const copy = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    copy.add(mesh)
    movers.roots = (out) => out.push(copy)
    const { renderer, drawn } = fakeRenderer()
    const target = new THREE.WebGLRenderTarget(4, 4)
    const vp = new THREE.Matrix4()
    const prevX = () => (((drawn[drawn.length - 1] as THREE.Scene).children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uPrevModel.value.elements[12] as number
    const a = {}
    copy.userData.moverKey = a
    copy.position.x = 1
    copy.updateMatrixWorld()
    movers.draw(renderer, camera(), target, vp, null, 4, 4)
    copy.userData.moverKey = {}
    copy.position.x = 5
    copy.updateMatrixWorld()
    movers.draw(renderer, camera(), target, vp, vp, 4, 4)
    expect(prevX()).toBe(5)
  })

  it('leaves out hidden subtrees and transparent pieces', () => {
    const movers = new TaaMovers()
    const root = new THREE.Group()
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    hidden.visible = false
    const shell = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }))
    const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    root.add(hidden, shell, body)
    root.updateMatrixWorld()
    movers.roots = (out) => out.push(root)
    const { renderer } = fakeRenderer()
    movers.draw(renderer, camera(), new THREE.WebGLRenderTarget(4, 4), new THREE.Matrix4(), null, 4, 4)
    expect(movers.drawn).toBe(1)
  })
})

describe('WeaponModelPool — a film object keeps its copy (the object velocity\'s previous transform)', () => {
  it('gives each key the copy that drew it last frame, whatever the order', () => {
    const pool = new WeaponModelPool(new THREE.Group())
    const model = new THREE.Group()
    const a = {}
    const b = {}
    const at = new THREE.Vector3()
    const q = new THREE.Quaternion()
    pool.begin()
    const ca = pool.add(model, at, q, 1, a)
    const cb = pool.add(model, at, q, 1, b)
    expect(ca.userData.moverKey).toBe(a)
    expect(pool.placed()).toEqual([ca, cb])
    pool.begin()
    expect(pool.add(model, at, q, 1, b)).toBe(cb)
    expect(pool.add(model, at, q, 1, a)).toBe(ca)
  })
})
