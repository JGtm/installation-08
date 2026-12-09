// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { BODY_REACH, bodyCount, bodyFitCount, cullBody, fitBodySpheres, installBodyCull, releaseBody } from './bodyCull3d'
import { withMatricesOnce } from './matrixWalk3d'

/** A body: a root with a pelvis bone and one skinned mesh bound to it, its rest pose at the origin. */
function body(): { root: THREE.Group; pelvis: THREE.Bone; mesh: THREE.SkinnedMesh } {
  const root = new THREE.Group()
  const pelvis = new THREE.Bone()
  pelvis.name = 'b_pelvis'
  root.add(pelvis)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0], 3))
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4))
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4))
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial())
  root.add(mesh)
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton([pelvis]))
  return { root, pelvis, mesh }
}

function frustumOf(camera: THREE.PerspectiveCamera): THREE.Frustum {
  camera.updateMatrixWorld()
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
}

describe('bodyCull3d', () => {
  it('culls the body\'s meshes again, by a sphere around the pelvis as posed', () => {
    const scene = new THREE.Scene()
    const { root, pelvis, mesh } = body()
    scene.add(root)
    cullBody(root)
    expect(mesh.frustumCulled).toBe(true)
    // The body fell 5 u from where its mesh rests: the rest sphere would miss it, the fitted one follows.
    pelvis.position.set(5, 0, 0)
    root.position.set(0, 0, -10)
    scene.updateMatrixWorld(true)
    fitBodySpheres()
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
    camera.position.set(5, 0, 0)
    camera.lookAt(5, 0, -10)
    expect(frustumOf(camera).intersectsObject(mesh)).toBe(true)
    expect(mesh.boundingSphere?.radius).toBeCloseTo(BODY_REACH)
    // Behind the camera: culled.
    camera.lookAt(5, 0, 10)
    expect(frustumOf(camera).intersectsObject(mesh)).toBe(false)
    releaseBody(root)
  })

  it('fits before every render of the scene, keeping the scene\'s own hook; a released body is forgotten', () => {
    const scene = new THREE.Scene()
    let own = 0
    scene.onBeforeRender = () => { own++ }
    installBodyCull(scene)
    const { root, pelvis, mesh } = body()
    scene.add(root)
    cullBody(root)
    const before = bodyCount()
    pelvis.position.set(0, 3, 0)
    scene.updateMatrixWorld(true)
    scene.onBeforeRender(null as never, scene, new THREE.PerspectiveCamera(), null as never, null as never, null as never)
    expect(own).toBe(1)
    expect(mesh.boundingSphere?.center.y).toBeCloseTo(3)
    releaseBody(root)
    expect(bodyCount()).toBe(before - 1)
  })

  it('fits once per drawn frame, at its first render; outside one, at every render', () => {
    const scene = new THREE.Scene()
    installBodyCull(scene)
    const { root, pelvis, mesh } = body()
    scene.add(root)
    cullBody(root)
    const render = () => scene.onBeforeRender(null as never, scene, new THREE.PerspectiveCamera(), null as never, null as never, null as never)
    const at = (y: number) => {
      pelvis.position.set(0, y, 0)
      scene.updateMatrixWorld(true)
    }
    at(1)
    const outside = bodyFitCount()
    render()
    render()
    expect(bodyFitCount() - outside).toBe(2)
    at(2)
    withMatricesOnce(scene, () => {
      const first = bodyFitCount()
      render()
      expect(mesh.boundingSphere?.center.y).toBeCloseTo(2)
      render()
      render()
      expect(bodyFitCount() - first).toBe(1)
    }, false)
    // The next drawn frame fits again, at its own pose.
    pelvis.position.set(0, 4, 0)
    withMatricesOnce(scene, render, false)
    expect(mesh.boundingSphere?.center.y).toBeCloseTo(4)
    releaseBody(root)
  })
})
