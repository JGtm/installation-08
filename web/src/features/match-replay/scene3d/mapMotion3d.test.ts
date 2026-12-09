// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { loadMapModel } from './mapModel'
import { batchLayer } from './layerBatch3d'
import { clipTime, collectMotionNodes, isRotationInfo, MapMotion, motionNodeOf, moveStarts, rotationAngle, type MotionInfo, type RotationInfo } from './mapMotion3d'

describe('moveStarts', () => {
  it('finds each move that follows a hold, the loop wrapping', () => {
    // Recharge's d1da6809@1, trimmed: rises at once (0 to 5 s), holds, drops at 116.5 s, holds to the end.
    const times = [0, 2.5, 5, 116.5, 119, 121.5, 215]
    const offsets = [-0.59, -0.3, 0, 0, -0.3, -0.59, -0.59]
    expect(moveStarts({ times, offsets })).toEqual([0, 116.5])
    // d1da6809@0, trimmed: holds first, drops at 9 s, rises at 107.5 s.
    expect(moveStarts({ times: [0, 9, 14, 107.5, 112.5, 215], offsets: [0, 0, -0.59, -0.59, 0, 0] })).toEqual([9, 107.5])
  })
})

/** A loop: rise 10 over the first half of the period, hold at the top, come back at the end. */
const info = (period = 215): MotionInfo => ({
  source: 'footage',
  period,
  group: 'A',
  tag: 'd1da6809',
  position: [0, 4, 0],
  path: 'translation.y',
  additive: true,
  times: [0, 10, 107.5, 187.5, 215],
  offsets: [0, 10, 10, 0, 0],
})

function pillar(name = 'mobile:d1da6809@0'): { parent: THREE.Group; node: THREE.Group; mesh: THREE.Mesh } {
  const parent = new THREE.Group()
  const node = new THREE.Group()
  node.name = name
  node.userData.levelupMotion = info()
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  node.add(mesh)
  parent.add(node)
  return { parent, node, mesh }
}

describe('collectMotionNodes', () => {
  it('collects a motion node and its subtree, and ignores nodes without the extras', () => {
    const { parent, node, mesh } = pillar()
    const plain = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
    parent.add(plain)
    const byNode = collectMotionNodes(parent)
    expect(byNode.has(node)).toBe(true)
    expect(byNode.has(mesh)).toBe(true)
    expect(byNode.has(plain)).toBe(false)
    expect(byNode.get(node)).toBe(node.userData.levelupMotion)
  })

  it('ignores a malformed extras record and its subtree', () => {
    const { parent, node } = pillar()
    node.userData.levelupMotion = { period: -1, times: [0], offsets: [0] }
    expect(collectMotionNodes(parent).size).toBe(0)
    expect(motionNodeOf(node)).toBeNull()
  })

  it('returns an empty map for a map with no motion nodes', () => {
    expect(collectMotionNodes(new THREE.Group()).size).toBe(0)
  })
})

