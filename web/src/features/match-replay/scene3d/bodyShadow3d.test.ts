// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'

import { spartanSkeleton } from '../test/spartanSkeleton'
import { BODY_SHADOW_NAME, WEAPON_SHADOW_NAME, buildBodyShadow, buildRigidShadow, maskMergeOf, mergedShadowEntries, releaseMergedShadow } from './bodyShadow3d'
import { SHADOW_PROXY_LAYER } from './shadowProxy3d'
import { copySpartan, releaseSpartan } from './spartan3d'

const PLAIN = new THREE.MeshStandardMaterial()

function bonesOf(root: THREE.Object3D): THREE.Bone[] {
  const out: THREE.Bone[] = []
  root.traverse((o) => {
    if (o instanceof THREE.Bone) out.push(o)
  })
  return out
}

/** A box skinned to bones `a` and `b` (half each on its top vertices), on `skeleton` with bind matrix `bind`. */
function piece(skeleton: THREE.Skeleton, a: number, b: number, bind: THREE.Matrix4, material: THREE.Material = PLAIN): THREE.SkinnedMesh {
  const geometry = new THREE.BoxGeometry(0.1, 0.2, 0.1)
  const n = geometry.getAttribute('position').count
  const index = new Uint16Array(n * 4)
  const weight = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const top = geometry.getAttribute('position').getY(i) > 0
    index[i * 4] = a
    index[i * 4 + 1] = b
    weight[i * 4] = top ? 0.5 : 1
    weight[i * 4 + 1] = top ? 0.5 : 0
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4))
  const mesh = new THREE.SkinnedMesh(geometry, material)
  mesh.castShadow = true
  mesh.bind(skeleton, bind)
  return mesh
}

/** A Spartan-like copy: three skinned pieces (two bind matrices) and an accessory under the head. */
function body() {
  const root = spartanSkeleton()
  const bones = bonesOf(root)
  const skeleton = new THREE.Skeleton(bones)
  const head = bones.findIndex((b) => b.name === 'b_head')
  const thigh = bones.findIndex((b) => b.name === 'b_r_thigh')
  const calf = bones.findIndex((b) => b.name === 'b_r_calf')
  const chest = piece(skeleton, 7, 9, new THREE.Matrix4())
  const leg = piece(skeleton, thigh, calf, new THREE.Matrix4().makeTranslation(0.05, -0.1, 0.02))
  const helmet = piece(skeleton, head, head, new THREE.Matrix4().makeRotationY(0.3))
  root.add(chest, leg, helmet)
  // The accessory: a rigid mesh at an offset under its bone, through a holder group.
  const anchor = new THREE.Group()
  anchor.position.set(0.02, 0.03, 0)
  anchor.quaternion.setFromEuler(new THREE.Euler(0.1, 0.2, 0.3))
  bones[head].add(anchor)
  const antenna = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.1, 0.01), PLAIN)
  antenna.position.set(0, 0.05, 0)
  antenna.castShadow = true
  anchor.add(antenna)
  root.updateMatrixWorld(true)
  return { root, skeleton, bones, chest, leg, helmet, antenna }
}

/** A shadow draw's hook on `mesh`, as three calls it, seen by a view camera on layer 0 plus the proxy layer (`shadowSplit3d`). */
function shadowDraw(mesh: THREE.Mesh, camera = viewCamera()): void {
  ;(mesh.onBeforeShadow as (...args: unknown[]) => void)(null, mesh, camera, camera, mesh.geometry, PLAIN, null)
}

function viewCamera(): THREE.Camera {
  const camera = new THREE.PerspectiveCamera()
  camera.layers.enable(SHADOW_PROXY_LAYER)
  return camera
}

/** World position of vertex `i` of a skinned or plain mesh, as three draws it. */
function worldVertex(mesh: THREE.Mesh, i: number): THREE.Vector3 {
  const v = new THREE.Vector3()
  mesh.getVertexPosition(i, v)
  return v.applyMatrix4(mesh.matrixWorld)
}

function indexOf(mesh: THREE.Mesh): number[] {
  return Array.from(mesh.geometry.index?.array ?? [])
}

