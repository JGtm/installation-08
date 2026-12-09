// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { ReplayWeaponPadReady } from '@/lib/replay/replayNormalize'

import type { DispenserGrenade } from '../model/dispenserGrenades'

import { assignGrenadeSockets, ForgeProps3d, padEmissiveOnAt, padIncomingEffectAt, PROP_KEY, propPoseAt, socketJoint } from './forgeProps3d'
import { updateVisibleMatrices } from './matrixWalk3d'
import { toThree } from './tracks3d'

// 100 ms frames: frame f is at f / 10 s.
const MS = 100
const LEN = new Map([['open', 1], ['close', 1], ['fill', 30]])

/** A pad whose weapon appears at frame 100, is taken by frame 200 (proven absent), and is back at frame 800. */
function pad(x = 0, y = 0, z = 0): ReplayWeaponPadReady {
  return {
    weapon: 'sniper_rifle', x, y, z, spawns: [],
    presence: [{ t0: 100, tLow: 190, tHigh: 200 }, { t0: 800, tLow: 900, tHigh: 900 }],
  } as unknown as ReplayWeaponPadReady
}

const at = (layers: { clip: string; t: number }[]) => layers.map((l) => `${l.clip}@${l.t.toFixed(2)}`).join(' ')

describe('propPoseAt', () => {
  it('opens from the appearance and holds it, the fill at its end', () => {
    expect(at(propPoseAt('rack', pad(), 105, MS, LEN))).toBe('open@0.50 fill@30.00')
    expect(at(propPoseAt('rack', pad(), 150, MS, LEN))).toBe('open@1.00 fill@30.00')
    // Uncertain (between the last proven presence and the first proven absence): still open.
    expect(propPoseAt('rack', pad(), 195, MS, LEN)[0].clip).toBe('open')
  })

  it('closes from the first proven absence, then fills over the last 30 s before the return', () => {
    expect(at(propPoseAt('rack', pad(), 205, MS, LEN))).toBe('close@0.50 fill@0.00')
    expect(at(propPoseAt('rack', pad(), 400, MS, LEN))).toBe('close@1.00 fill@0.00')
    expect(at(propPoseAt('rack', pad(), 700, MS, LEN))).toBe('close@1.00 fill@20.00')
    expect(at(propPoseAt('rack', pad(), 800, MS, LEN))).toBe('open@0.00 fill@30.00')
  })

  it('closes a power weapon pad for 2 s, then fills it from frame 0 over the whole wait (rate 30/T)', () => {
    expect(at(propPoseAt('pad', pad(), 205, MS, LEN))).toBe('close@0.50')
    expect(at(propPoseAt('pad', pad(), 215, MS, LEN))).toBe('close@1.00')
    // Gone 3 s: filling for 1 s of a wait of 1 + 57 s.
    expect(at(propPoseAt('pad', pad(), 230, MS, LEN))).toBe('close@1.00 fill@0.52')
    // Gone 50 s: filling for 48 s, 10 s left.
    expect(at(propPoseAt('pad', pad(), 700, MS, LEN))).toBe('close@1.00 fill@24.83')
    expect(at(propPoseAt('pad', pad(), 800, MS, LEN))).toBe('open@0.00 fill@30.00')
  })

  it('rests a power weapon pad\'s fill at its start before the first appearance (padRespawnAt dates no return there)', () => {
    expect(at(propPoseAt('pad', pad(), 50, MS, LEN))).toBe('fill@0.00')
  })
})

