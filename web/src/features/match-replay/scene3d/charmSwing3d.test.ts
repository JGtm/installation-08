// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import {
  CHARM_HINGE_MAX_DEG, CHARM_HINGE_MIN_DEG, CHARM_PLANE_LIMIT_DEG, CharmPendulum, charmSwingReadout, HALO_GRAVITY, MOTOR,
  PHYSICS_DT, PLANE, STILL_DRIVE, stepCharmSwings, swingCharm, charmHullOf, hullDepth,
} from './charmSwing3d'
import type { CharmCollision } from './weaponCharm3d'

const DEG = Math.PI / 180

/** release: let one swing go from 30 degrees under a still weapon for `seconds`, ticking at the world step. */
function release(which: 'hinge' | 'plane', seconds = 8) {
  const p = new CharmPendulum()
  // The doc's B law hangs at the motor's rest: gravity along B's center of mass at rest (link frame, Halo axes).
  const l = Math.hypot(-0.0025856355, -0.013588373)
  const drive = which === 'hinge' ? STILL_DRIVE : { ...STILL_DRIVE, gx: (HALO_GRAVITY * -0.0025856355) / l, gz: (HALO_GRAVITY * -0.013588373) / l }
  if (which === 'hinge') p.reset(30 * DEG, 0)
  else p.reset(0, 30 * DEG)
  let peak = 0
  let settledAt = 0
  const crossings: number[] = []
  let prev = 30 * DEG
  for (let i = 1; i <= seconds / PHYSICS_DT; i++) {
    p.tick(drive)
    const t = i * PHYSICS_DT
    const angle = which === 'hinge' ? p.hinge : p.plane
    const speed = which === 'hinge' ? p.hingeSpeed : p.planeSpeed
    peak = Math.max(peak, Math.abs(speed))
    if (Math.sign(angle) !== Math.sign(prev)) crossings.push(Math.round(t * 1000) / 1000)
    if (Math.abs(angle) > 1 * DEG || Math.abs(speed) > 0.05) settledAt = t
    prev = angle
  }
  const halfPeriod = (crossings[3] - crossings[0]) / 3
  return { peakDegS: Math.round(peak / DEG), halfPeriod: Math.round(halfPeriod * 1000) / 1000, settledAt: Math.round(settledAt * 100) / 100, crossings: crossings.slice(0, 5) }
}