describe('buildBodyShadow', () => {
  it('draws the pieces sharing a skeleton in one skinned mesh on the shadow layer, the pieces no longer casting', () => {
    const { root, skeleton, chest, leg, helmet, antenna } = body()
    const shadow = buildBodyShadow(root)
    expect(shadow.meshes).toHaveLength(1)
    expect(shadow.merged).toBe(4)
    const proxy = shadow.meshes[0] as THREE.SkinnedMesh
    expect(proxy).toBeInstanceOf(THREE.SkinnedMesh)
    expect(proxy.name).toBe(BODY_SHADOW_NAME)
    expect(proxy.parent).toBe(root)
    expect(proxy.skeleton).toBe(skeleton)
    expect(proxy.castShadow).toBe(true)
    expect(proxy.userData.noOutline).toBe(true)
    // The shadow pass alone sees it: a view camera's default layers do not.
    expect(proxy.layers.test(new THREE.Camera().layers)).toBe(false)
    expect(proxy.layers.isEnabled(SHADOW_PROXY_LAYER)).toBe(true)
    for (const m of [chest, leg, helmet, antenna]) expect(m.castShadow).toBe(false)
    const hits: THREE.Intersection[] = []
    proxy.raycast(new THREE.Raycaster(new THREE.Vector3(0, 0.5, 1), new THREE.Vector3(0, 0, -1)), hits)
    expect(hits).toHaveLength(0)
    shadow.dispose()
  })

  it('skins every merged vertex where three draws its piece, posed, rigid accessory included', () => {
    const { root, bones, chest, leg, helmet, antenna } = body()
    const proxy = buildBodyShadow(root).meshes[0] as THREE.SkinnedMesh
    // A pose: the root moves, the leg and the head turn.
    root.position.set(3, 1, -2)
    root.rotation.y = 0.7
    bones.find((b) => b.name === 'b_r_thigh')!.rotation.x += 0.8
    bones.find((b) => b.name === 'b_head')!.rotation.z += 0.5
    root.updateMatrixWorld(true)
    let at = 0
    for (const m of [chest, leg, helmet, antenna]) {
      const n = m.geometry.getAttribute('position').count
      for (let i = 0; i < n; i++) {
        const want = m instanceof THREE.SkinnedMesh ? worldVertex(m, i) : new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute('position'), i).applyMatrix4(m.matrixWorld)
        expect(worldVertex(proxy, at + i).distanceTo(want)).toBeLessThan(1e-6)
      }
      at += n
    }
    expect(proxy.geometry.getAttribute('position').count).toBe(at)
    releaseMergedShadow(root)
  })

  it('keeps cutouts, multi-material meshes and non-casters out, each with its own shadow', () => {
    const { root, skeleton, chest } = body()
    const cutout = piece(skeleton, 7, 7, new THREE.Matrix4(), new THREE.MeshStandardMaterial({ alphaTest: 0.5, map: new THREE.Texture() }))
    const quiet = piece(skeleton, 7, 7, new THREE.Matrix4())
    quiet.castShadow = false
    const multi = piece(skeleton, 7, 7, new THREE.Matrix4())
    multi.material = [PLAIN, PLAIN]
    root.add(cutout, quiet, multi)
    const shadow = buildBodyShadow(root)
    expect(shadow.merged).toBe(4)
    expect(chest.castShadow).toBe(false)
    expect(cutout.castShadow).toBe(true)
    expect(multi.castShadow).toBe(true)
    expect(quiet.castShadow).toBe(false)
    shadow.dispose()
  })

  it('casts only the pieces today\'s pass would draw: hidden, off the view\'s layers (camo), invisible material', () => {
    const { root, chest, leg, helmet, antenna } = body()
    const proxy = buildBodyShadow(root).meshes[0]
    const full = indexOf(proxy)
    const sizes = [chest, leg, helmet, antenna].map((m) => m.geometry.index!.count)
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(Infinity)
    // The leg hidden: the other pieces' indexes first, drawn alone.
    leg.visible = false
    shadowDraw(proxy)
    const drawn = sizes[0] + sizes[2] + sizes[3]
    expect(proxy.geometry.drawRange.count).toBe(drawn)
    const kept = [...full.slice(0, sizes[0]), ...full.slice(sizes[0] + sizes[1])]
    expect(indexOf(proxy).slice(0, drawn)).toEqual(kept)
    // A hidden parent hides the accessory under it.
    ;(antenna.parent as THREE.Object3D).visible = false
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(sizes[0] + sizes[2])
    // Under camo the armor goes to the after-occlusion layer, which the view camera does not see.
    chest.layers.set(2)
    helmet.material = new THREE.MeshStandardMaterial({ visible: false })
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(0)
    // Everything back: the whole index, in the pieces' order.
    leg.visible = true
    ;(antenna.parent as THREE.Object3D).visible = true
    chest.layers.set(0)
    helmet.material = PLAIN
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(Infinity)
    expect(indexOf(proxy)).toEqual(full)
    // Seen by another pass (a camera on every layer), it draws nothing.
    proxy.onBeforeRender(...([null, null, null, null, null, null] as unknown as Parameters<THREE.Mesh['onBeforeRender']>))
    expect(proxy.geometry.drawRange.count).toBe(0)
    releaseMergedShadow(root)
  })

  it('hands a piece its own shadow back once its material can no longer be merged', () => {
    const { root, chest } = body()
    const proxy = buildBodyShadow(root).meshes[0]
    chest.material = new THREE.MeshStandardMaterial({ alphaTest: 0.5, map: new THREE.Texture() })
    shadowDraw(proxy)
    expect(chest.castShadow).toBe(true)
    expect(proxy.geometry.drawRange.count).toBe(proxy.geometry.index!.count - chest.geometry.index!.count)
    releaseMergedShadow(root)
  })

  it('rebuilt after the pieces change (an armor swap), replaces its merge and surveys every piece again', () => {
    const { root, skeleton, chest } = body()
    const first = buildBodyShadow(root)
    const extra = piece(skeleton, 7, 7, new THREE.Matrix4())
    root.add(extra)
    const second = buildBodyShadow(root)
    expect(first.meshes[0].parent).toBeNull()
    expect(second.merged).toBe(5)
    const proxies: THREE.Object3D[] = []
    root.traverse((o) => { if (o.name === BODY_SHADOW_NAME) proxies.push(o) })
    expect(proxies).toEqual(second.meshes)
    expect([chest.castShadow, extra.castShadow]).toEqual([false, false])
    // The first handle, already released by the rebuild, does nothing more.
    first.dispose()
    expect(chest.castShadow).toBe(false)
    second.dispose()
    expect([chest.castShadow, extra.castShadow]).toEqual([true, true])
  })

  it('shares the merged arrays between copies of the same pieces, released with the last', () => {
    const before = mergedShadowEntries()
    const one = body()
    const a = buildBodyShadow(one.root)
    // A second root on the same geometries and bind matrices: the same arrays.
    const two = spartanSkeleton()
    const skeleton = new THREE.Skeleton(bonesOf(two))
    for (const m of [one.chest, one.leg, one.helmet]) {
      const copy = new THREE.SkinnedMesh(m.geometry, PLAIN)
      copy.castShadow = true
      two.add(copy)
      copy.bind(skeleton, m.bindMatrix)
    }
    const b = buildBodyShadow(two)
    // The second body has no accessory: its own arrays.
    expect(mergedShadowEntries()).toBe(before + 2)
    const three = spartanSkeleton()
    const skeleton3 = new THREE.Skeleton(bonesOf(three))
    for (const m of [one.chest, one.leg, one.helmet]) {
      const copy = new THREE.SkinnedMesh(m.geometry, PLAIN)
      copy.castShadow = true
      three.add(copy)
      copy.bind(skeleton3, m.bindMatrix)
    }
    const c = buildBodyShadow(three)
    expect(mergedShadowEntries()).toBe(before + 2)
    expect(c.meshes[0].geometry.getAttribute('position').array).toBe(b.meshes[0].geometry.getAttribute('position').array)
    // Each mesh its own attribute (its own GPU buffer).
    expect(c.meshes[0].geometry.getAttribute('position')).not.toBe(b.meshes[0].geometry.getAttribute('position'))
    b.dispose()
    expect(mergedShadowEntries()).toBe(before + 2)
    c.dispose()
    a.dispose()
    expect(mergedShadowEntries()).toBe(before)
    // Released: the pieces cast again, the merged mesh is gone.
    expect(one.chest.castShadow).toBe(true)
    expect(one.root.getObjectByName(BODY_SHADOW_NAME)).toBeUndefined()
  })
})