describe('padIncomingEffectAt', () => {
  it('plays the incoming effect over the last 30 s before the return, off while full or dormant', () => {
    expect(padIncomingEffectAt(pad(), 150, MS)).toBeNull()
    expect(padIncomingEffectAt(pad(), 250, MS)).toBeNull()
    expect(padIncomingEffectAt(pad(), 499, MS)).toBeNull()
    expect(padIncomingEffectAt(pad(), 500, MS)).toBeCloseTo(0)
    expect(padIncomingEffectAt(pad(), 700, MS)).toBeCloseTo(20)
    expect(padIncomingEffectAt(pad(), 800, MS)).toBeNull()
  })

  it('starts at the fill on a wait shorter than 30 s, and from the film start before the first item', () => {
    const short = { ...pad(), presence: [{ t0: 100, tLow: 190, tHigh: 200 }, { t0: 300, tLow: 400, tHigh: 400 }] } as unknown as ReplayWeaponPadReady
    expect(padIncomingEffectAt(short, 215, MS)).toBeNull()
    expect(padIncomingEffectAt(short, 250, MS)).toBeCloseTo(3)
    expect(padIncomingEffectAt(pad(), 50, MS)).toBeCloseTo(5)
  })
})

describe('padEmissiveOnAt', () => {
  it('is 1 with the weapon there, 0.5 (black) from the pickup until the fill lights, then 1 again', () => {
    expect(padEmissiveOnAt(pad(), 150, MS)).toBe(1)
    expect(padEmissiveOnAt(pad(), 202, MS)).toBeCloseTo(0.8)
    expect(padEmissiveOnAt(pad(), 205, MS)).toBeCloseTo(0.5)
    expect(padEmissiveOnAt(pad(), 221, MS)).toBeCloseTo(0.5)
    expect(padEmissiveOnAt(pad(), 226, MS)).toBeCloseTo(1)
    expect(padEmissiveOnAt(pad(), 700, MS)).toBe(1)
    expect(padEmissiveOnAt(pad(), 50, MS)).toBe(1)
  })

  it('poses a kind without doors by its fill alone, and the grenade dispenser open by its fillopen', () => {
    const fillOnly = new Map([['fill', 30]])
    expect(at(propPoseAt('powerup', pad(), 150, MS, fillOnly))).toBe('fill@30.00')
    expect(at(propPoseAt('powerup', pad(), 700, MS, fillOnly))).toBe('fill@20.00')
    const grenade = new Map([['fill', 30], ['fillopen', 30], ['close', 1]])
    expect(at(propPoseAt('grenade', pad(), 150, MS, grenade))).toBe('fillopen@30.00')
    expect(at(propPoseAt('grenade', pad(), 700, MS, grenade))).toBe('close@1.00 fill@20.00')
  })
})
/** A layer with one rack prop at `at` (three axes): a door joint moved by `open`/`close`, a bar joint by `fill`. */
function layer(at: THREE.Vector3): { root: THREE.Group; door: THREE.Bone; bar: THREE.Bone; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group()
  const object = new THREE.Group()
  object.position.copy(at)
  const prop = new THREE.Group()
  prop.name = 'rack@7'
  prop.userData[PROP_KEY] = { kind: 'rack', object: 7 }
  const door = new THREE.Bone()
  door.name = 'door'
  const bar = new THREE.Bone()
  bar.name = 'bar'
  prop.add(door, bar)
  object.add(prop)
  root.add(object)
  const move = (name: string, from: number, to: number, end: number) => new THREE.VectorKeyframeTrack(`${name}.position`, [0, end], [0, 0, from, 0, 0, to])
  const clips = [
    new THREE.AnimationClip('rack:open@7', -1, [move('door', 0, 1, 1)]),
    new THREE.AnimationClip('rack:close@7', -1, [move('door', 1, 0, 1)]),
    new THREE.AnimationClip('rack:fill@7', -1, [move('bar', 0, 3, 30)]),
    new THREE.AnimationClip('rack:open@8', -1, [move('door', 5, 5, 1)]), // another object's: ignored
  ]
  return { root, door, bar, clips }
}

type Socket = { joint: string; translation: [number, number, number]; rotation: [number, number, number, number] }

