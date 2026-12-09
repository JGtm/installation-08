// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { AFTER_AO_LAYER, moveAfterAoObjects } from './afterAoLayer3d'
import { buildBodyShadow, maskMergeOf } from './bodyShadow3d'
import { MERGED_PIECE_LAYER, OCCLUDED_AFTER_AO_LAYER, OCCLUDED_LAYER, occludedMask, PlayerHide, seeOccluded } from './playerHide3d'
import { SHADOW_PROXY_LAYER } from './shadowProxy3d'

/** A skinned box on bone 0 of `skeleton`, casting a shadow (merged unless its material is a cutout). */
function skinnedBox(skeleton: THREE.Skeleton, material: THREE.Material): THREE.SkinnedMesh {
  const geometry = new THREE.BoxGeometry(0.2, 0.4, 0.2)
  const n = geometry.getAttribute('position').count
  const weight = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) weight[i * 4] = 1
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4))
  const mesh = new THREE.SkinnedMesh(geometry, material)
  mesh.castShadow = true
  mesh.bind(skeleton, new THREE.Matrix4())
  return mesh
}

/**
 * A player as the scene holds one: a Spartan copy with two merged pieces and a cutout casting on
 * its own, a held weapon, a see-through piece the after-occlusion walk moved, and what must never
 * move (a light, a particle cloud, an instanced effect pool), plus a hidden child.
 */
function player() {
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  scene.add(root)
  const copy = new THREE.Group()
  root.add(copy)
  const bone = new THREE.Bone()
  copy.add(bone)
  root.updateMatrixWorld(true)
  const skeleton = new THREE.Skeleton([bone])
  const pieces = [skinnedBox(skeleton, new THREE.MeshStandardMaterial()), skinnedBox(skeleton, new THREE.MeshStandardMaterial())]
  const cutout = skinnedBox(skeleton, new THREE.MeshStandardMaterial({ alphaTest: 0.5, map: new THREE.Texture() }))
  copy.add(pieces[0], cutout, pieces[1])
  const weapon = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.1), new THREE.MeshStandardMaterial())
  weapon.castShadow = true
  // Under the player, outside the Spartan copy: it casts on its own (a held model has its own merge).
  root.add(weapon)
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }))
  copy.add(glass)
  const light = new THREE.PointLight()
  light.layers.enable(AFTER_AO_LAYER)
  const sparks = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ transparent: true, depthWrite: false }))
  const pool = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4)
  const off = new THREE.Group()
  off.visible = false
  const offMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  off.add(offMesh)
  root.add(light, sparks, pool, off)
  const shadow = buildBodyShadow(copy)
  const proxy = shadow.meshes[0]
  moveAfterAoObjects(scene)
  root.updateMatrixWorld(true)
  return { scene, root, copy, pieces, cutout, weapon, glass, light, sparks, pool, offMesh, shadow, proxy }
}

type Player = ReturnType<typeof player>

/** Every mesh of the player whose own draw a hide must remove from the main view. */
function bodyMeshes(p: Player): THREE.Mesh[] {
  return [...p.pieces, p.cutout, p.weapon, p.glass]
}

/** The objects whose layers the test watches, and their masks. */
function masksOf(p: Player): number[] {
  return [...p.pieces, p.cutout, p.weapon, p.glass, p.light, p.sparks, p.pool, p.offMesh, p.proxy].map((o) => o.layers.mask)
}

/** three's own rule for a render with `camera`: the object's own draw happens when it is visible up to the root and on the camera's layers. */
function drawn(o: THREE.Object3D, camera: THREE.Camera): boolean {
  for (let x: THREE.Object3D | null = o; x; x = x.parent) if (!x.visible) return false
  return o.layers.test(camera.layers)
}

function camera(...layers: number[]): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera()
  c.layers.disableAll()
  for (const l of layers) c.layers.enable(l)
  return c
}

/** The view camera as the shadow pass holds it (`shadowSplit3d`: the proxy layer, the occluded layers). */
function shadowCamera(...layers: number[]): THREE.PerspectiveCamera {
  const c = camera(...layers)
  c.layers.enable(SHADOW_PROXY_LAYER)
  seeOccluded(c.layers)
  return c
}

/** The draw range the merged mesh's shadow draw sets, as three calls its hook. */
function shadowRange(proxy: THREE.Mesh, cam: THREE.Camera): number {
  ;(proxy.onBeforeShadow as (...args: unknown[]) => void)(null, proxy, cam, cam, proxy.geometry, null, null)
  return proxy.geometry.drawRange.count
}