/** Another pass's draw of `mesh` (a camera on every layer): three calls its `onBeforeRender`. */
function viewDraw(mesh: THREE.Mesh): void {
  mesh.onBeforeRender(...([null, null, null, null, null, null] as unknown as Parameters<THREE.Mesh['onBeforeRender']>))
}

/** The outline mask's camera: the view's layer 0 plus the after-occlusion layer (2), as `Outline3d.drawMask` sets it. */
function maskCamera(): THREE.Camera {
  const camera = new THREE.PerspectiveCamera()
  camera.layers.enable(2)
  return camera
}

describe('the outline mask draw of a merged mesh', () => {
  it('narrows to the pieces the mask draws, dressed and seen for one render, everything given back after', () => {
    const { root, chest, leg, helmet, antenna } = body()
    const proxy = buildBodyShadow(root).meshes[0]
    const merge = maskMergeOf(proxy)!
    expect(merge).not.toBeNull()
    expect(merge.mesh).toBe(proxy)
    for (const m of [chest, leg, helmet, antenna]) expect(maskMergeOf(m)).toBe(merge)
    expect(maskMergeOf(root)).toBeNull()
    const full = indexOf(proxy)
    const sizes = [chest, leg, helmet, antenna].map((m) => m.geometry.index!.count)
    shadowDraw(proxy)
    // The view's render left it drawing nothing, as in a frame.
    viewDraw(proxy)
    const hooks = [proxy.onBeforeRender, proxy.onBeforeShadow]
    const layers = proxy.layers.mask
    const material = proxy.material
    // The leg hidden, the helmet's material invisible, the antenna on the after-occlusion layer
    // (the mask camera sees it, the shadow's view camera does not).
    leg.visible = false
    helmet.material = new THREE.MeshStandardMaterial({ visible: false })
    antenna.layers.set(2)
    const mask = new THREE.ShaderMaterial()
    const camera = maskCamera()
    expect(merge.beginMask(mask, camera)).toBe(true)
    // Begun once: a second call leaves it as it is.
    expect(merge.beginMask(new THREE.ShaderMaterial(), camera)).toBe(false)
    expect(merge.maskPieces).toBe(2)
    expect(merge.drawnPieces([])).toEqual([chest, antenna])
    expect([chest, leg, helmet, antenna].map((m) => merge.drawsPiece(m))).toEqual([true, false, false, true])
    expect(merge.drawsPiece(root)).toBe(false)
    expect(proxy.material).toBe(mask)
    expect(proxy.layers.test(camera.layers)).toBe(true)
    // Its own render keeps the mask's range: the chest and the antenna, in the pieces' order.
    viewDraw(proxy)
    const drawn = sizes[0] + sizes[3]
    expect(proxy.geometry.drawRange.count).toBe(drawn)
    expect(indexOf(proxy).slice(0, drawn)).toEqual([...full.slice(0, sizes[0]), ...full.slice(sizes[0] + sizes[1] + sizes[2])])
    merge.endMask()
    expect(merge.maskPieces).toBe(0)
    expect(merge.drawsPiece(chest)).toBe(false)
    expect(merge.drawnPieces([])).toEqual([])
    expect(proxy.material).toBe(material)
    expect(proxy.layers.mask).toBe(layers)
    expect(proxy.layers.test(new THREE.Camera().layers)).toBe(false)
    expect([proxy.onBeforeRender, proxy.onBeforeShadow]).toEqual(hooks)
    expect(proxy.geometry.drawRange.count).toBe(0)
    // A second end does nothing more.
    merge.endMask()
    expect(proxy.material).toBe(material)
    // The next shadow draw casts its own pieces: the chest alone (the antenna is off the view's layers).
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(sizes[0])
    expect(indexOf(proxy).slice(0, sizes[0])).toEqual(full.slice(0, sizes[0]))
    leg.visible = true
    helmet.material = PLAIN
    antenna.layers.set(0)
    shadowDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(Infinity)
    expect(indexOf(proxy)).toEqual(full)
    // A mask draw of every piece keeps the whole index.
    merge.beginMask(mask, camera)
    expect(merge.maskPieces).toBe(4)
    expect(proxy.geometry.drawRange.count).toBe(Infinity)
    expect(indexOf(proxy)).toEqual(full)
    merge.endMask()
    viewDraw(proxy)
    expect(proxy.geometry.drawRange.count).toBe(0)
    releaseMergedShadow(root)
  })

  it('keeps the mask\'s arrangement apart from the shadow\'s: different pieces, no index rewritten after the first round', () => {
    const { root, chest, leg, helmet, antenna } = body()
    const proxy = buildBodyShadow(root).meshes[0]
    const merge = maskMergeOf(proxy)!
    const full = indexOf(proxy)
    const sizes = [chest, leg, helmet, antenna].map((m) => m.geometry.index!.count)
    const slice = (k: number) => full.slice(sizes.slice(0, k).reduce((a, b) => a + b, 0), sizes.slice(0, k + 1).reduce((a, b) => a + b, 0))
    // The helmet on the shadow proxy layer (1): the shadow's view camera sees it, the mask's does
    // not. The antenna on the after-occlusion layer (2): the mask's alone. Shadow: chest, leg,
    // helmet; mask: chest, leg, antenna.
    helmet.layers.set(SHADOW_PROXY_LAYER)
    antenna.layers.set(2)
    const shadowGeometry = proxy.geometry
    const mask = new THREE.ShaderMaterial()
    const camera = maskCamera()
    let maskGeometry: THREE.BufferGeometry | null = null
    const versions: { shadow: number; mask: number }[] = []
    for (let round = 0; round < 4; round++) {
      shadowDraw(proxy)
      expect(proxy.geometry).toBe(shadowGeometry)
      expect(proxy.geometry.drawRange.count).toBe(sizes[0] + sizes[1] + sizes[2])
      expect(indexOf(proxy).slice(0, sizes[0] + sizes[1] + sizes[2])).toEqual([...slice(0), ...slice(1), ...slice(2)])
      viewDraw(proxy)
      merge.beginMask(mask, camera)
      maskGeometry = proxy.geometry
      expect(maskGeometry).not.toBe(shadowGeometry)
      expect(maskGeometry.drawRange.count).toBe(sizes[0] + sizes[1] + sizes[3])
      expect(indexOf(proxy).slice(0, sizes[0] + sizes[1] + sizes[3])).toEqual([...slice(0), ...slice(1), ...slice(3)])
      expect(merge.drawnPieces([])).toEqual([chest, leg, antenna])
      merge.endMask()
      expect(proxy.geometry).toBe(shadowGeometry)
      versions.push({ shadow: shadowGeometry.index!.version, mask: maskGeometry.index!.version })
    }
    // Each index written on its first round only (both are mixes, so both were written once).
    expect(versions[0].shadow).toBeGreaterThan(0)
    expect(versions[0].mask).toBeGreaterThan(0)
    expect(versions.slice(1)).toEqual([versions[0], versions[0], versions[0]])
    // The vertex attributes are the same objects (one upload), the index its own; culled alike.
    const mg = maskGeometry!
    for (const name of Object.keys(shadowGeometry.attributes)) expect(mg.getAttribute(name)).toBe(shadowGeometry.getAttribute(name))
    expect(Object.keys(mg.attributes)).toEqual(Object.keys(shadowGeometry.attributes))
    expect(mg.index).not.toBe(shadowGeometry.index)
    expect(mg.boundingSphere).toBe(shadowGeometry.boundingSphere)
    // Released together.
    let disposed = 0
    for (const g of [shadowGeometry, mg]) g.addEventListener('dispose', () => disposed++)
    releaseMergedShadow(root)
    expect(disposed).toBe(2)
  })

  it('draws nothing and reports no piece when it cannot, and leaves out pieces the mask does not dress', () => {
    const { root, chest, leg, helmet, antenna } = body()
    const shadow = buildBodyShadow(root)
    const proxy = shadow.meshes[0]
    const merge = maskMergeOf(proxy)!
    const material = proxy.material
    const layers = proxy.layers.mask
    const mask = new THREE.ShaderMaterial()
    // The merged mesh hidden: nothing drawn by it, every piece on its own.
    proxy.visible = false
    expect(merge.beginMask(mask, maskCamera())).toBe(true)
    expect(merge.maskPieces).toBe(0)
    expect(merge.drawsPiece(chest)).toBe(false)
    expect(proxy.material).toBe(material)
    expect(proxy.layers.mask).toBe(layers)
    merge.endMask()
    proxy.visible = true
    // Every piece hidden: nothing to draw.
    for (const m of [chest, leg, helmet, antenna]) m.visible = false
    merge.beginMask(mask, maskCamera())
    expect(merge.maskPieces).toBe(0)
    expect(proxy.material).toBe(material)
    merge.endMask()
    for (const m of [chest, leg, helmet, antenna]) m.visible = true
    // A noOutline piece (hidden by the mask), a piece with a render hook of its own, a piece off
    // the mask camera's layers: each takes the per-piece path.
    chest.userData.noOutline = true
    leg.onBeforeRender = () => {}
    helmet.layers.set(1)
    merge.beginMask(mask, maskCamera())
    expect(merge.drawnPieces([])).toEqual([antenna])
    merge.endMask()
    // Released: nothing.
    shadow.dispose()
    expect(maskMergeOf(proxy)).toBeNull()
    expect(maskMergeOf(antenna)).toBeNull()
  })

  it('draws a held weapon\'s rigid parts the same way', () => {
    const weapon = new THREE.Group()
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.02), PLAIN)
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.02), PLAIN)
    for (const m of [barrel, stock]) m.castShadow = true
    weapon.add(barrel, stock)
    weapon.updateMatrixWorld(true)
    const proxy = buildRigidShadow(weapon).meshes[0]
    const merge = maskMergeOf(barrel)!
    expect(merge.mesh).toBe(proxy)
    const mask = new THREE.ShaderMaterial()
    merge.beginMask(mask, maskCamera())
    expect(merge.drawnPieces([])).toEqual([barrel, stock])
    expect(proxy.material).toBe(mask)
    merge.endMask()
    expect(proxy.material).not.toBe(mask)
    releaseMergedShadow(weapon)
  })
})

