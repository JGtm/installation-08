// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { clearLateCompiler, clearLateDrawer, linkThenShow, setLateCompiler, setLateDrawer } from './compileReady3d'
import { makeLateDrawer } from './lateDraw3d'

/** A renderer that records, for each render, its target and which meshes would draw. */
function fakeRenderer() {
  let target: THREE.WebGLRenderTarget | null = null
  const draws: { target: THREE.WebGLRenderTarget | null; drawn: string[] }[] = []
  const renderer = {
    shadowMap: { autoUpdate: true, needsUpdate: false },
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t },
    render: (scene: THREE.Scene) => {
      const drawn: string[] = []
      scene.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) drawn.push(o.name) })
      draws.push({ target, drawn })
    },
  } as unknown as THREE.WebGLRenderer
  return { renderer, draws }
}

describe('makeLateDrawer', () => {
  it('draws a late-shown object into the scene buffer and the meter target before show runs, and nothing else', async () => {
    const { renderer, draws } = fakeRenderer()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    other.name = 'map'
    scene.add(other)
    const holder = new THREE.Group()
    holder.visible = false // a player not spawned yet
    scene.add(holder)
    const corpse = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    corpse.name = 'corpse'
    corpse.visible = false // kept hidden until show
    holder.add(corpse)

    const buffer = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType })
    const meterTarget = new THREE.WebGLRenderTarget(192, 108, { type: THREE.FloatType })
    const drawer = makeLateDrawer({
      renderer, scene, camera,
      buffer: () => buffer,
      meter: () => { renderer.setRenderTarget(meterTarget); renderer.render(scene, camera) },
    })
    setLateDrawer(drawer)
    const compiler = () => Promise.resolve()
    setLateCompiler(compiler)
    let drawsAtShow = -1
    try {
      corpse.visible = linkThenShow(corpse, () => { drawsAtShow = draws.length; corpse.visible = true })
      await new Promise((r) => setTimeout(r, 0))
    } finally {
      clearLateDrawer(drawer)
      clearLateCompiler(compiler)
    }

    expect(draws.map((d) => d.target)).toEqual([buffer, meterTarget])
    for (const d of draws) expect(d.drawn).toEqual(['corpse'])
    expect(drawsAtShow).toBe(2)
    // Left as found: the holder hidden, the map shown, the buffer unscissored, the target back.
    expect(holder.visible).toBe(false)
    expect(corpse.visible).toBe(true)
    expect(other.visible).toBe(true)
    expect(buffer.scissorTest).toBe(false)
    expect(renderer.getRenderTarget()).toBe(null)
  })
  it('places what it draws, and walks no other matrix of the scene', () => {
    const { renderer } = fakeRenderer()
    const scene = new THREE.Scene()
    const map = new THREE.Group()
    map.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
    scene.add(map)
    const holder = new THREE.Group()
    holder.position.set(3, 0, 0)
    const late = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    late.position.set(0, 2, 0)
    holder.add(late)
    scene.add(holder)
    map.position.set(5, 5, 5) // moved since the last frame: the next frame's walk places it, not this draw
    const walks: boolean[] = []
    const render = renderer.render.bind(renderer)
    renderer.render = (s, c) => { walks.push(scene.matrixWorldAutoUpdate); render(s, c) }
    const camera = new THREE.PerspectiveCamera()
    const buffer = new THREE.WebGLRenderTarget(4, 4)
    makeLateDrawer({ renderer, scene, camera, buffer: () => buffer, meter: () => renderer.render(scene, camera) })([late])
    expect(walks).toEqual([false, false])
    expect(new THREE.Vector3().setFromMatrixPosition(late.matrixWorld).toArray()).toEqual([3, 2, 0])
    expect(new THREE.Vector3().setFromMatrixPosition(map.matrixWorld).toArray()).toEqual([0, 0, 0])
    expect(scene.matrixWorldAutoUpdate).toBe(true)
  })
  it('draws the objects whose links settle together once, all before the first shows', async () => {
    const { renderer, draws } = fakeRenderer()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const buffer = new THREE.WebGLRenderTarget(4, 4)
    const copies = Array.from({ length: 100 }, (_, i) => {
      const copy = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      copy.name = `copy-${i}`
      scene.add(copy)
      return copy
    })
    const drawer = makeLateDrawer({ renderer, scene, camera, buffer: () => buffer, meter: () => renderer.render(scene, camera) })
    setLateDrawer(drawer)
    const compiler = () => Promise.resolve()
    setLateCompiler(compiler)
    const drawsAtShow: number[] = []
    try {
      for (const copy of copies) copy.visible = linkThenShow(copy, () => { drawsAtShow.push(draws.length); copy.visible = true })
      await new Promise((r) => setTimeout(r, 0))
    } finally {
      clearLateDrawer(drawer)
      clearLateCompiler(compiler)
    }
    expect(draws.map((d) => d.drawn.length)).toEqual([100, 100])
    expect(drawsAtShow).toEqual(copies.map(() => 2))
    expect(copies.every((c) => c.visible)).toBe(true)
  })
  it('keeps the others when one object of a batch fails to draw or to show', async () => {
    const drawn: number[] = []
    const bad = new THREE.Mesh()
    const good = new THREE.Mesh()
    const drawer = (objects: readonly THREE.Object3D[]) => {
      if (objects.includes(bad)) throw new Error('lost')
      drawn.push(objects.length)
    }
    setLateDrawer(drawer)
    const compiler = () => Promise.resolve()
    setLateCompiler(compiler)
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    let shown = 0
    try {
      linkThenShow(bad, () => { throw new Error('closed') })
      linkThenShow(good, () => { shown++ })
      await new Promise((r) => setTimeout(r, 0))
      expect(reported).toHaveBeenCalledTimes(1)
    } finally {
      reported.mockRestore()
      clearLateDrawer(drawer)
      clearLateCompiler(compiler)
    }
    expect(drawn).toEqual([1])
    expect(shown).toBe(1)
  })
})
