// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The equipment layer draws each effect in use at the frames the document dates, and nothing
 * outside them: the thruster exhaust, the drop wall standing then dissolving, the shroud screen's
 * bubble and the grapple hook, counted as instances in the scene on a hand-built document. The
 * repulsor draws nothing (its use is an arm animation). In first person, no exhaust in the viewer's
 * face and the cable leaves the viewer's left hand.
 */
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { testReplayDoc } from '../test/testDoc'
import type { Action3dInputs } from './action3dInputs'
import type { ActionContext } from './actionScene3d'
import { AIDS3D_DEFAULT } from './aids3d'
import type { DropWall3d } from './dropWall3d'
import type { DropWallLook } from './dropWallMaterial3d'
import { Equipment3dLayer } from './equipment3d'
import { SENSOR_FIELD_OPACITY, SENSOR_PING_OPACITY, SENSOR_SPHERE_RADIUS_U } from './equipment3dShapes'

const doc = testReplayDoc({
  frameCount: 1000,
  frameIntervalMs: 100,
  // A life that runs along +Y over its first 20 s, then stands.
  tracks: [
    {
      slot: 3,
      team: 0,
      startFrame: 0,
      endFrame: 999,
      points: [
        { t: 0, x: 0, y: 0 },
        { t: 200, x: 0, y: 20 },
        { t: 999, x: 0, y: 20 },
      ],
    },
  ],
  abilityLabels: {
    '6': { fr: 'Répulseur', en: 'Repulsor', family: 'repulsor' },
    '8': { fr: 'Écran occultant', en: 'Shroud screen', family: 'shroud_screen' },
  },
  abilityImpulses: [{ t: 100, slot: 3, family: 'thruster' }],
  equipmentPlacements: [
    { family: 'wall', id: '0x528fce46', origin: 'deployed', owner: 3, t0: 300, t1: 301, x: 0, y: 20, z: 0, h: 90, lifeEnd: 340 },
  ],
  carriedEquipment: [
    { slot: 3, r: 6, t0: 0, uses: [500] },
    { slot: 3, r: 8, t0: 0, uses: [800], tracked: [{ t0: 800, land: 805, x: 0, y: 20, z: 0, effect: { t0: 806, t1: 880, x: 0, y: 20, z: 0.5 } }] },
  ],
  grappleLines: [{ slot: 3, t0: 700, t1: 720, ax: 5, ay: 25, az: 1 }],
})

/** Ink names only: the stub ink cache below resolves every one to the same three color. */
const inks = {
  grapple: 'ink-grapple',
  wall: 'ink-wall',
  rift: { rim: 'ink-rift-rim', core: 'ink-rift-core' },
  shroud: { core: 'ink-shroud-core', glow: 'ink-shroud-glow', cell: 'ink-shroud-cell' },
  fx: { core: 'ink-fx-core', tint: {} },
  floor: { edge: 'ink-floor-edge' },
}

/** The first-person viewer's left hand in the stub scene (three axes). */
const FP_HAND = new THREE.Vector3(100, 1, 100)

function layer(firstPerson = false, d = doc, ground: unknown = { floorY: () => 0 }): { layer: Equipment3dLayer; root: THREE.Group } {
  const root = new THREE.Group()
  const color = new THREE.Color(1, 0, 0)
  const inputs = { show: { placements: true }, aids: AIDS3D_DEFAULT, inks, colorOfSlot: () => 'ink-team' } as unknown as Action3dInputs
  const ctx = {
    doc: d,
    root,
    originAboveFloor: 0.3,
    ground,
    ink: { of: () => color },
    inputs: () => inputs,
    slotState: (slot: number) => (slot === 3 ? { x: 0, y: 20, z: 0.3, h: 90, p: 0, crouch: false, dropOeil: 0, slot } : null),
    firstPersonSlot: () => (firstPerson ? 3 : null),
    firstPersonLeftHand: (out: THREE.Vector3) => out.copy(FP_HAND),
  } as unknown as ActionContext
  return { layer: new Equipment3dLayer(ctx), root }
}

/**
 * The instances the layer has posed at the last update, all pools together, and the shown
 * bubbles (a bubble is a group of two faces: it counts once).
 */
function instances(root: THREE.Group): number {
  let n = 0
  root.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) n += o.count
  })
  const bubbles = new Set<THREE.Object3D>()
  root.traverseVisible((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) bubbles.add(o.parent === root || !o.parent ? o : o.parent)
  })
  return n + bubbles.size
}

/** A stand-in for the library's drop wall: one face with both UV sets, the shield's values at zero. */
function fakeWallLook(): DropWallLook {
  const g = new THREE.PlaneGeometry(1, 1)
  g.setAttribute('uv1', g.attributes.uv.clone())
  const mat = { bloc: '91625e05', model: 'attach-91625e05', material: '7f25ce10', shader: 'ba125350', additive: true, textures: {}, scalars: {}, colors: {}, anims: [] }
  return { mat, geometries: [g], textures: {}, black: new THREE.Texture() }
}