describe('charm swings (phmo-physics.md section 8)', () => {
  it('A, the two-body chain on the hinge: half-period 0.335 s, about 258 deg/s from 30 degrees, rings about 5 s', () => {
    const r = release('hinge')
    console.log(`charm A release: ${JSON.stringify(r)}`)
    expect(r.peakDegS).toBeGreaterThan(245)
    expect(r.peakDegS).toBeLessThan(270)
    expect(r.halfPeriod).toBeGreaterThan(0.32)
    expect(r.halfPeriod).toBeLessThan(0.35)
    expect(r.settledAt).toBeGreaterThan(3.5)
    expect(r.settledAt).toBeLessThan(7)
  })

  it('B, across the plane: period 0.526 s, about 325 deg/s from 30 degrees, rings about 5 s', () => {
    expect(2 * Math.PI * Math.sqrt(PLANE.inertia / (PLANE.lever * HALO_GRAVITY + MOTOR.k))).toBeCloseTo(0.526, 2)
    const r = release('plane')
    console.log(`charm B release: ${JSON.stringify(r)}`)
    expect(r.peakDegS).toBeGreaterThan(305)
    expect(r.peakDegS).toBeLessThan(345)
    expect(r.halfPeriod).toBeGreaterThan(0.25)
    expect(r.halfPeriod).toBeLessThan(0.28)
    expect(r.settledAt).toBeGreaterThan(3.5)
    expect(r.settledAt).toBeLessThan(7)
  })

  it('settles near rest under a still weapon', () => {
    const p = new CharmPendulum()
    for (let i = 0; i < 75 * 20; i++) p.step(1 / 75, STILL_DRIVE)
    expect(Math.abs(p.hinge)).toBeLessThan(1 * DEG)
    // The charm's center of mass sits off its pivot's down axis: the spring holds it a few degrees off.
    expect(Math.abs(p.plane)).toBeLessThan(10 * DEG)
    expect(Math.abs(p.planeSpeed)).toBeLessThan(0.01)
  })
  it('turns the drawn charm mesh on film time, and holds it while the film is paused', () => {
    const scene = new THREE.Scene()
    const weapon = new THREE.Group()
    scene.add(weapon)
    const copy = new THREE.Group()
    copy.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()))
    // The marker frame turns the charm's down axis to the horizontal (-Y to +Z): it falls toward
    // world down, 90 degrees about the hinge toward its "up", inside its -70..110.
    copy.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
    weapon.add(copy)
    swingCharm(copy)
    stepCharmSwings(100)
    for (let i = 1; i <= 600; i++) {
      weapon.position.x = 0.05 * Math.sin(i / 20)
      weapon.rotation.y = 0.3 * Math.sin(i / 30)
      stepCharmSwings(100 + i / 60)
    }
    weapon.position.x = 0
    weapon.rotation.y = 0
    for (let i = 601; i <= 1800; i++) stepCharmSwings(100 + i / 60)
    expect(charmSwingReadout.active).toBe(1)
    expect(Math.abs(charmSwingReadout.hingeDeg - 90)).toBeLessThan(4)
    expect(charmSwingReadout.peakAngleDeg).toBeGreaterThan(60)
    // Paused: the same film time steps nothing.
    const steps = charmSwingReadout.steps
    const q = copy.quaternion.clone()
    weapon.position.x = 0.03
    stepCharmSwings(100 + 1800 / 60)
    expect(charmSwingReadout.steps).toBe(steps)
    expect(copy.quaternion.angleTo(q)).toBeLessThan(1e-9)
    copy.removeFromParent()
    stepCharmSwings(200)
  })

  it('sways within its limits at hundreds of deg/s at most under a first-person weapon posed at 30 Hz and drawn at 75 fps', () => {
    const run = (held: boolean) => {
      const scene = new THREE.Scene()
      const camera = new THREE.Group()
      scene.add(camera)
      const weapon = new THREE.Group()
      weapon.position.set(0.08, -0.06, -0.15)
      camera.add(weapon)
      const copy = new THREE.Group()
      copy.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()))
      // The BR75's (2b1824d5) first-person charm marker frame (data\first-person\index.json).
      copy.position.set(0.0666, 0.0322, -0.0097)
      copy.quaternion.set(0.28428563, 0.6474424, 0.2842856, 0.64744234).normalize()
      weapon.add(copy)
      swingCharm(copy)
      const t0 = 1000 + (held ? 7 : 19)
      let speed = 0
      const link = [Infinity, -Infinity]
      const hinge = [Infinity, -Infinity]
      const plane = [Infinity, -Infinity]
      for (let i = 0; i <= 75 * 8; i++) {
        const t = i / 75
        // A run at 2.3 u/s with a 2 Hz step bob, turning +-0.8 rad at 0.5 Hz; the pose held at its 30 Hz sample or interpolated.
        const ts = held ? Math.floor(t * 30) / 30 : t
        camera.position.set(2.3 * ts, 0.01 * Math.sin(2 * Math.PI * 2 * ts), 0)
        camera.rotation.set(0, 0.8 * Math.sin(2 * Math.PI * 0.5 * ts), 0)
        stepCharmSwings(t0 + t, 1 / 30)
        if (t < 1) continue
        speed = Math.max(speed, charmSwingReadout.speedDegS)
        link[0] = Math.min(link[0], charmSwingReadout.linkDeg)
        link[1] = Math.max(link[1], charmSwingReadout.linkDeg)
        hinge[0] = Math.min(hinge[0], charmSwingReadout.hingeDeg)
        hinge[1] = Math.max(hinge[1], charmSwingReadout.hingeDeg)
        plane[0] = Math.min(plane[0], charmSwingReadout.planeDeg)
        plane[1] = Math.max(plane[1], charmSwingReadout.planeDeg)
      }
      copy.removeFromParent()
      const r = (x: number) => Math.round(x * 10) / 10
      return { speedDegS: r(speed), linkDeg: link.map(r), hingeDeg: hinge.map(r), planeDeg: plane.map(r) }
    }
    const held = run(true)
    const smooth = run(false)
    console.log(`charm sway, 30 Hz pose at 75 fps: held ${JSON.stringify(held)}, interpolated ${JSON.stringify(smooth)}`)
    // The drawn pose is interpolated (the film frame is fractional, tracks3d pointStateAt); the held run is the worst case, reported only.
    for (const r of [held, smooth]) {
      expect(r.linkDeg[0]).toBeGreaterThanOrEqual(CHARM_HINGE_MIN_DEG - 1e-6)
      expect(r.linkDeg[1]).toBeLessThanOrEqual(CHARM_HINGE_MAX_DEG + 1e-6)
      expect(Math.max(-r.planeDeg[0], r.planeDeg[1])).toBeLessThanOrEqual(CHARM_PLANE_LIMIT_DEG + 1e-6)
    }
    expect(smooth.speedDegS).toBeLessThan(1000)
    // The charm itself turns on the ragdoll's +-180 cone about the link: interpolated, it stays near it.
    expect(smooth.hingeDeg[0]).toBeGreaterThan(-90)
    expect(smooth.hingeDeg[1]).toBeLessThan(90)
  })

  it('turns a skinned charm by its bones, falls to world down under a scaled parent, and holds at bind with __it3dCharmHold', () => {
    const scene = new THREE.Scene()
    // The first-person holder's scale (s, s, 1), with a turn under it (firstPersonArms3d place).
    const holder = new THREE.Group()
    holder.scale.set(0.6, 0.6, 1)
    scene.add(holder)
    const support = new THREE.Group()
    support.rotation.set(0.4, 0.7, 0.2)
    holder.add(support)
    const copy = new THREE.Group()
    const root = new THREE.Bone(), link = new THREE.Bone(), charm = new THREE.Bone()
    root.add(link)
    link.add(charm)
    charm.position.set(0, -0.0057, 0)
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
    mesh.add(root)
    mesh.bind(new THREE.Skeleton([root, link, charm]))
    copy.add(mesh)
    support.add(copy)
    swingCharm(copy)
    for (let i = 0; i <= 60 * 30; i++) stepCharmSwings(5000 + i / 60)
    // The charm's down axis (GLB -y through link then charm) points at world down at rest.
    scene.updateMatrixWorld(true)
    const q = new THREE.Quaternion()
    charm.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3())
    const down = new THREE.Vector3(0, -1, 0)
    const m = new THREE.Matrix3().setFromMatrix4(charm.matrixWorld)
    const drawnDown = new THREE.Vector3(0, -1, 0).applyMatrix3(m).normalize()
    console.log(`charm bones at rest: link ${charmSwingReadout.linkDeg.toFixed(1)}, hinge ${charmSwingReadout.hingeDeg.toFixed(1)}, plane ${charmSwingReadout.planeDeg.toFixed(1)}, drawn down off world down ${(drawnDown.angleTo(down) / DEG).toFixed(1)} deg`)
    expect(link.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.01)
    expect(copy.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-9)
    // Held: both bones back at bind.
    ;(window as unknown as { __it3dCharmHold?: boolean }).__it3dCharmHold = true
    stepCharmSwings(5000 + 1801 / 60)
    expect(link.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-9)
    expect(charm.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-9)
    ;(window as unknown as { __it3dCharmHold?: boolean }).__it3dCharmHold = false
    copy.removeFromParent()
    stepCharmSwings(9000)
  })
})
/** The War Hero phmo 60512f87's gun proxy hull planes (libtool phmo 60512f87, body [3], Halo axes, marker frame). */
const WAR_HERO_PLANES: [number, number, number, number][] = [
  [-0.6225, 0.7712, 0.1333, -0.1419], [-0.9438, 0.1416, -0.2985, -0.1258], [0.7148, 0.0011, -0.6993, 0.012],
  [0.2727, -0.9243, -0.2668, -0.0365], [-0.2777, 0.9214, 0.2718, -0.1125], [-0.2777, -0.9214, 0.2717, -0.1125],
  [-0.1053, -0.7076, 0.6987, -0.1428], [-0.1208, 0.7332, 0.6692, -0.1416], [0.2728, 0.9243, -0.2669, -0.0365],
  [0.9043, 0.1601, 0.3958, -0.0415], [0.9042, -0.1553, 0.3978, -0.0413], [0.2577, 0.14, 0.956, -0.1203],
  [0.2586, -0.1359, 0.9564, -0.1199], [-0.6517, -0.7492, 0.1184, -0.1435], [-0.9442, -0.1378, -0.2993, -0.1255],
  [-0.3779, -0.1555, -0.9127, -0.0482], [-0.3762, 0.1597, -0.9127, -0.0483],
]