describe('occludedMask and seeOccluded', () => {
  it('layer 0 goes to the occluded layer, the after-occlusion layer to its own, other layers kept', () => {
    expect(occludedMask(1)).toBe(1 << OCCLUDED_LAYER)
    expect(occludedMask(1 << AFTER_AO_LAYER)).toBe(1 << OCCLUDED_AFTER_AO_LAYER)
    expect(occludedMask(1 | (1 << SHADOW_PROXY_LAYER))).toBe((1 << OCCLUDED_LAYER) | (1 << SHADOW_PROXY_LAYER))
    expect(occludedMask(1 << SHADOW_PROXY_LAYER)).toBe(1 << SHADOW_PROXY_LAYER)
  })

  it('a camera sees the occluded layers of the layers it sees, no more', () => {
    const main = camera(0)
    seeOccluded(main.layers)
    expect(main.layers.mask).toBe(1 | (1 << OCCLUDED_LAYER) | (1 << MERGED_PIECE_LAYER))
    const both = camera(0, AFTER_AO_LAYER)
    seeOccluded(both.layers)
    expect(both.layers.mask).toBe(1 | (1 << AFTER_AO_LAYER) | (1 << OCCLUDED_LAYER) | (1 << OCCLUDED_AFTER_AO_LAYER) | (1 << MERGED_PIECE_LAYER))
    const proxy = camera(SHADOW_PROXY_LAYER)
    seeOccluded(proxy.layers)
    expect(proxy.layers.mask).toBe(1 << SHADOW_PROXY_LAYER)
    const late = camera(AFTER_AO_LAYER)
    seeOccluded(late.layers)
    expect(late.layers.mask).toBe((1 << AFTER_AO_LAYER) | (1 << OCCLUDED_AFTER_AO_LAYER))
  })

  it('a hide leaves a piece drawn by a merged mesh where it is (only on the merged-piece layer)', () => {
    const root = new THREE.Group()
    const piece = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    piece.layers.set(MERGED_PIECE_LAYER)
    const merged = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    root.add(piece, merged)
    const hide = new PlayerHide()
    hide.hide([root])
    expect(piece.layers.mask).toBe(1 << MERGED_PIECE_LAYER)
    expect(merged.layers.mask).toBe(1 << OCCLUDED_LAYER)
    expect(hide.hidden).toBe(1)
    hide.restore()
    expect(merged.layers.mask).toBe(1)
  })
})

