// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { AFTER_AO_LAYER, afterAoList, afterAoSkipped, forgetFlatList, moveAfterAoObjects, seenAfterAo, withLightsDark } from './afterAoLayer3d'

describe('withLightsDark', () => {
  it('darkens the scene\'s after-occlusion lights for the draw only, and leaves another scene\'s alone', () => {
    const scene = new THREE.Scene()
    const other = new THREE.Scene()
    const sun = seenAfterAo(new THREE.DirectionalLight(0xffffff, 3))
    const flash = seenAfterAo(new THREE.PointLight(0xffffff, 5))
    const elsewhere = seenAfterAo(new THREE.PointLight(0xffffff, 7))
    scene.add(sun, flash)
    other.add(elsewhere)
    expect(sun.layers.isEnabled(0) && sun.layers.isEnabled(AFTER_AO_LAYER)).toBe(true)
    let during: number[] = []
    withLightsDark(scene, () => {
      during = [sun.intensity, flash.intensity, elsewhere.intensity]
    })
    expect(during).toEqual([0, 0, 7])
    expect([sun.intensity, flash.intensity]).toEqual([3, 5])
    expect(() => withLightsDark(scene, () => { throw new Error('draw failed') })).toThrow('draw failed')
    expect([sun.intensity, flash.intensity]).toEqual([3, 5])
  })
})
import { METER_PROBE_NAME, makeMeterProbe } from './highlightMeter3d'

/** A plain mesh on `layer`, with `material`. */
function mesh(material: THREE.Material | THREE.Material[], layer = 0): THREE.Mesh {
  const o = new THREE.Mesh(new THREE.BufferGeometry(), material as THREE.Material)
  if (layer) o.layers.set(layer)
  return o
}
/** A transparent material that writes no depth (a particle's). */
const particle = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })

describe('moveAfterAoObjects', () => {
  it('moves a transparent, no-depth-write mesh onto the after-occlusion layer, off layer 0', () => {
    const scene = new THREE.Scene()
    const o = mesh(particle())
    scene.add(o)
    expect(o.layers.mask).toBe(1)
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
  })

  it('leaves an opaque mesh, a transparent depth-writer, and an object on another layer where they are', () => {
    const scene = new THREE.Scene()
    const opaque = mesh(new THREE.MeshBasicMaterial())
    const writer = mesh(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: true }))
    const other = mesh(particle(), 1) // e.g. a shadow proxy: already off layer 0
    scene.add(opaque, writer, other)
    moveAfterAoObjects(scene)
    expect(opaque.layers.mask).toBe(1)
    expect(writer.layers.mask).toBe(1)
    expect(other.layers.mask).toBe(1 << 1) // untouched, still only its own layer
  })

  it('never moves the highlight meter probe, though its material qualifies', () => {
    const scene = new THREE.Scene()
    const probe = makeMeterProbe(() => {})
    scene.add(probe)
    moveAfterAoObjects(scene)
    expect(probe.name).toBe(METER_PROBE_NAME)
    expect(probe.layers.mask).toBe(1)
  })

  it('never moves a sky dome part, though its material qualifies: the haze pass must see it', () => {
    const scene = new THREE.Scene()
    const dome = mesh(particle())
    dome.userData.skyDomeMaterials = {}
    scene.add(dome)
    moveAfterAoObjects(scene)
    expect(dome.layers.mask).toBe(1)
  })

  it('moves a material array only when every entry is transparent and writes no depth', () => {
    const scene = new THREE.Scene()
    const all = mesh([particle(), particle()])
    const oneBad = mesh([particle(), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: true })])
    scene.add(all, oneBad)
    moveAfterAoObjects(scene)
    expect(all.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(oneBad.layers.mask).toBe(1)
  })

  it('moves Points, Line and Sprite alike', () => {
    const scene = new THREE.Scene()
    const points = new THREE.Points(new THREE.BufferGeometry(), particle())
    const line = new THREE.Line(new THREE.BufferGeometry(), particle())
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }))
    scene.add(points, line, sprite)
    moveAfterAoObjects(scene)
    expect(points.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(line.layers.mask).toBe(1 << AFTER_AO_LAYER)
    expect(sprite.layers.mask).toBe(1 << AFTER_AO_LAYER)
  })

  it('leaves a moved object moved on a later walk', () => {
    const scene = new THREE.Scene()
    const o = mesh(particle())
    scene.add(o)
    moveAfterAoObjects(scene)
    const mask = o.layers.mask
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(mask)
    expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
  })

  it('takes a moved object back to layer 0 once its material is no longer see-through', () => {
    // A Spartan's armor fading in turns transparent with no depth write for a moment, then opaque.
    const scene = new THREE.Scene()
    const material = particle()
    const o = mesh(material)
    scene.add(o)
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
    material.transparent = false
    material.depthWrite = true
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(1)
  })

  it('moves an object again each time it turns see-through, and back each time it stops', () => {
    const scene = new THREE.Scene()
    const group = new THREE.Group()
    const material = new THREE.MeshBasicMaterial()
    const o = mesh(material)
    group.add(o)
    scene.add(group)
    for (let i = 0; i < 2; i++) {
      material.transparent = true
      material.depthWrite = false
      moveAfterAoObjects(scene)
      expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
      material.transparent = false
      material.depthWrite = true
      moveAfterAoObjects(scene)
      expect(o.layers.mask).toBe(1)
    }
  })

  it('never takes an object it did not move off its own layer', () => {
    const scene = new THREE.Scene()
    const other = mesh(new THREE.MeshBasicMaterial(), AFTER_AO_LAYER)
    scene.add(other)
    moveAfterAoObjects(scene)
    expect(other.layers.mask).toBe(1 << AFTER_AO_LAYER)
  })

  it('leaves the children of a hidden object until it shows', () => {
    const scene = new THREE.Scene()
    const parent = new THREE.Group()
    const o = mesh(particle())
    parent.add(o)
    scene.add(parent)
    parent.visible = false
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(1)
    parent.visible = true
    moveAfterAoObjects(scene)
    expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
  })

  it('moves nothing in an empty scene', () => {
    const scene = new THREE.Scene()
    expect(() => moveAfterAoObjects(scene)).not.toThrow()
  })
})