describe('buildRigidShadow', () => {
  it('draws a weapon\'s rigid parts in one mesh in the weapon\'s frame, skinned parts left out', () => {
    const weapon = new THREE.Group()
    weapon.position.set(1, 2, 3)
    const structure = new THREE.Group()
    structure.position.set(0.1, 0, 0)
    structure.rotation.z = 0.4
    weapon.add(structure)
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.02), PLAIN)
    barrel.position.set(0.2, 0, 0)
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.02), PLAIN)
    const skin = new THREE.SkinnedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), PLAIN)
    for (const m of [barrel, stock, skin]) m.castShadow = true
    structure.add(barrel, stock, skin)
    weapon.updateMatrixWorld(true)
    const shadow = buildRigidShadow(weapon)
    expect(shadow.meshes).toHaveLength(1)
    const proxy = shadow.meshes[0]
    expect(proxy).not.toBeInstanceOf(THREE.SkinnedMesh)
    expect(proxy.name).toBe(WEAPON_SHADOW_NAME)
    expect(proxy.parent).toBe(weapon)
    expect(proxy.layers.isEnabled(SHADOW_PROXY_LAYER) && !proxy.layers.isEnabled(0)).toBe(true)
    expect([barrel.castShadow, stock.castShadow, skin.castShadow]).toEqual([false, false, true])
    weapon.updateMatrixWorld(true)
    const n = barrel.geometry.getAttribute('position').count
    for (let i = 0; i < n; i++) expect(worldVertex(proxy, i).distanceTo(worldVertex(barrel, i))).toBeLessThan(1e-6)
    expect(proxy.geometry.boundingSphere).not.toBeNull()
    releaseMergedShadow(weapon)
    expect(barrel.castShadow).toBe(true)
    expect(proxy.parent).toBeNull()
  })
})