describe('PlayerHide', () => {
  it('the fixture: the see-through piece is on the after-occlusion layer, the rest drawn by the main camera', () => {
    const p = player()
    expect(p.shadow.merged).toBe(2)
    expect(p.glass.layers.mask).toBe(1 << AFTER_AO_LAYER)
    for (const m of [...p.pieces, p.cutout, p.weapon]) expect(drawn(m, camera(0))).toBe(true)
  })

  it('a hidden player draws none of its meshes for a camera on layer 0, or on 0 and the after-occlusion layer', () => {
    const p = player()
    const hide = new PlayerHide()
    hide.hide([p.root])
    expect(hide.hidden).toBe(5)
    for (const cam of [camera(0), camera(0, AFTER_AO_LAYER), camera(AFTER_AO_LAYER)]) {
      for (const m of bodyMeshes(p)) expect(drawn(m, cam)).toBe(false)
    }
    // Never moved: the light, the particles, the effect pool, the merged shadow mesh, a hidden subtree.
    expect(p.light.layers.mask).toBe(1 | (1 << AFTER_AO_LAYER))
    expect(p.sparks.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(p.pool.layers.mask).toBe(1)
    expect(p.offMesh.layers.mask).toBe(1)
    expect(p.proxy.layers.mask).toBe(1 << SHADOW_PROXY_LAYER)
    hide.restore()
  })

  it("the shadow's tests still accept a hidden player's pieces: the merged mesh casts them all, the cutout casts on its own", () => {
    const p = player()
    const shadowCam = shadowCamera(0)
    const before = shadowRange(p.proxy, shadowCam)
    expect(before).toBe(Infinity)
    const hide = new PlayerHide()
    hide.hide([p.root])
    expect(shadowRange(p.proxy, shadowCam)).toBe(before)
    expect(drawn(p.proxy, shadowCam)).toBe(true)
    expect(drawn(p.cutout, shadowCam)).toBe(true)
    expect(drawn(p.weapon, shadowCam)).toBe(true)
    // Without the occluded layer the shadow would lose them: the test is not vacuous.
    const bare = camera(0, SHADOW_PROXY_LAYER)
    expect(shadowRange(p.proxy, bare)).toBe(0)
    expect(drawn(p.cutout, bare)).toBe(false)
    hide.restore()
  })

  it("the outline mask's tests still accept a hidden player's pieces (mask camera on 0 and 2)", () => {
    const p = player()
    const maskCam = camera(0, AFTER_AO_LAYER)
    seeOccluded(maskCam.layers)
    const hide = new PlayerHide()
    hide.hide([p.root])
    const merge = maskMergeOf(p.proxy)
    expect(merge).not.toBeNull()
    expect(merge?.beginMask(new THREE.MeshBasicMaterial(), maskCam)).toBe(true)
    expect(merge?.maskPieces).toBe(2)
    merge?.endMask()
    for (const m of [p.cutout, p.weapon, p.glass]) expect(drawn(m, maskCam)).toBe(true)
    hide.restore()
    expect(p.proxy.layers.mask).toBe(1 << SHADOW_PROXY_LAYER)
  })

  it('restore gives every layer back exactly, the after-occlusion piece on its layer', () => {
    const p = player()
    const masks = masksOf(p)
    const hide = new PlayerHide()
    hide.hide([p.root])
    hide.restore()
    expect(masksOf(p)).toEqual(masks)
    expect(p.glass.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(hide.hidden).toBe(0)
  })

  it('restores when the render in between throws', () => {
    const p = player()
    const masks = masksOf(p)
    const hide = new PlayerHide()
    expect(() => hide.draw([p.root], () => {
      expect(drawn(p.pieces[0], camera(0))).toBe(false)
      throw new Error('render')
    })).toThrow('render')
    expect(masksOf(p)).toEqual(masks)
  })

  it('an object added between hide and restore is left alone; one removed is restored all the same', () => {
    const p = player()
    const hide = new PlayerHide()
    hide.hide([p.root])
    const added = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    p.copy.add(added)
    p.weapon.removeFromParent()
    hide.restore()
    expect(added.layers.mask).toBe(1)
    expect(p.weapon.layers.mask).toBe(1)
    expect(p.cutout.layers.mask).toBe(1)
  })

  it("a layer written by someone else in between stands (the after-occlusion walk's own)", () => {
    const p = player()
    const hide = new PlayerHide()
    hide.hide([p.root])
    p.cutout.layers.set(3)
    hide.restore()
    expect(p.cutout.layers.mask).toBe(1 << 3)
    expect(p.weapon.layers.mask).toBe(1)
  })

  it('settles a piece on the after-occlusion walk first: the walk inside the render finds nothing to do', () => {
    const p = player()
    // Turned see-through since the last walk (camo), and the glass turned opaque.
    const fade = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false })
    const armor = p.weapon.material
    p.weapon.material = fade
    ;(p.glass.material as THREE.Material).transparent = false
    const hide = new PlayerHide()
    hide.hide([p.root])
    expect(p.weapon.layers.mask).toBe(1 << OCCLUDED_AFTER_AO_LAYER)
    expect(p.glass.layers.mask).toBe(1 << OCCLUDED_LAYER)
    moveAfterAoObjects(p.scene)
    expect(p.weapon.layers.mask).toBe(1 << OCCLUDED_AFTER_AO_LAYER)
    expect(p.glass.layers.mask).toBe(1 << OCCLUDED_LAYER)
    hide.restore()
    // Where the walk alone would have put them this frame.
    expect(p.weapon.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(p.glass.layers.mask).toBe(1)
    moveAfterAoObjects(p.scene)
    expect(p.weapon.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(p.glass.layers.mask).toBe(1)
    p.weapon.material = armor
  })

  it('hiding twice or restoring twice is harmless; a new hide replaces the one in place', () => {
    const p = player()
    const q = player()
    const masks = masksOf(p)
    const hide = new PlayerHide()
    hide.hide([p.root])
    const hiddenMasks = masksOf(p)
    hide.hide([p.root])
    expect(masksOf(p)).toEqual(hiddenMasks)
    expect(hide.hidden).toBe(5)
    hide.restore()
    hide.restore()
    expect(masksOf(p)).toEqual(masks)
    hide.hide([p.root])
    hide.hide([q.root])
    expect(masksOf(p)).toEqual(masks)
    expect(drawn(q.pieces[0], camera(0))).toBe(false)
    hide.hide([])
    expect(drawn(q.pieces[0], camera(0))).toBe(true)
  })

  it('a hidden root, or an empty list, moves nothing', () => {
    const p = player()
    const masks = masksOf(p)
    const hide = new PlayerHide()
    p.root.visible = false
    hide.hide([p.root])
    expect(hide.hidden).toBe(0)
    p.root.visible = true
    hide.hide([])
    expect(masksOf(p)).toEqual(masks)
  })
})