/** A layer with one grenade dispenser prop at `at`: a door joint moved by `fillopen`, a ring by `fill`, and its grenade sockets. */
function grenadeLayer(at: THREE.Vector3, sockets: Socket[] = [], rank: number | null = null, id = 9): { root: THREE.Group; door: THREE.Bone; bar: THREE.Bone; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group()
  const object = new THREE.Group()
  object.position.copy(at)
  const prop = new THREE.Group()
  prop.name = `grenade@${id}`
  prop.userData[PROP_KEY] = { kind: 'grenade', object: id, ...(sockets.length > 0 ? { grenadeSockets: sockets } : {}), ...(rank !== null ? { grenadeRank: rank } : {}) }
  const door = new THREE.Bone()
  door.name = 'door'
  const bar = new THREE.Bone()
  bar.name = 'bar'
  prop.add(door, bar)
  object.add(prop)
  root.add(object)
  const move = (name: string, from: number, to: number, end: number) => new THREE.VectorKeyframeTrack(`${name}.position`, [0, end], [0, 0, from, 0, 0, to])
  const clips = [
    new THREE.AnimationClip(`grenade:fill@${id}`, -1, [move('bar', 0, 3, 30)]),
    new THREE.AnimationClip(`grenade:fillopen@${id}`, -1, [move('door', 0, 1, 30)]),
    new THREE.AnimationClip(`grenade:close@${id}`, -1, [move('door', 1, 0, 1)]),
  ]
  return { root, door, bar, clips }
}

/**
 * A layer with one grenade dispenser at `at`, in the real clip shape (Recharge
 * variant.high.glb 2026-11-24): the socket joint's tracks are a single keyframe at t=0, burying
 * it (rest y 0.3 to 0.0073); `close` has no socket track.
 */
function socketLayer(at: THREE.Vector3, id = 9): { root: THREE.Group; socket: THREE.Bone; door: THREE.Bone; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group()
  const object = new THREE.Group()
  object.position.copy(at)
  const prop = new THREE.Group()
  prop.name = `grenade@${id}`
  prop.userData[PROP_KEY] = { kind: 'grenade', object: id, grenadeSockets: [{ joint: 'socket', translation: [0, 0, 0.2], rotation: [0, 0, 0, 1] }] }
  const door = new THREE.Bone()
  door.name = 'door'
  const socket = new THREE.Bone()
  socket.name = 'socket'
  socket.position.set(0, 0.3, 0)
  prop.add(door, socket)
  object.add(prop)
  root.add(object)
  const buried = () => new THREE.VectorKeyframeTrack('socket.position', [0], [0, 0.0073, 0])
  const clips = [
    new THREE.AnimationClip(`grenade:fill@${id}`, -1, [buried()]), // the real fill moves no door
    new THREE.AnimationClip(`grenade:fillopen@${id}`, -1, [new THREE.VectorKeyframeTrack('door.position', [0, 30], [0, 0, 0, 0, 0, 1]), buried()]),
    new THREE.AnimationClip(`grenade:close@${id}`, -1, [new THREE.VectorKeyframeTrack('door.position', [0, 1], [0, 0, 1, 0, 0, 0])]),
  ]
  return { root, socket, door, clips }
}