/** The War Hero's collision as the weapons build exports it (GLB axes: (x, y, z) Halo -> (x, z, -y)). */
function warHeroCollision(pair = true): CharmCollision {
  return {
    hullNode: 0, hullRadius: 0.0072589, sphereNode: 2, sphereRadius: 0.008, pair,
    planes: WAR_HERO_PLANES.map(([x, y, z, d]) => [x, z, -y, d] as [number, number, number, number]),
    sphereCenter: [-0.0025856, -0.0085865, -0.0001577],
  }
}

describe('charm collision with its phmo hull', () => {
  const hull = charmHullOf(warHeroCollision())!
  const depth: [number, number] = [0, 0]
  const center: [number, number, number] = [0, 0, 0]
  const run = (p: CharmPendulum, drive: typeof STILL_DRIVE, seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) {
      p.step(PHYSICS_DT, drive)
      each?.()
    }
  }

  it('reads the export back into Halo axes, and only with the pair', () => {
    expect(hull.planes.length).toBe(17 * 4)
    expect(hull.planes[8]).toBeCloseTo(0.7148, 6)
    expect(hull.planes[9]).toBeCloseTo(0.0011, 6)
    expect(hull.planes[10]).toBeCloseTo(-0.6993, 6)
    expect(hull.radius).toBeCloseTo(0.0152589, 7)
    expect(hull.center[2]).toBeCloseTo(-0.0085865, 7)
    expect(charmHullOf(warHeroCollision(false))).toBeNull()
  })

  it('a charm hanging under gravity into the hull comes to rest outside it', () => {
    // The weapon tilted so gravity points into the gun (Halo -x, +z: toward the hull from the marker).
    const g = HALO_GRAVITY / Math.SQRT2
    const into = { ...STILL_DRIVE, gx: -g, gy: 0, gz: g }
    const free = new CharmPendulum()
    free.reset()
    run(free, into, 6)
    free.sphereCenter(hull, center)
    hullDepth(hull, center[0], center[1], center[2], depth)
    // Without the hull the sphere sinks into it.
    expect(depth[0]).toBeLessThan(hull.radius - 0.001)

    const p = new CharmPendulum()
    p.hull = hull
    p.reset()
    let worst = Infinity
    run(p, into, 6, () => {
      p.sphereCenter(hull, center)
      hullDepth(hull, center[0], center[1], center[2], depth)
      worst = Math.min(worst, depth[0])
    })
    expect(worst).toBeGreaterThan(hull.radius - 0.0005)
    // At rest: barely moving.
    expect(Math.abs(p.hingeSpeed) + Math.abs(p.planeSpeed)).toBeLessThan(0.05)
  })

  it('a charm swinging away from the hull is unaffected', () => {
    const a = new CharmPendulum()
    const b = new CharmPendulum()
    b.hull = hull
    a.reset(30 * DEG, 0)
    b.reset(30 * DEG, 0)
    run(a, STILL_DRIVE, 3)
    run(b, STILL_DRIVE, 3)
    expect(b.hinge).toBe(a.hinge)
    expect(b.link).toBe(a.link)
    expect(b.plane).toBe(a.plane)
  })
})