describe('MapMotion', () => {
  it('is additive: it poses on the loaded base translation, never replacing it', () => {
    const { parent, node } = pillar()
    node.position.set(1, 4, 2)
    const motion = new MapMotion(parent)
    motion.apply(0)
    expect(node.position.toArray()).toEqual([1, 4, 2])
    motion.apply(10)
    expect(node.position.toArray()).toEqual([1, 14, 2])
  })

  it('interpolates linearly between keys', () => {
    const { parent, node } = pillar()
    const motion = new MapMotion(parent)
    motion.apply(5)
    expect(node.position.y).toBeCloseTo(5, 10) // halfway of the rise to 10 at t = 10
  })

  it('holds at a key and returns to the base at the end of the loop', () => {
    const { parent, node } = pillar()
    node.position.y = 0
    const motion = new MapMotion(parent)
    motion.apply(107.5)
    expect(node.position.y).toBeCloseTo(10, 10)
    motion.apply(214.999)
    expect(node.position.y).toBeCloseTo(0.001, 1)
  })

  it('wraps at the period: the loop repeats on the film time mod the period', () => {
    const { parent, node } = pillar()
    const motion = new MapMotion(parent)
    motion.apply(220)
    expect(node.position.y).toBeCloseTo(5, 10) // 220 mod 215 = 5, mid-rise as at t = 5
  })

  it('divides the world-unit offset by the parent scale: the node moves the same world distance', () => {
    const { parent, node } = pillar()
    parent.scale.setScalar(0.73)
    node.position.y = 4
    parent.updateMatrixWorld(true)
    const motion = new MapMotion(parent)
    motion.apply(10)
    // Local 10/0.73 under a 0.73 scale is a world rise of 10 on a base of 4*0.73.
    node.updateWorldMatrix(true, false)
    expect(node.matrixWorld.elements[13]).toBeCloseTo(4 * 0.73 + 10, 8)
  })

  it('poses under an unscaled parent without dividing', () => {
    const { parent, node } = pillar()
    node.position.y = 4
    parent.updateMatrixWorld(true)
    const motion = new MapMotion(parent)
    motion.apply(10)
    expect(node.position.y).toBeCloseTo(14, 10)
  })

  it('poses every motion node of the map', () => {
    const root = new THREE.Group()
    const a = pillar('mobile:d1da6809@0')
    const b = pillar('mobile:d1da6809@1')
    root.add(a.parent, b.parent)
    a.node.position.y = 4
    b.node.position.y = 0
    const motion = new MapMotion(root)
    expect(motion.count).toBe(2)
    motion.apply(10)
    expect(a.node.position.y).toBeCloseTo(14, 10)
    expect(b.node.position.y).toBeCloseTo(10, 10)
  })

  it('leaves the world matrices a full recompute gives at every tick, and skips the update of a held pose', () => {
    const root = new THREE.Group()
    const a = pillar('mobile:d1da6809@0')
    const b = pillar('mobile:d1da6809@1')
    a.parent.scale.setScalar(0.73)
    a.parent.position.set(3, 1, -2)
    root.add(a.parent, b.parent)
    a.node.position.y = 4
    const turner = new THREE.Group()
    turner.userData.levelupMotion = fan()
    turner.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial()))
    root.add(turner)
    root.updateMatrixWorld(true)
    const motion = new MapMotion(root)
    const recompose = (o: THREE.Object3D): THREE.Matrix4 => {
      const m = new THREE.Matrix4()
      for (let x: THREE.Object3D | null = o; x; x = x.parent) m.premultiply(new THREE.Matrix4().compose(x.position, x.quaternion, x.scale))
      return m
    }
    const same = () => root.traverse((o) => {
      const want = recompose(o)
      expect(o.matrixWorld.elements.every((v, i) => Math.abs(v - want.elements[i]) < 1e-9)).toBe(true)
    })
    let updates = 0
    const count = (o: THREE.Object3D) => {
      const own = o.updateMatrixWorld.bind(o)
      o.updateMatrixWorld = (force?: boolean) => { updates++; own(force) }
    }
    count(a.node)
    count(b.node)
    count(turner)
    // Rising, holding at the top (107.5 s: key 10 to 107.5 holds 10), held twice, falling, a seek back.
    for (const t of [0, 5, 10, 50, 50, 60, 190, 3]) {
      motion.apply(t)
      same()
    }
    // A repeated time moves nothing: no subtree update at all.
    updates = 0
    motion.apply(3)
    same()
    expect(updates).toBe(0)
    // A held translation key (both at 10 from 10 to 107.5 s) while the turner turns: only the turner.
    motion.apply(20)
    updates = 0
    motion.apply(30.25) // the fan's 1 s loop a quarter in: turned by pi
    same()
    expect(updates).toBe(1)
  })

  it('poses nothing on a map without motion nodes', () => {
    const { parent, node } = pillar()
    delete node.userData.levelupMotion
    const motion = new MapMotion(parent)
    expect(motion.count).toBe(0)
    motion.apply(10)
    expect(node.position.y).toBe(0)
  })
})


function mapGlb(): ArrayBuffer {
  const bin = new ArrayBuffer(44)
  new Float32Array(bin, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  new Uint16Array(bin, 36, 3).set([0, 1, 2])
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'structure', mesh: 0 }, { name: 'mobile:d1da6809@0', mesh: 0, translation: [2, 3, 4], scale: [0.73, 0.73, 0.73], extras: { levelupMotion: info() } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], materials: [{}],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], buffers: [{ byteLength: bin.byteLength }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const length = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(28 + length + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true)
  view.setUint32(12, length, true); view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + length); out.set(text, 20)
  view.setUint32(20 + length, bin.byteLength, true); view.setUint32(24 + length, 0x004e4942, true)
  out.set(new Uint8Array(bin), 28 + length)
  return out.buffer
}

it('keeps a loaded motion mesh separate through map and variant batching', async () => {
  const model = await loadMapModel(mapGlb(), () => {})
  const node = [...collectMotionNodes(model.root).keys()][0]
  expect(node).toBeInstanceOf(THREE.Mesh)
  model.batchDraws()
  const batches = batchLayer(model.root)
  expect(node.visible).toBe(true)
  expect(node.parent).toBe(model.root)
  const motion = new MapMotion(model.root)
  motion.apply(10)
  expect(node.position.toArray()).toEqual([2, 13, 4])
  expect(node.scale.x).toBeCloseTo(0.73)
  motion.restore()
  expect(node.position.y).toBe(3)
  batches.dispose()
  model.dispose()
})