/** prepareWall gives the layer's wall the stand-in look, as `prepareEffects` does with the library's. */
function prepareWall(l: Equipment3dLayer): void {
  ;(l as unknown as { wall: DropWall3d }).wall.prepare(fakeWallLook())
}

/** The positions of the shown drop walls (three axes). */
function wallPositions(root: THREE.Group): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (const o of root.children) if (o instanceof THREE.Group && o.children.some((m) => m.visible)) out.push(o.position.clone())
  return out
}

/** The positions of every posed instance (three axes). */
function positions(root: THREE.Group): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  const m = new THREE.Matrix4()
  root.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh)) return
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m)
      out.push(new THREE.Vector3().setFromMatrixPosition(m))
    }
  })
  return out
}

describe('Equipment3dLayer — each effect at its dated frames', () => {
  const { layer: l, root } = layer()
  const at = (frame: number) => {
    l.update(frame)
    return instances(root)
  }

  it('draws nothing between the effects', () => {
    expect(at(50)).toBe(0)
    expect(at(400)).toBe(0)
  })

  it('the thruster: no estimated exhaust; only the game\'s own push effect (thrusterEvade), absent without the weapon library', () => {
    expect(at(102)).toBe(0)
    expect(at(106)).toBe(0)
  })

  it('the drop wall: nothing drawn without the weapon library\'s own model and shield (never a guessed look)', () => {
    expect(at(320)).toBe(0)
  })

  it('the repulsor: nothing in the world at its activation', () => {
    expect(at(502)).toBe(0)
  })

  it('the shroud screen: nothing drawn without the weapon library\'s own material (never a guessed look)', () => {
    // The ctx stub below carries no `weaponLibrary`, so the real game material never loads; the
    // shader port (shroud3d.ts) draws nothing rather than falling back to an invented look. This
    // is the same gate shieldGenerator3d's assets use (ShieldHitAssets) once the library is known.
    expect(at(805)).toBe(0)
    expect(at(850)).toBe(0)
    expect(at(881)).toBe(0)
  })

  it('the grapple: the wire and the hook, during the pull', () => {
    expect(at(699)).toBe(0)
    expect(at(710)).toBe(2)
    expect(at(721)).toBe(0)
  })

  it('seeking back gives the same picture', () => {
    const forward = at(320)
    at(710)
    expect(at(320)).toBe(forward)
  })
})

describe('Equipment3dLayer — the drop wall drawn from the library\'s model', () => {
  const { layer: l, root } = layer()
  prepareWall(l)
  const at = (frame: number) => {
    l.update(frame)
    return wallPositions(root).length
  }

  it('stands from its deployment, dissolves after its end, then is gone', () => {
    expect(at(299)).toBe(0)
    expect(at(320)).toBe(1)
    expect(at(341.5)).toBe(1)
    expect(at(344)).toBe(0)
  })
})

describe('Equipment3dLayer — in the carrier\'s own first-person view', () => {
  const { layer: l, root } = layer(true)
  const at = (frame: number) => {
    l.update(frame)
    return instances(root)
  }

  it('draws no thruster exhaust in the viewer\'s face', () => {
    expect(at(102)).toBe(0)
  })

  it('the cable leaves the viewer\'s left hand', () => {
    at(715)
    // The wire is one segment posed at its middle; attached, it runs from the hand to the anchor.
    const anchor = new THREE.Vector3(5, 1, -25)
    const mid = FP_HAND.clone().add(anchor).multiplyScalar(0.5)
    expect(positions(root).some((p) => p.distanceTo(mid) < 1e-6)).toBe(true)
  })
})

/** A Forge map's ground: no floor until the variant layer's surfaces arrive (`Ground.setPickables`). */
function lateGround(floor: number) {
  const g = { version: 0, floorY: (): number | null => (g.version > 0 ? floor : null) }
  return g
}

describe('Equipment3dLayer — the floor read again once the map layer arrives', () => {
  const wallDoc = testReplayDoc({
    frameCount: 100,
    frameIntervalMs: 100,
    tracks: [{ slot: 3, team: 0, startFrame: 0, endFrame: 99, points: [{ t: 0, x: 0, y: 0 }, { t: 99, x: 0, y: 0 }] }],
    // The panel object's origin, as Outlook publishes it: ~0.57 u over the floor.
    equipmentPlacements: [{ family: 'wall', id: '0x686b40c9', origin: 'deployed', owner: 3, t0: 10, t1: 11, x: 0, y: 1, z: 97.79, h: 90, lifeEnd: 60 }],
  })

  it('stands the drop wall on the floor under it, not on its published height, when the floor comes late', () => {
    const ground = lateGround(97.22)
    const { layer: l, root } = layer(false, wallDoc, ground)
    prepareWall(l)
    l.update(30)
    // Before the layer: no floor anywhere, the wall stands where the film puts its object.
    expect(wallPositions(root).map((p) => p.y)).toEqual([expect.closeTo(97.79)])
    ground.version = 1
    l.update(30)
    expect(wallPositions(root).map((p) => p.y)).toEqual([expect.closeTo(97.22)])
  })
})