describe('ForgeProps3d', () => {
  it('joins its prop to the pad at its place and poses it by frame', () => {
    const at = new THREE.Vector3(...toThree(4, 5, 6))
    const { root, door, bar, clips } = layer(at)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    expect(props.count).toBe(1)
    props.attach(scene)
    props.bind([pad(40, 50, 60), pad(4, 5, 6)])
    props.update(150, MS)
    expect(door.position.z).toBeCloseTo(1) // open, held
    expect(bar.position.z).toBeCloseTo(3) // fill at its end
    props.update(700, MS)
    expect(door.position.z).toBeCloseTo(0) // closed
    expect(bar.position.z).toBeCloseTo(2) // 20 s into 30
    // Out of the layer while posed, at the same world place; back home on detach, at rest.
    const prop = root.getObjectByName('rack@7')
    expect(prop).toBeUndefined()
    const moved = scene.getObjectByName('rack@7')!
    expect(moved.getWorldPosition(new THREE.Vector3()).distanceTo(at)).toBeLessThan(1e-6)
    props.detach()
    expect(root.getObjectByName('rack@7')).toBeDefined()
    expect(door.position.z).toBe(0)
    expect(bar.position.z).toBe(0)
  })

  it('is frozen for the frame walk, and every pose change leaves the world matrices a full recompose gives', () => {
    const { root, clips } = socketLayer(new THREE.Vector3(...toThree(4, 5, 6)))
    root.position.set(1, 2, 3)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.matrixAutoUpdate = false // as the replay scene (replayScene3d)
    scene.add(root)
    const grenade = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const props = new ForgeProps3d(root, clips)
    props.setGrenadeModels(() => grenade)
    props.attach(scene)
    expect(props.root.matrixWorldAutoUpdate).toBe(false)
    props.bind([pad(4, 5, 6)])
    // The whole subtree's world matrices recomposed from scratch, against what the frame walk left.
    const expectSameAsRecompose = () => {
      updateVisibleMatrices(scene, false)
      let n = 0
      props.root.traverse((o) => {
        const want = new THREE.Matrix4()
        for (let a: THREE.Object3D | null = o; a && a !== scene; a = a.parent) want.premultiply(new THREE.Matrix4().compose(a.position, a.quaternion, a.scale))
        expect(o.matrixWorld.equals(want) || o.matrixWorld.elements.every((v, i) => Math.abs(v - want.elements[i]) < 1e-9)).toBe(true)
        n++
      })
      return n
    }
    for (const frame of [50, 150, 151, 205, 400, 700, 800, 805]) {
      props.update(frame, MS)
      expect(expectSameAsRecompose()).toBeGreaterThan(3) // group, prop, joints, grenade
    }
    props.detach()
    expect(props.root.matrixWorldAutoUpdate).toBe(true)
  })

  it('leaves a prop with no pad at its place at rest', () => {
    const { root, door, clips } = layer(new THREE.Vector3(0, 0, 0))
    const props = new ForgeProps3d(root, clips)
    props.attach(new THREE.Scene())
    props.bind([pad(400, 0, 0)])
    props.update(150, MS)
    expect(door.position.z).toBe(0)
  })

  it('poses an unjoined grenade dispenser full (fillopen at its end) for the whole film', () => {
    const { root, door, bar, clips } = grenadeLayer(new THREE.Vector3(0, 0, 0))
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.attach(scene)
    props.bind([pad(400, 0, 0)]) // far away: no join
    props.update(0, MS) // match start
    expect(door.position.z).toBeCloseTo(1) // fillopen held at its end: the grenade is there
    expect(bar.position.z).toBe(0) // the fill is not laid
    props.update(900, MS) // the film's end
    expect(door.position.z).toBeCloseTo(1)
  })

  it('poses a joined grenade dispenser by its pad', () => {
    const at = new THREE.Vector3(...toThree(4, 5, 6))
    const { root, door, bar, clips } = grenadeLayer(at)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.attach(scene)
    props.bind([pad(400, 0, 0), pad(4, 5, 6)])
    props.update(150, MS)
    expect(door.position.z).toBeCloseTo(1) // weapon there: fillopen held
    expect(bar.position.z).toBe(0)
    props.update(700, MS)
    expect(door.position.z).toBeCloseTo(0) // weapon gone: closed
    expect(bar.position.z).toBeCloseTo(2) // filling toward the return at 800
  })

  it('keeps a full dispenser\'s socket at rest so its grenades show, and buries it when emptied', () => {
    const { root, socket, door, clips } = socketLayer(new THREE.Vector3(...toThree(4, 5, 6)))
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.attach(scene)
    props.bind([pad(400, 0, 0), pad(4, 5, 6)])
    props.update(150, MS)
    expect(door.position.z).toBeCloseTo(1) // weapon there: fillopen held
    expect(socket.position.y).toBeCloseTo(0.3) // full: the clips' buried socket is overruled, the grenade shows
    props.update(700, MS)
    expect(door.position.z).toBeCloseTo(0) // weapon gone: closed
    expect(socket.position.y).toBeCloseTo(0.0073) // emptied: the socket is buried, the grenade sunk into the body
  })

  it('places each of the four pads of a map on its own grenade type, from the per-placement grenadeRank extra', () => {
    // Recharge's four pads, each holding one type (Jordan, game footage 2026-11-24, confirmed
    // against the variant's per-placement field): Elevator plasma, Sneaky frag, Hydro plasma,
    // Whirlpool frag.
    const types = [1, 0, 1, 0]
    const root = new THREE.Group()
    const clips: THREE.AnimationClip[] = []
    types.forEach((rank, i) => {
      const sockets: Socket[] = [
        { joint: 'door', translation: [0.1 * (i + 1), 0, 0.2], rotation: [0, 0, 0, 1] },
        { joint: 'bar', translation: [0, 0.3, 0], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
        { joint: 'door', translation: [-0.1 * (i + 1), 0, 0.2], rotation: [0, 0, 0, 1] },
      ]
      const { root: layer, clips: layerClips } = grenadeLayer(new THREE.Vector3(0, i, 0), sockets, rank, 9 + i)
      root.add(layer)
      clips.push(...layerClips)
    })
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    expect(props.count).toBe(4)
    const frag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    const plasma = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    const seen: Record<number, number[]> = {}
    props.setGrenadeModels((rank) => ((seen[rank] ??= []).push(rank), rank === 0 ? frag : plasma))
    props.attach(scene)
    props.bind([pad(400, 0, 0)]) // far away: no join, the dispensers stay full
    props.update(0, MS)
    // Each type asked once when the provider comes (its load starts), then once per grenade.
    expect(seen[0]).toEqual([0, 0, 0, 0, 0]) // the two frag pads, two grenades each (GRENADE_COUNT_BY_RANK)
    expect(seen[1]).toEqual([1, 1, 1, 1, 1]) // the two plasma pads
    const first = scene.getObjectByName('grenade@9')! // attached, out of the layer
    const firstDoor = first.getObjectByName('door')!
    expect(firstDoor.children).toHaveLength(1) // the first two sockets filled, the third left empty
    expect(firstDoor.children[0].position.toArray()).toEqual([0.1, 0, 0.2])
    expect(firstDoor.children[0]).not.toBe(frag) // the source stays unattached
    const bar = first.getObjectByName('bar')!
    expect(bar.children[0].quaternion.toArray()).toEqual([Math.SQRT1_2, 0, 0, Math.SQRT1_2])
    props.detach()
    expect(firstDoor.children).toHaveLength(0)
    expect(bar.children).toHaveLength(0)
  })

  it('rests a prop once its pose has held half a second of film, and takes it out at its next change', () => {
    const { root, clips } = layer(new THREE.Vector3(...toThree(4, 5, 6)))
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.attach(scene)
    props.bind([pad(4, 5, 6)])
    const node = scene.getObjectByName('rack@7')!
    expect(props.root.parent).toBe(scene)
    expect(node.parent).toBe(props.root)
    props.update(150, MS) // open, held: a new pose
    props.update(152, MS) // held 0.2 s
    expect(props.resting()).toEqual([])
    const v0 = props.restVersion
    props.update(156, MS) // held 0.6 s: at rest
    expect(props.resting()).toEqual([node])
    expect(props.restVersion).toBe(v0 + 1)
    props.update(180, MS)
    expect(props.restVersion).toBe(v0 + 1) // unchanged: nothing to hand on
    props.update(205, MS) // taken: close plays
    expect(props.resting()).toEqual([])
    expect(props.restVersion).toBe(v0 + 2)
    // The fill, scrubbed at every frame, never rests.
    for (let f = 700; f < 720; f++) props.update(f, MS)
    expect(props.resting()).toEqual([])
    expect(props.restVersion).toBe(v0 + 2)
  })

  it('rests a prop with no pad, and takes a dispenser out when its grenades arrive', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const rack = layer(new THREE.Vector3(0, 0, 0))
    const dispenser = grenadeLayer(new THREE.Vector3(0, 2, 0), sockets)
    const root = new THREE.Group()
    root.add(rack.root, dispenser.root)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, [...rack.clips, ...dispenser.clips])
    let loaded = false
    const model = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    props.setGrenadeModels(() => (loaded ? model : null))
    props.attach(scene)
    props.bind([pad(400, 0, 0)]) // neither is joined
    props.update(0, MS)
    props.update(10, MS)
    const rackNode = scene.getObjectByName('rack@7')!
    const dispenserNode = scene.getObjectByName('grenade@9')!
    expect(props.resting()).toEqual([rackNode, dispenserNode])
    loaded = true
    props.update(11, MS) // the grenade is attached: the dispenser changed
    expect(props.resting()).toEqual([rackNode])
    props.update(20, MS)
    expect(props.resting()).toEqual([rackNode, dispenserNode])
    props.detach()
    expect(props.resting()).toEqual([])
  })

  it('finds a socket joint the loader renamed with a uniqueness suffix', () => {
    // Recharge's four dispensers share joint names; GLTFLoader keeps the first `noeud_d7425704`
    // and names the next ones `noeud_d7425704_1`, `_2`, `_3`.
    const prop = new THREE.Group()
    const joint = new THREE.Bone()
    joint.name = 'noeud_d7425704_2'
    const decoy = new THREE.Bone()
    decoy.name = 'noeud_d7425704_x'
    prop.add(decoy, joint)
    expect(socketJoint(prop, 'noeud_d7425704')).toBe(joint)
    const plain = new THREE.Group()
    const exact = new THREE.Bone()
    exact.name = 'noeud_d7425704'
    plain.add(exact)
    expect(socketJoint(plain, 'noeud_d7425704')).toBe(exact)
    expect(socketJoint(new THREE.Group(), 'noeud_d7425704')).toBeNull()
  })

  it('rests a dispenser without a grenadeRank extra on the default rank', () => {
    const sockets: Socket[] = [
      { joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] },
      { joint: 'bar', translation: [0, 0.3, 0], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
      { joint: 'door', translation: [-0.1, 0, 0.2], rotation: [0, 0, 0, 1] },
    ]
    const { root, clips } = grenadeLayer(new THREE.Vector3(0, 0, 0), sockets)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    const frag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    const ranks: number[] = []
    props.setGrenadeModels((rank) => (ranks.push(rank), frag))
    props.attach(scene)
    props.bind([pad(400, 0, 0)])
    props.update(0, MS)
    expect(ranks).toEqual([0, 0, 0]) // a layer built before the field names its type: asked, then two grenades
    props.detach()
  })

  it('asks for the dispensers\' grenades when the provider comes, and puts them on before any frame (fillGrenades)', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const { root, door, clips } = grenadeLayer(new THREE.Vector3(0, 0, 0), sockets, 2)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    expect(props.grenadeRanks()).toEqual([2])
    const model = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    const asked: number[] = []
    let loaded = false
    props.setGrenadeModels((rank) => (asked.push(rank), loaded ? model : null))
    expect(asked).toEqual([2]) // the load starts with the layer, not at the first frame
    props.attach(scene)
    props.fillGrenades() // still loading: nothing yet
    expect(door.children).toHaveLength(0)
    loaded = true
    props.fillGrenades() // the warm-up's turn: on the socket before the first frame
    expect(door.children).toHaveLength(1)
    expect(door.children[0]).not.toBe(model)
    props.bind([pad(400, 0, 0)])
    props.update(0, MS)
    expect(door.children).toHaveLength(1) // the frame adds none
  })

  it('gives each grenade copy its own baked-lit materials and the reflection at its world center, before any frame', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const at = new THREE.Vector3(5, 1, -3)
    const { root, door, clips } = grenadeLayer(at, sockets, 1)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const coat = new THREE.MeshStandardMaterial({ metalness: 0.5, roughness: 0.06 })
    const model = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), coat)
    const grafted: THREE.Material[] = []
    const baked = { apply: (m: THREE.Material) => grafted.push(m) }
    const probe = new THREE.Texture()
    const asked: THREE.Vector3[] = []
    const props = new ForgeProps3d(root, clips, {
      baked: () => baked as never,
      reflectionAt: (p) => (asked.push(p.clone()), probe),
    })
    props.setGrenadeModels(() => model)
    props.attach(scene)
    props.fillGrenades() // the warm-up's turn
    const copy = door.children[0] as THREE.Mesh
    const own = copy.material as THREE.MeshStandardMaterial
    expect(own).not.toBe(coat) // its own material, not the source's
    expect(own.roughness).toBe(0.06) // the coating as loaded
    expect(own.metalness).toBe(0.5)
    expect(grafted).toEqual([own]) // the baked light on the copy only
    expect(coat.envMap).toBeNull()
    expect(own.envMap).toBe(probe) // the reflection on before the warm-up compiles it
    expect(props.grenadeMaterials()).toEqual([own])
    // Asked at the copy's world center (the box is centered on the model's origin).
    expect(asked[0].distanceTo(copy.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6)
    expect(asked[0].distanceTo(at)).toBeGreaterThan(0.1) // the socket's place, not the origin
    // The source's animated glow is carried each frame.
    coat.emissive.setRGB(0, 0.5, 0.6)
    props.update(0, MS)
    expect(own.emissive.getHex()).toBe(coat.emissive.getHex())
    props.detach()
  })

  it('leaves the grenade copies on the source materials without the map\'s baked light', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const { root, door, clips } = grenadeLayer(new THREE.Vector3(0, 0, 0), sockets, 1)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const coat = new THREE.MeshStandardMaterial()
    const props = new ForgeProps3d(root, clips, { baked: () => null, reflectionAt: () => new THREE.Texture() })
    props.setGrenadeModels(() => new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), coat))
    props.attach(scene)
    props.fillGrenades()
    expect((door.children[0] as THREE.Mesh).material).toBe(coat)
    expect(coat.envMap).toBeNull()
    expect(props.grenadeMaterials()).toEqual([])
    props.detach()
  })

  it('attaches the grenades once the provider has the models, and takes them for a new provider', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.1, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const { root, door, clips } = grenadeLayer(new THREE.Vector3(0, 0, 0), sockets)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    let loaded = false
    props.setGrenadeModels(() => (loaded ? a : null)) // the model is still loading
    props.attach(scene)
    props.bind([pad(400, 0, 0)])
    props.update(0, MS)
    expect(door.children).toHaveLength(0)
    loaded = true
    props.update(10, MS) // the model is there: attached on the next frame
    expect(door.children).toHaveLength(1)
    expect(door.children[0]).not.toBe(a)
    props.setGrenadeModels(() => b) // a new provider takes the old provider's copies
    props.update(20, MS)
    expect(door.children).toHaveLength(1)
    expect(door.children[0]).not.toBe(b)
    expect(door.children[0]).not.toBe(a)
  })
})