it('converts a world vertical offset through a rotated, nonuniform parent', () => {
  const { parent, node } = pillar()
  parent.scale.set(2, 3, 4)
  parent.rotation.z = Math.PI / 2
  const motion = new MapMotion(parent)
  parent.updateMatrixWorld(true)
  const base = node.getWorldPosition(new THREE.Vector3())
  motion.apply(10)
  const moved = node.getWorldPosition(new THREE.Vector3()).sub(base)
  expect(moved.x).toBeCloseTo(0)
  expect(moved.y).toBeCloseTo(10)
  expect(moved.z).toBeCloseTo(0)
})

describe('clipTime', () => {
  // Recharge (infinite-library 4bbe8f2): phase 73 s at the match start; film 1ed01f55's clock
  // reads 12:00 at film 12.6 s, so clip = film + 60.4 s.
  const info = { period: 215, phase: 73, phaseAt: 'matchStart' }
  it('runs from the match start with the phase', () => {
    expect(clipTime(info, 12.6, 12.6)).toBeCloseTo(73)
    expect(clipTime(info, 72.2, 12.6)).toBeCloseTo(132.6)
    expect(clipTime(info, 200, 12.6)).toBeCloseTo((200 - 12.6 + 73) % 215)
  })
  it('falls back to the film time without a match start or a phase', () => {
    expect(clipTime(info, 50, null)).toBeCloseTo(50)
    expect(clipTime({ period: 215 }, 250, 12.6)).toBeCloseTo(35)
    expect(clipTime({ period: 215, phase: 73, phaseAt: 'mapLoad' }, 50, 12.6)).toBeCloseTo(50)
  })
})

/** A fan as himap tournants.go writes it: a 1 s clip, 30 frames of 24 deg, about glTF up (Halo up). */
const fan = (pivot: [number, number, number] = [8.5, 7.05, 5.4]): RotationInfo => {
  const times = Array.from({ length: 31 }, (_, i) => i / 30)
  return { source: 'game', period: 1, group: 'b_fan_01', tag: '7784cd68', position: [8.5, -5.4, 7.8], path: 'rotation',
    pivot, axis: [0, 1, 0], times, angles: times.map((t) => t * 4 * Math.PI) }
}

describe('turning nodes', () => {
  it('reads a rotation record, and refuses a malformed one', () => {
    expect(isRotationInfo(fan())).toBe(true)
    expect(isRotationInfo({ ...fan(), axis: [0, 0, 0] })).toBe(false)
    expect(isRotationInfo({ ...fan(), angles: [0] })).toBe(false)
    expect(isRotationInfo({ ...fan(), path: 'translation.y' })).toBe(false)
  })

  it('interpolates the clip keys and holds the last one at the period', () => {
    expect(rotationAngle(fan(), 0)).toBeCloseTo(0)
    expect(rotationAngle(fan(), 0.25)).toBeCloseTo(Math.PI)
    expect(rotationAngle(fan(), 1)).toBeCloseTo(4 * Math.PI)
  })

  it('is a motion node, kept out of the merges like a moving one', () => {
    const parent = new THREE.Group()
    const node = new THREE.Group()
    node.userData.levelupMotion = fan()
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
    node.add(mesh)
    parent.add(node)
    expect(motionNodeOf(mesh)).toBe(node)
    expect(collectMotionNodes(parent).has(mesh)).toBe(true)
  })

  it('turns the node about the line through its pivot, on top of its loaded pose, and restores it', () => {
    const parent = new THREE.Group()
    const node = new THREE.Group()
    node.userData.levelupMotion = fan([1, 0, 0])
    parent.add(node)
    const motion = new MapMotion(parent)
    expect(motion.count).toBe(1)
    // A vertex at the GLB origin, 1 from the pivot along -x: a quarter turn (1/8 s at 720 deg/s)
    // about +y carries it to the pivot + (0, 0, 1).
    motion.apply(0.125)
    const at = new THREE.Vector3().applyMatrix4(node.matrixWorld)
    expect(at.x).toBeCloseTo(1)
    expect(at.y).toBeCloseTo(0)
    expect(at.z).toBeCloseTo(1)
    // The loop is seamless: one period later the pose is the same.
    motion.apply(1.125)
    expect(new THREE.Vector3().applyMatrix4(node.matrixWorld).distanceTo(at)).toBeCloseTo(0)
    motion.restore()
    expect(node.position.toArray()).toEqual([0, 0, 0])
    expect(node.quaternion.toArray()).toEqual([0, 0, 0, 1])
  })

  it('is no trigger: only moving nodes ride the level effects', () => {
    const parent = new THREE.Group()
    const node = new THREE.Group()
    node.userData.levelupMotion = fan()
    parent.add(node)
    expect(new MapMotion(parent).triggers()).toEqual([])
  })
})