describe('afterAoList (the flat list the after-occlusion pass renders)', () => {
  it('collects the topmost visible after-occlusion objects plus the visible lights, in walk order', () => {
    const scene = new THREE.Scene()
    const sun = seenAfterAo(new THREE.DirectionalLight(0xffffff, 3))
    const g = new THREE.Group()
    const a = mesh(particle())
    g.add(a)
    scene.add(sun, g)
    moveAfterAoObjects(scene)
    // Walk order: sun (a light, always collected), then a (settled onto the layer, under g).
    // g itself is not on the layer, so it is not collected.
    const list1 = afterAoList()
    expect(list1?.length).toBe(2)
    expect(list1?.[0]).toBe(sun)
    expect(list1?.[1]).toBe(a)
  })

  it('lets go of its objects when the scene closes, and renders no stale list after', () => {
    const scene = new THREE.Scene()
    scene.add(mesh(particle()))
    moveAfterAoObjects(scene)
    const kept = afterAoList()
    expect(kept?.length).toBe(1)
    moveAfterAoObjects(scene)
    forgetFlatList()
    expect(kept?.length).toBe(0)
    expect(afterAoList()).toBeNull()
  })

  it('gives a hidden branch nothing, and does not collect the children of a collected object', () => {
    const scene = new THREE.Scene()
    const g = new THREE.Group()
    const a = mesh(particle())
    const child = mesh(particle())
    a.add(child)
    g.add(a)
    const hidden = new THREE.Group()
    hidden.visible = false
    const h = mesh(particle())
    hidden.add(h)
    scene.add(g, hidden)
    moveAfterAoObjects(scene)
    // `a` is collected (settled onto the layer). `child` is under `a` (not collected: topmost).
    // `g` is not on the layer. The hidden branch contributes nothing.
    const list2 = afterAoList()
    expect(list2?.length).toBe(1)
    expect(list2?.[0]).toBe(a)
    expect(h.layers.mask).toBe(1) // the walk never settles a hidden branch
  })

  it('does not collect a light under a hidden parent, but does one under a visible group', () => {
    const scene = new THREE.Scene()
    const visibleGroup = new THREE.Group()
    const visibleLight = seenAfterAo(new THREE.PointLight(0xffffff, 1))
    visibleGroup.add(visibleLight)
    const hidden = new THREE.Group()
    hidden.visible = false
    const hiddenLight = seenAfterAo(new THREE.PointLight(0xffffff, 2))
    hidden.add(hiddenLight)
    scene.add(visibleGroup, hidden)
    moveAfterAoObjects(scene)
    // `visibleLight` is collected (a light under a visible parent). `hiddenLight` is under a
    // hidden parent (not collected). `visibleGroup` is not on the layer.
    const list3 = afterAoList()
    expect(list3?.length).toBe(1)
    expect(list3?.[0]).toBe(visibleLight)
  })

  it('leaves out leaves that draw nothing, keeps every other member in walk order, and the layers are unchanged', () => {
    const scene = new THREE.Scene()
    const sun = seenAfterAo(new THREE.DirectionalLight(0xffffff, 3))
    const quad = () => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3))
      return g
    }
    const a = new THREE.Mesh(quad(), particle())
    const emptyRange = new THREE.Mesh(quad(), particle())
    emptyRange.geometry.setDrawRange(0, 0)
    const noInstances = new THREE.InstancedMesh(quad(), particle(), 4)
    noInstances.count = 0
    const instGeo = new THREE.InstancedBufferGeometry()
    instGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3))
    instGeo.instanceCount = 0
    const noInstanceGeo = new THREE.Mesh(instGeo, particle())
    const hidden = particle()
    hidden.visible = false
    const materialOff = new THREE.Mesh(quad(), hidden)
    const hooked = new THREE.Mesh(quad(), particle())
    hooked.geometry.setDrawRange(0, 0)
    hooked.onBeforeRender = () => {}
    const parent = new THREE.Mesh(quad(), particle())
    parent.geometry.setDrawRange(0, 0)
    const child = new THREE.Mesh(quad(), particle())
    parent.add(child)
    const b = new THREE.Mesh(quad(), particle())
    scene.add(sun, a, emptyRange, noInstances, noInstanceGeo, materialOff, hooked, parent, b)
    moveAfterAoObjects(scene)
    // Membership on the layer is the walk's, as before: every one of them moved.
    for (const o of [a, emptyRange, noInstances, noInstanceGeo, materialOff, hooked, parent, b]) {
      expect(o.layers.mask).toBe(1 << AFTER_AO_LAYER)
    }
    // The list: the light, then the drawing members in walk order; a hooked leaf and a parent
    // with children stay whatever they draw.
    expect(afterAoList()).toEqual([sun, a, hooked, parent, b])
    expect(afterAoSkipped()).toBe(4)
    // Drawing again puts them back in their place.
    emptyRange.geometry.setDrawRange(0, Infinity)
    noInstances.count = 2
    moveAfterAoObjects(scene)
    expect(afterAoList()).toEqual([sun, a, emptyRange, noInstances, hooked, parent, b])
    expect(afterAoSkipped()).toBe(2)
  })

  it('makes the list null for the frame a render-order Group above a collected object is there, and non-null again once it is gone', () => {
    const scene = new THREE.Scene()
    const ordered = new THREE.Group()
    ordered.renderOrder = 3
    const o = mesh(particle())
    ordered.add(o)
    scene.add(ordered)
    moveAfterAoObjects(scene)
    // `ordered` has renderOrder 3: the frame is unusable.
    expect(afterAoList()).toBeNull()
    ordered.renderOrder = 0
    moveAfterAoObjects(scene)
    // `o` is collected (settled onto the layer, under `ordered`). `ordered` is not on the layer.
    const list4 = afterAoList()
    expect(list4?.length).toBe(1)
    expect(list4?.[0]).toBe(o)
  })
})