/**
 * deb8c6b1's plasma dispenser (object 1382, Live Fire): its first pair is created at frame 14 and taken
 * at 2661 and 2662; the next pair is created at 3587 and shot, ending with its detonations at 3652 and 3663.
 */
function deb8PlasmaGrenades(): DispenserGrenade[] {
  const g = (i: number, t0: number, t1: number, deto?: [number, number, number]) => ({
    i, t0, t1, x: 11.37, y: 23.22, z: 0.41, r: 1, family: 'grenade_plasma', holder: 1382,
    ...(deto ? { deto: { t: t1, x: deto[0], y: deto[1], z: deto[2] } } : {}),
  })
  return [g(0, 14, 2661), g(1, 14, 2662), g(2, 3587, 3652, [11.33, 23.17, 0.72]), g(3, 3587, 3663, [11.45, 23.29, 0.59])]
}

describe('assignGrenadeSockets', () => {
  it('puts a shot grenade on the socket nearest its detonation, the others on the free sockets in order', () => {
    const sockets = [new THREE.Vector3(...toThree(11.45, 23.29, 0.6)), new THREE.Vector3(...toThree(11.33, 23.17, 0.7))]
    const items = deb8PlasmaGrenades()
    // A third grenade in the first batch: more grenades than sockets at once, left out.
    items.push({ ...items[0], i: 4 })
    expect(assignGrenadeSockets(items, sockets)).toEqual([0, 1, 1, 0, -1])
  })
})