describe('Equipment3dLayer — the translocator anchor stands on its carrier\'s feet', () => {
  // An exchange at frame 10: the anchor moves to the departure point, whose published height (fz) is
  // the player's origin, `originAboveFloor` (0.3 here) above his feet.
  const jumpDoc = testReplayDoc({
    frameCount: 100,
    frameIntervalMs: 100,
    tracks: [{ slot: 3, team: 0, startFrame: 0, endFrame: 99, points: [{ t: 0, x: 0, y: 0 }, { t: 99, x: 0, y: 0 }] }],
    abilityLabels: { '9': { fr: 'Translocateur', en: 'Quantum Translocator', family: 'translocator' } },
    translocations: [{ t: 10, slot: 3, fx: 4, fy: 5, fz: 2.3, tx: 0, ty: 0, tz: 1.3 }],
  })

  function riftYs(ground: unknown): number[] {
    const root = new THREE.Group()
    const color = new THREE.Color(1, 0, 0)
    const inputs = { show: { placements: true }, aids: { ...AIDS3D_DEFAULT, placementShapes: true }, inks, colorOfSlot: () => 'ink-team' } as unknown as Action3dInputs
    const ctx = {
      doc: jumpDoc, root, originAboveFloor: 0.3, ground, ink: { of: () => color }, inputs: () => inputs,
      slotState: () => null, firstPersonSlot: () => null, firstPersonLeftHand: (out: THREE.Vector3) => out,
    } as unknown as ActionContext
    const l = new Equipment3dLayer(ctx)
    l.update(20)
    return positions(root).map((p) => p.y)
  }

  // The rift shape's lowest instance stands a fixed lift over the station's point: measured on a
  // known floor, then compared.
  const onFloor = (floor: number) => Math.min(...riftYs({ version: 0, floorY: () => floor }))

  it('without a floor under the departure point, on the published height lowered to the feet (not 0.3 u above them)', () => {
    const ys = riftYs({ version: 0, floorY: () => null })
    expect(ys.length).toBeGreaterThan(0)
    expect(Math.min(...ys)).toBeCloseTo(onFloor(2.0))
  })

  it('with a floor under it, on that floor', () => {
    expect(onFloor(1.9) - onFloor(2.0)).toBeCloseTo(-0.1)
  })
})

describe('Equipment3dLayer — the threat sensor: a full, faint sphere of its official range', () => {
  const sensorDoc = testReplayDoc({
    frameCount: 400,
    frameIntervalMs: 100,
    tracks: [{ slot: 3, team: 0, startFrame: 0, endFrame: 399, points: [{ t: 0, x: 0, y: 0 }, { t: 399, x: 0, y: 0 }] }],
    abilityLabels: { '7': { fr: 'Capteur de menace', en: 'Threat Sensor', family: 'sensor' } },
    carriedEquipment: [{ slot: 3, r: 7, t0: 0, uses: [100], tracked: [{ t0: 100, land: 102, x: 4, y: 5, z: 1.5 }] }],
  })
  const { layer: l, root } = layer(false, sensorDoc)
  const spheres = () => {
    const out: { center: THREE.Vector3; radius: number; alpha: number }[] = []
    const m = new THREE.Matrix4()
    root.traverse((o) => {
      if (!(o instanceof THREE.InstancedMesh) || !o.geometry.getAttribute('instanceAlpha')) return
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m)
        const s = new THREE.Vector3().setFromMatrixScale(m)
        out.push({ center: new THREE.Vector3().setFromMatrixPosition(m), radius: s.x, alpha: o.geometry.getAttribute('instanceAlpha').getX(i) })
      }
      // A sphere, not a dome: the geometry closes under its equator.
      o.geometry.computeBoundingBox()
      expect(o.geometry.boundingBox?.min.y).toBeCloseTo(-1)
    })
    return out
  }

  it('between pings: one sphere at 4.25 u around the device (its published position), very light', () => {
    l.update(102 + 10)
    const s = spheres()
    expect(s).toHaveLength(1)
    expect(s[0].radius).toBeCloseTo(SENSOR_SPHERE_RADIUS_U)
    expect(SENSOR_SPHERE_RADIUS_U).toBe(4.25)
    expect(s[0].center.toArray()).toEqual([4, 1.5, -5])
    expect(s[0].alpha).toBeCloseTo(SENSOR_FIELD_OPACITY)
    expect(SENSOR_FIELD_OPACITY).toBeLessThanOrEqual(0.06)
  })

  it('at a ping: a second, brighter shell opens inside it and fades', () => {
    l.update(102 + 1)
    const s = spheres()
    expect(s).toHaveLength(2)
    const shell = s.find((x) => x.radius < SENSOR_SPHERE_RADIUS_U)
    expect(shell).toBeDefined()
    expect(shell!.alpha).toBeGreaterThan(SENSOR_FIELD_OPACITY)
    expect(shell!.alpha).toBeLessThanOrEqual(SENSOR_PING_OPACITY)
  })

  it('no half dome is drawn for it', () => {
    l.update(102 + 10)
    let domes = 0
    root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh && o.geometry instanceof THREE.SphereGeometry && o.geometry.parameters.thetaLength < Math.PI) domes += o.count
    })
    expect(domes).toBe(0)
  })
})