describe('copySpartan', () => {
  it('gives the copy one merged shadow, culled like its pieces, released with it', () => {
    const source = spartanSkeleton()
    const skeleton = new THREE.Skeleton(bonesOf(source))
    for (let i = 0; i < 3; i++) source.add(piece(skeleton, 1, 7, new THREE.Matrix4()))
    source.updateMatrixWorld(true)
    const copy = copySpartan(source, new THREE.Color(1, 0, 0))
    expect(copy).not.toBeNull()
    const root = copy!.rig.root
    const proxies: THREE.SkinnedMesh[] = []
    const pieces: THREE.SkinnedMesh[] = []
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) (o.name === BODY_SHADOW_NAME ? proxies : pieces).push(o)
    })
    expect(proxies).toHaveLength(1)
    expect(pieces).toHaveLength(3)
    expect(proxies[0].skeleton).toBe(pieces[0].skeleton)
    expect(pieces.every((p) => !p.castShadow)).toBe(true)
    // `bodyCull3d` registered it with the pieces: a body sphere of its own, culled the same way.
    expect(proxies[0].boundingSphere).not.toBeNull()
    expect(proxies[0].frustumCulled).toBe(pieces[0].frustumCulled)
    // The copy's materials are not the merged mesh's.
    expect(copy!.materials).not.toContain(proxies[0].material)
    releaseSpartan(copy!)
    expect(proxies[0].parent).toBeNull()
  })
})