describe('ForgeProps3d with the film\'s dispenser grenades', () => {
  it('shows each socket\'s grenade from its creation to its end, taken or shot, and back at the refill', () => {
    const sockets: Socket[] = [
      { joint: 'door', translation: [0.07, 0, 0.2], rotation: [0, 0, 0, 1] },
      { joint: 'door', translation: [-0.07, 0, 0.2], rotation: [0, 0, 0, 1] },
    ]
    const { root, door, clips } = grenadeLayer(new THREE.Vector3(...toThree(11.37, 23.22, 0.41)), sockets, 1)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.setGrenadeModels(() => new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)))
    props.attach(scene)
    props.fillGrenades()
    props.bind([pad(400, 0, 0)])
    // A frag on another dispenser, far away: joined to none here.
    props.bindGrenadeItems([...deb8PlasmaGrenades(), { i: 4, t0: 14, x: -6.6, y: 30.2, z: 1.7, r: 0, family: 'grenade_frag', holder: 1399 }])
    const shown = (frame: number) => {
      props.update(frame, 33)
      return door.children.map((g) => g.visible)
    }
    expect(shown(5)).toEqual([false, false]) // before the film creates them
    expect(shown(100)).toEqual([true, true])
    expect(props.restingGrenades()).toHaveLength(2)
    expect(shown(2661).filter(Boolean)).toHaveLength(1) // the first taken
    expect(shown(3000)).toEqual([false, false]) // both taken: empty until the refill
    expect(props.restingGrenades()).toHaveLength(0)
    expect(shown(3600)).toEqual([true, true]) // the film's refill
    expect(shown(3652).filter(Boolean)).toHaveLength(1) // the first shot: gone at its detonation
    expect(shown(3663)).toEqual([false, false])
    // The warm-up shows them all again (it compiles what is visible); the next frame hides them.
    props.fillGrenades()
    expect(door.children.every((g) => g.visible)).toBe(true)
    expect(shown(3663)).toEqual([false, false])
  })

  it('raises the sockets of a dispenser with no pad when the film\'s grenades appear after the first frame', () => {
    // Matchmaking 205e48d5 (Recharge): no weapon pad joins dispenser 190, its film grenades are created
    // at frame 13; laid at frame 0, the held `fillopen` pose buried the sockets for the whole film.
    const { root, socket, clips } = socketLayer(new THREE.Vector3(...toThree(3.1, 5.2, 2.2)))
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.setGrenadeModels(() => new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)))
    props.attach(scene)
    props.fillGrenades()
    const g = (i: number, t0: number, t1: number) => ({ i, t0, t1, x: 3.1, y: 5.2, z: 2.2, r: 1, family: 'grenade_plasma', holder: 1399 })
    props.bindGrenadeItems([g(0, 13, 731), g(1, 4223, 4720)])
    props.update(0, 33)
    expect(socket.children.map((c) => c.visible)).toEqual([false])
    expect(socket.position.y).toBeCloseTo(0.0073) // empty: buried by the clip
    props.update(4700, 33)
    expect(socket.children.map((c) => c.visible)).toEqual([true])
    expect(socket.position.y).toBeCloseTo(0.3) // full: back at rest, the grenade above the body
    props.update(4800, 33)
    expect(socket.position.y).toBeCloseTo(0.0073)
  })

  it('keeps a dispenser no film grenade joins full for the whole film', () => {
    const sockets: Socket[] = [{ joint: 'door', translation: [0.07, 0, 0.2], rotation: [0, 0, 0, 1] }]
    const { root, door, clips } = grenadeLayer(new THREE.Vector3(...toThree(4.24, 39.03, 0.8)), sockets, 3)
    root.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.add(root)
    const props = new ForgeProps3d(root, clips)
    props.setGrenadeModels(() => new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)))
    props.attach(scene)
    props.bindGrenadeItems(deb8PlasmaGrenades()) // all on another dispenser
    props.update(3663, 33)
    expect(door.children.map((g) => g.visible)).toEqual([true])
  })
})
