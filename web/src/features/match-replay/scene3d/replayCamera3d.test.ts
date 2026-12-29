// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** replayCamera3d.test.ts — checks the tracked states and the height measured on the floor. */
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { gotoFramePose, measureOriginAboveFloor, MeshBroadphase, movingMesh, raycasterFloorCast, ReplayCamera3d } from './replayCamera3d'
import { SurfaceCaster } from './surfaceCaster3d'
import { MAP_CUT_REST, MapCut3d } from './mapCut3d'
import type { CameraScript } from './cameraScript3d'
import type { DeathCause } from './deathCamera3d'
import type { BodyMarker } from './heldEquipment3d'
import type { Tracks3d } from './tracks3d'
import type { CameraMode3d } from './replayScene3d'

describe('ReplayCamera3d', () => {
  it('pulls the camera behind an occupied vehicle even in first-person mode', () => {
    const point = { x: 0, y: 0, z: 0, h: 0, p: 0, crouch: false, slot: 1 }
    const tracks = { sample: () => point } as unknown as Tracks3d
    const camera = new THREE.PerspectiveCamera()
    const action = { riderAt: () => new THREE.Vector3(0, 0, 0), riderHeadingAt: () => 0 }
    const placement = new ReplayCamera3d({ tracks, povXuid: 'A', mode: 'fp', action: action as never, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.placeCamera(10)
    expect(camera.position.x).toBeLessThan(-0.5)
  })
  it('picks the current life, the last life, or the first spawn', () => {
    const point = { x: 0, y: 0, z: 1, h: 0, p: 0, crouch: false, slot: 1 }
    const tracks = {
      sample: (_xuid: string, frame: number) => frame === 2 ? point : null,
      lastLifeBefore: (_xuid: string, frame: number) => frame > 2 ? point : null,
      firstLifeAfter: () => point,
    } as unknown as Tracks3d
    const placement = new ReplayCamera3d({ tracks, povXuid: 'A', mode: 'fp', action: null, originAboveFloor: 0, camera: new THREE.PerspectiveCamera(), subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    expect(placement.povState(1)).toEqual({ state: point, status: 'unspawned' })
    expect(placement.povState(2)).toEqual({ state: point, status: 'alive' })
    expect(placement.povState(3)).toEqual({ state: point, status: 'dead' })
  })

  it('measures the median of the heights over the given surfaces', () => {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
    floor.rotation.x = -Math.PI / 2
    floor.updateMatrixWorld()
    const points = [0.5, 1, 1.5].map((z) => ({ x: 0, y: 0, z }))
    expect(measureOriginAboveFloor(points, raycasterFloorCast([floor], new THREE.Raycaster()))).toBeCloseTo(1)
    expect(measureOriginAboveFloor(points, raycasterFloorCast([], new THREE.Raycaster()))).toBe(0)
  })

  it('lands on the layer floor, not the canvas ground beneath it', () => {
    // A Forge map: the canvas ground (the map) is far under the spawn (beyond the 2u reach), and
    // the layer carries the real floor the players stand on. Measuring the map alone would drop
    // them to nothing (the ground is out of reach) or, when the ground is within reach, to it;
    // the layer floor must win as the nearest surface.
    const canvasGround = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
    canvasGround.rotation.x = -Math.PI / 2
    canvasGround.position.y = -0.98 // 1.48u below the spawn (origin at three y 0.5), within the ray's 2u reach
    canvasGround.updateMatrixWorld()
    const layerFloor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
    layerFloor.rotation.x = -Math.PI / 2
    layerFloor.position.y = 0.43 // 0.07u below the spawn: the floor the players actually stand on
    layerFloor.updateMatrixWorld()
    const points = [{ x: 0, y: 0, z: 0.5 }]
    // Map alone: the ray reaches the canvas ground and reports a 1.48u drop (the bug).
    expect(measureOriginAboveFloor(points, raycasterFloorCast([canvasGround], new THREE.Raycaster()))).toBeCloseTo(1.48)
    // Map plus layer: the nearest surface is the layer floor, a 0.07u drop.
    expect(measureOriginAboveFloor(points, raycasterFloorCast([canvasGround, layerFloor], new THREE.Raycaster()))).toBeCloseTo(0.07)
    // The scene measures through the surface caster's sight cast (`ReplayScene3d.floorCast`): the same drops.
    const down = new THREE.Vector3(0, -1, 0)
    const casterCast = (meshes: THREE.Mesh[]) => {
      const caster = new SurfaceCaster(meshes, 0)
      return (from: THREE.Vector3, length: number) => caster.cast(from, down, length, true)?.point.y ?? null
    }
    expect(measureOriginAboveFloor(points, casterCast([canvasGround]))).toBeCloseTo(1.48)
    expect(measureOriginAboveFloor(points, casterCast([canvasGround, layerFloor]))).toBeCloseTo(0.07)
  })

  it('a set script drives the free camera', () => {
    // A two-key world script in GAME coordinates (z up): the first key at [0,0,5] looking at the
    // origin is the pose at script time 0 (in three axes the eye is [0,5,0], looking straight down).
    const script: CameraScript = {
      version: 1,
      matchId: 'm',
      name: 's',
      keys: [
        { t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [0, 0, 0] } },
        { t: 100, ease: 'cut', pos: { at: 'world', point: [10, 0, 5] }, look: { at: 'world', point: [10, 0, 0] } },
      ],
    }
    const point = { x: 0, y: 0, z: 0, h: 0, p: 0, crouch: false, slot: 1 }
    const tracks = { sample: () => point, lastLifeBefore: () => null, firstLifeAfter: () => null } as unknown as Tracks3d
    const camera = new THREE.PerspectiveCamera()
    const placement = new ReplayCamera3d({ tracks, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.setScript(script)
    placement.setScriptTime(0)
    expect(placement.scripted()).toBe(true)
    expect(placement.placeCamera(10)).toBe('alive') // the pov status, unchanged
    expect(camera.position.x).toBeCloseTo(0)
    expect(camera.position.y).toBeCloseTo(5)
    expect(camera.position.z).toBeCloseTo(0)
    const direction = camera.getWorldDirection(new THREE.Vector3())
    expect(direction.x).toBeCloseTo(0)
    expect(direction.y).toBeCloseTo(-1)
    expect(direction.z).toBeCloseTo(0)
    expect(placement.lastScriptPose?.target[0]).toBeCloseTo(0)
    expect(placement.lastScriptPose?.target[1]).toBeCloseTo(0)
    expect(placement.lastScriptPose?.target[2]).toBeCloseTo(0)
  })

  it('a rolled key turns the frame clockwise', () => {
    const script: CameraScript = {
      version: 1,
      matchId: 'm',
      name: 's',
      keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [0, 0, 0] }, roll: 90 }],
    }
    const camera = new THREE.PerspectiveCamera()
    const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.setScript(script)
    placement.setScriptTime(0)
    placement.placeCamera(10)
    // The camera's local up axis, in world axes, has been turned a quarter turn around its view direction.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
    expect(up.x).toBeCloseTo(1)
    expect(up.y).toBeCloseTo(0)
    expect(up.z).toBeCloseTo(0)
  })

  it('a set script never moves a tracked camera', () => {
    const point = { x: 0, y: 0, z: 0, h: 0, p: 0, crouch: false, dropOeil: 0, slot: 1 }
    const tracks = { sample: () => point, lastLifeBefore: () => null, firstLifeAfter: () => null } as unknown as Tracks3d
    const camera = new THREE.PerspectiveCamera()
    const placement = new ReplayCamera3d({ tracks, povXuid: 'A', mode: 'tp', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.setScript({ version: 1, matchId: 'm', name: 's', keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [0, 0, 0] } }] })
    expect(placement.scripted()).toBe(false)
    placement.placeCamera(10)
    expect(placement.lastScriptPose).toBeNull()
    expect(camera.position.y).toBeCloseTo(0.82) // the third-person camera above the eye, not the script's key
  })

  it('exposes the active script and the set time', () => {
    const script: CameraScript = {
      version: 1,
      matchId: 'm',
      name: 's',
      keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [0, 0, 0] } }],
    }
    const camera = new THREE.PerspectiveCamera()
    const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    expect(placement.activeScript()).toBeNull()
    expect(placement.scriptTime()).toBe(0)
    placement.setScript(script)
    placement.setScriptTime(1234)
    expect(placement.activeScript()).toBe(script)
    expect(placement.scriptTime()).toBe(1234)
    // A script never drives a tracked camera, so it is not active there.
    const tracked = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'tp', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    tracked.setScript(script)
    expect(tracked.activeScript()).toBeNull()
    tracked.povSegment = { xuid: 'A', mode: 'fp' }
    expect(tracked.activeScript()).toBe(script)
    tracked.setScript(null)
    expect(tracked.povSegment).toBeNull()
    placement.setScript(null)
    expect(placement.activeScript()).toBeNull()
  })

  it('keeps a script active in a first-person POV segment', () => {
    const script: CameraScript = { version: 2, matchId: 'm', name: 's', keys: [] }
    const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'fp', action: null, originAboveFloor: 0, camera: new THREE.PerspectiveCamera(), subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.setScript(script)
    expect(placement.activeScript()).toBeNull()
    placement.povSegment = { xuid: 'A', mode: 'fp' }
    expect(placement.activeScript()).toBe(script)
    placement.setScript(null)
    expect(placement.povSegment).toBeNull()
  })

  it('reports the script pose lens each placement, and none without one', () => {
    const lenses: unknown[] = []
    const camera = new THREE.PerspectiveCamera()
    const state = { tracks: null, povXuid: 'A', mode: 'free' as const, action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster(), setLens: (l: unknown) => lenses.push(l) }
    const placement = new ReplayCamera3d(state)
    const base = { version: 1 as const, matchId: 'm', name: 's' }
    placement.setScript({ ...base, keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 0] }, look: { at: 'world', point: [4, 0, 0] }, aperture: 1.4 }] })
    placement.placeCamera(0)
    expect(lenses.at(-1)).toEqual({ focusDistance: 4, aperture: 1.4 })
    placement.setScript({ ...base, keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 0] }, look: { at: 'world', point: [4, 0, 0] } }] })
    placement.placeCamera(0)
    expect(lenses.at(-1)).toBeNull() // a script without an aperture has no depth of field
    placement.setScript({ ...base, keys: [] })
    placement.placeCamera(0)
    expect(lenses.at(-1)).toBeNull() // a keyless script places nothing
    placement.setScript({ ...base, keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 0] }, look: { at: 'world', point: [4, 0, 0] }, aperture: 2 }] })
    placement.placeCamera(0)
    expect(lenses.at(-1)).toEqual({ focusDistance: 4, aperture: 2 })
    placement.setScript(null)
    expect(lenses.at(-1)).toBeNull() // stopping the script clears the lens at once
    const tracked = new ReplayCamera3d({ ...state, mode: 'tp' })
    tracked.setScript({ ...base, keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 0] }, look: { at: 'world', point: [4, 0, 0] }, aperture: 2 }] })
    lenses.push('marker')
    tracked.placeCamera(0)
    expect(lenses.at(-1)).toBeNull() // a tracked camera has no lens
  })

  it('a shake turns the camera after its `at`, and leaves it exactly as before it', () => {
    const keys: CameraScript['keys'] = [{ t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [10, 0, 5] } }]
    const pose = (shakes: CameraScript['shakes'], sMs: number) => {
      const camera = new THREE.PerspectiveCamera()
      const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
      placement.setScript({ version: 1, matchId: 'm', name: 's', keys, ...(shakes ? { shakes } : {}) })
      placement.setScriptTime(sMs)
      placement.placeCamera(0)
      return camera
    }
    const shakes = [{ at: 1000, amp: 4, decay: 300 }]
    const still = pose(undefined, 1040)
    expect(pose(shakes, 500).quaternion.toArray()).toEqual(still.quaternion.toArray()) // before `at`: untouched
    const shaken = pose(shakes, 1040)
    const angle = (shaken.quaternion.angleTo(still.quaternion) * 180) / Math.PI
    expect(angle).toBeGreaterThan(0.1)
    expect(angle).toBeLessThanOrEqual(4 * Math.SQRT2 + 1e-6)
    expect(shaken.position.toArray()).toEqual(still.position.toArray()) // a shake turns the camera, it does not move it
    expect(pose(shakes, 1040).quaternion.toArray()).toEqual(shaken.quaternion.toArray()) // deterministic
  })

  it("a script's near cuts the map only: the camera's near plane never moves", () => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 700)
    const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    const base = { version: 1 as const, matchId: 'm', name: 's' }
    const k = (t: number, near?: number, ease?: 'cut') => ({ t, pos: { at: 'world' as const, point: [0, 0, 5] as [number, number, number] }, look: { at: 'world' as const, point: [10, 0, 5] as [number, number, number] }, ...(near === undefined ? {} : { near }), ...(ease ? { ease } : {}) })
    const ownProjection = camera.projectionMatrix.clone()
    const cut = new MapCut3d()
    const unchanged = () => {
      expect(camera.near).toBe(0.02)
      expect(camera.far).toBe(700)
      expect(camera.projectionMatrix.equals(ownProjection)).toBe(true)
    }

    // No near on any key: nothing is cut, the plane rests.
    placement.setScript({ ...base, keys: [k(0)] })
    placement.placeCamera(0)
    unchanged()
    expect(placement.mapCutNear()).toBeNull()
    cut.aim(camera, placement.mapCutNear())
    expect(cut.active).toBe(false)
    expect(cut.plane.constant).toBe(MAP_CUT_REST)

    // A cutaway: the map's cut is the pose's near, the camera's plane stays its own.
    placement.setScript({ ...base, keys: [k(0, 2), k(1000, 2), k(2000, undefined, 'cut')] })
    placement.setScriptTime(500)
    placement.placeCamera(0)
    unchanged()
    expect(placement.mapCutNear()).toBeCloseTo(2, 9)
    // The camera at three [0, 5, 0] looks along three +x (world [10, 0, 5] is three [10, 5, 0]):
    // the plane faces +x through [2, 5, 0], so x < 2 is cut and x > 2 kept.
    cut.aim(camera, placement.mapCutNear())
    expect(cut.active).toBe(true)
    expect(cut.plane.normal.x).toBeCloseTo(1, 9)
    expect(cut.plane.distanceToPoint(new THREE.Vector3(2, 5, 0))).toBeCloseTo(0, 9)
    expect(cut.plane.distanceToPoint(new THREE.Vector3(1.5, 5, 0))).toBeLessThan(0)
    expect(cut.plane.distanceToPoint(new THREE.Vector3(3, 5, 0))).toBeGreaterThan(0)

    // A cut into a run without a near: nothing is cut.
    placement.setScriptTime(2500)
    placement.placeCamera(0)
    unchanged()
    expect(placement.mapCutNear()).toBeNull()

    // Back in the cutaway, then the script stops: nothing is cut.
    placement.setScriptTime(500)
    placement.placeCamera(0)
    expect(placement.mapCutNear()).toBeCloseTo(2, 9)
    placement.setScript(null)
    unchanged()
    expect(placement.mapCutNear()).toBeNull()
  })

  it('a tracked camera never keeps a script cut', () => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 700)
    const state = { tracks: null, povXuid: 'A', mode: 'free' as CameraMode3d, action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() }
    const placement = new ReplayCamera3d(state)
    placement.setScript({ version: 1, matchId: 'm', name: 's', keys: [{ t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [10, 0, 5] }, near: 3 }] })
    placement.placeCamera(0)
    expect(placement.mapCutNear()).toBeCloseTo(3, 9)
    expect(camera.near).toBe(0.02)
    state.mode = 'tp' // leaving the free camera: the script no longer drives it
    placement.placeCamera(0)
    expect(placement.mapCutNear()).toBeNull()
    expect(camera.near).toBe(0.02)
  })

  it('the spring arm broadphase answers the same nearest hit as a raycast over every mesh, testing few of them', () => {
    let seed = 0x1234567
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    const meshes: THREE.Mesh[] = []
    // 400 small pieces over a 60-unit map, a few map-wide slabs, and a mover (a motion node's child).
    for (let n = 0; n < 400; n++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.3 + rand() * 2, 0.3 + rand() * 2, 0.3 + rand() * 2), material)
      m.position.set(rand() * 60 - 30, rand() * 6, rand() * 60 - 30)
      m.rotation.set(rand(), rand(), rand())
      meshes.push(m)
    }
    for (let n = 0; n < 3; n++) {
      const slab = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), material)
      slab.position.y = n * 2.5
      meshes.push(slab)
    }
    const pillar = new THREE.Group()
    pillar.userData.levelupMotion = { period: 2, times: [0, 1], offsets: [0, 1] }
    const mover = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
    pillar.add(mover)
    meshes.push(mover)
    for (const m of meshes) m.updateMatrixWorld(true)
    const grid = new MeshBroadphase(meshes)
    const raycaster = new THREE.Raycaster()
    raycaster.firstHitOnly = true
    const out: THREE.Mesh[] = []
    const dir = new THREE.Vector3()
    const eye = new THREE.Vector3()
    let hits = 0
    let tested = 0
    for (let n = 0; n < 500; n++) {
      if (n === 250) { pillar.position.set(rand() * 10, 1, rand() * 10); pillar.updateMatrixWorld(true) } // the mover moves after the grid
      eye.set(rand() * 60 - 30, rand() * 6, rand() * 60 - 30)
      dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      const length = 0.5 + rand() * 2
      raycaster.far = length
      raycaster.set(eye, dir)
      const all = raycaster.intersectObjects(meshes, false)[0]
      const some = raycaster.intersectObjects(grid.candidates(eye, dir, length, out), false)[0]
      expect(some?.distance ?? null).toBe(all?.distance ?? null)
      expect(some?.object ?? null).toBe(all?.object ?? null)
      tested += out.length
      if (all) hits++
    }
    expect(hits).toBeGreaterThan(50)
    expect(tested / 500).toBeLessThan(20) // of 404 meshes
    expect(movingMesh(mover)).toBe(true)
    expect(movingMesh(meshes[0])).toBe(false)
  })

  describe('the death camera (a first-person player, dead) stays out of the walls', () => {
    // The body at the origin, heading 0: the death camera looks at [0, 0.4, 0] from 1.3 u back,
    // pitched down 0.096 rad (the eye near [-1.294, 0.525, 0]). The wall's near face is at x -0.45,
    // between the two.
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.1, 4, 4), new THREE.MeshBasicMaterial())
    wall.position.set(-0.5, 1, 0)
    wall.updateMatrixWorld()
    const dead = (pickables: () => THREE.Mesh[]) => {
      const point = { x: 0, y: 0, z: 0, h: 0, p: 0, crouch: false, slot: 1 }
      const tracks = { sample: () => null, lastLifeBefore: () => point, firstLifeAfter: () => point } as unknown as Tracks3d
      const camera = new THREE.PerspectiveCamera()
      const action = { corpseFeet: () => new THREE.Vector3(0, 0, 0) }
      const placement = new ReplayCamera3d({ tracks, povXuid: 'A', mode: 'fp', action: action as never, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables, raycaster: new THREE.Raycaster() })
      return { camera, placement }
    }

    it('without a wall, the eye keeps its natural death-cam pose', () => {
      const { camera, placement } = dead(() => [])
      placement.placeCamera(10)
      expect(camera.position.x).toBeCloseTo(-1.3 * Math.cos(0.096))
      expect(camera.position.y).toBeCloseTo(0.4 + 1.3 * Math.sin(0.096))
      expect(camera.position.z).toBeCloseTo(0)
    })

    it('a wall between the head and the eye pulls the eye to the near side, on the first frame and after', () => {
      const { camera, placement } = dead(() => [wall])
      placement.placeCamera(10) // the very first frame after the switch to third person
      expect(camera.position.x).toBeGreaterThan(-0.45) // in front of the wall's near face
      expect(camera.position.x).toBeGreaterThan(-0.9) // pulled in from the natural -1.05
      for (let n = 0; n < 5; n++) placement.placeCamera(10, 0.016)
      expect(camera.position.x).toBeGreaterThan(-0.45) // it does not ease back through the wall
      expect(camera.position.x).toBeLessThan(-0.2) // ... nor all the way to the head
    })
  })

  describe('the death camera follows the game\'s script', () => {
    const point = { x: 0, y: 0, z: 0, h: 0, p: 0, crouch: false, slot: 1, dropOeil: 0 }
    const setup = (o: { mode?: CameraMode3d; cause?: DeathCause; rider?: boolean; head?: THREE.Vector3; pickables?: THREE.Mesh[] } = {}) => {
      const life = { alive: false }
      const tracks = { sample: () => (life.alive ? point : null), lastLifeBefore: () => point, firstLifeAfter: () => point, lifeEndBefore: () => 100 } as unknown as Tracks3d
      const camera = new THREE.PerspectiveCamera()
      const action = {
        corpseFeet: () => new THREE.Vector3(0, 0, 0),
        corpseDeath: () => o.cause ?? null,
        corpseBone: (_xuid: string, _f: number, bone: string, out: THREE.Matrix4) => {
          if (!o.head || bone !== 'b_head') return false
          out.makeTranslation(o.head)
          return true
        },
        riderAt: () => (o.rider && !life.alive ? new THREE.Vector3(0, 0, 0) : null),
        riderHeadingAt: () => 0,
      }
      const placement = new ReplayCamera3d({
        tracks, povXuid: 'A', mode: o.mode ?? 'fp', action: action as never, originAboveFloor: 0, framesPerSecond: 30, camera,
        headMarker: () => ({ bone: 'b_head', p: new THREE.Vector3(0, 0.1, 0) }) as BodyMarker,
        subjects: { feetAt: () => null }, gameFov: 100, pickables: () => o.pickables ?? [], raycaster: new THREE.Raycaster(),
      })
      const looking = () => camera.getWorldDirection(new THREE.Vector3())
      return { life, camera, placement, looking }
    }
    const enemy = (x: number, y: number, z: number): DeathCause => ({ toKiller: new THREE.Vector3(x, y, z), splattered: false, own: false })

    it('first person: cuts to just behind the head, facing the killer, and rests 1 s later', () => {
      const { camera, placement, looking } = setup({ cause: enemy(0, 0, -5), head: new THREE.Vector3(0.2, 0.5, 0) })
      expect(placement.placeCamera(100)).toBe('dead')
      expect(camera.position.x).toBeCloseTo(0.2) // the head marker as drawn
      expect(camera.position.y).toBeCloseTo(0.6)
      expect(camera.position.z).toBeCloseTo(0.125) // behind it, the killer at -z
      expect(looking().z).toBeCloseTo(-1)
      expect(placement.deathOrbitCenter()).toBeNull()
      placement.placeCamera(115) // 0.5 s: half way
      expect(camera.position.x).toBeCloseTo(0.1)
      expect(camera.position.z).toBeCloseTo(((0.125 + 1.3) / 2) * Math.cos(0.048))
      placement.placeCamera(130) // 1 s
      expect(camera.position.x).toBeCloseTo(0)
      expect(camera.position.y).toBeCloseTo(0.4 + 1.3 * Math.sin(0.096))
      expect(camera.position.z).toBeCloseTo(1.3 * Math.cos(0.096))
      expect(placement.deathOrbitCenter()?.toArray()).toEqual([0, 0.4, 0])
    })

    it('without a drawn head, it starts behind the eye the player died with, along their aim', () => {
      const { camera, placement } = setup()
      placement.placeCamera(100)
      expect(camera.position.x).toBeCloseTo(-0.125)
      expect(camera.position.y).toBeCloseTo(0.62)
    })

    it('third person: goes from where the camera was to 2 u in 1.75 s, keeping its direction', () => {
      const { camera, placement } = setup({ mode: 'tp', cause: enemy(0, 0, -5) })
      placement.placeCamera(100)
      expect(camera.position.x).toBeCloseTo(-1.05)
      expect(camera.position.y).toBeCloseTo(0.82)
      const center = new THREE.Vector3(0, 0.4, 0)
      placement.placeCamera(126.25) // half the time: three quarters of the way
      expect(camera.position.x).toBeLessThan(-1.7)
      expect(placement.deathOrbitCenter()).toBeNull()
      placement.placeCamera(153)
      expect(camera.position.distanceTo(center)).toBeCloseTo(2)
      expect(camera.position.x).toBeLessThan(-1.9)
      expect(camera.position.z).toBeCloseTo(0) // not turned to the killer
      expect(placement.deathOrbitCenter()?.toArray()).toEqual([0, 0.4, 0])
    })

    it('a first-person player who died aboard starts from behind the vehicle', () => {
      const { camera, placement } = setup({ rider: true })
      placement.placeCamera(100)
      expect(camera.position.x).toBeCloseTo(-1.05)
      placement.placeCamera(160)
      expect(camera.position.distanceTo(new THREE.Vector3(0, 0.4, 0))).toBeCloseTo(2)
    })

    it('a suicide or a betrayal closes in on the head over the next 5 s', () => {
      const { camera, placement } = setup({ cause: { toKiller: null, splattered: false, own: true }, head: new THREE.Vector3(0.3, 0, 0) })
      placement.placeCamera(100)
      placement.placeCamera(130)
      expect(camera.position.distanceTo(new THREE.Vector3(0, 0.4, 0))).toBeCloseTo(1.3)
      placement.placeCamera(280)
      const head = new THREE.Vector3(0.3, 0.1, 0)
      expect(camera.position.distanceTo(head)).toBeCloseTo(0.6)
      expect(camera.position.y).toBeCloseTo(0.1 + 0.6 * Math.sin(Math.PI / 9)) // 20 degrees down on it
      expect(placement.deathOrbitCenter()?.distanceTo(head)).toBeCloseTo(0)
    })

    it('the viewer\'s turn keeps its direction and goes to the 1.75 u orbit in 1 s; a respawn leaves it', () => {
      const { life, camera, placement } = setup()
      const center = new THREE.Vector3(0, 0.4, 0)
      placement.placeCamera(170)
      placement.placeCamera(171, 0.05)
      expect(camera.position.distanceTo(center)).toBeCloseTo(1.3) // left alone, it stays
      camera.position.set(0, 0.4, 3) // the orbit controls turn it to the +z side
      placement.placeCamera(172, 0.05)
      expect(camera.position.x).toBeCloseTo(0)
      expect(camera.position.z).toBeCloseTo(1.3)
      for (let n = 0; n < 60; n++) placement.placeCamera(173 + n, 0.05)
      expect(camera.position.x).toBeCloseTo(0)
      expect(camera.position.z).toBeCloseTo(1.75)
      expect(camera.position.y).toBeCloseTo(0.4)
      life.alive = true
      expect(placement.placeCamera(300)).not.toBe('dead')
      expect(placement.deathOrbitCenter()).toBeNull()
    })

    it('saveMotion puts a turned death camera back', () => {
      const { camera, placement } = setup()
      placement.placeCamera(170)
      camera.position.set(0, 0.4, 3)
      placement.placeCamera(171, 0.05)
      const restore = placement.saveMotion()
      const kept = camera.position.clone()
      for (let n = 0; n < 30; n++) placement.placeCamera(172 + n, 0.05)
      restore()
      expect(camera.position.distanceTo(kept)).toBeCloseTo(0)
      placement.placeCamera(172, 0)
      expect(camera.position.z).toBeCloseTo(kept.z, 1)
      expect(camera.position.x).toBeCloseTo(0)
    })
  })

  it('clearing the script stops the placement', () => {
    const script: CameraScript = {
      version: 1,
      matchId: 'm',
      name: 's',
      keys: [
        { t: 0, pos: { at: 'world', point: [0, 0, 5] }, look: { at: 'world', point: [0, 0, 0] } },
        { t: 100, ease: 'cut', pos: { at: 'world', point: [10, 0, 5] }, look: { at: 'world', point: [10, 0, 0] } },
      ],
    }
    const camera = new THREE.PerspectiveCamera()
    const placement = new ReplayCamera3d({ tracks: null, povXuid: 'A', mode: 'free', action: null, originAboveFloor: 0, camera, subjects: { feetAt: () => null }, gameFov: 100, pickables: () => [], raycaster: new THREE.Raycaster() })
    placement.setScript(script)
    placement.setScriptTime(0)
    placement.placeCamera(10)
    expect(camera.position.x).toBeCloseTo(0)
    expect(camera.position.y).toBeCloseTo(5)
    placement.setScript(null)
    expect(placement.scripted()).toBe(false)
    expect(placement.lastScriptPose).toBeNull()
    placement.setScriptTime(100) // a time the cleared script would have placed on its second key
    placement.placeCamera(10)
    expect(camera.position.x).toBeCloseTo(0) // the free camera keeps its last pose
    expect(camera.position.y).toBeCloseTo(5)
  })

  describe('gotoFramePose (theater.mjs goto, no --look)', () => {
    it('frames the target from the current camera side, raised by half the distance', () => {
      const pose = gotoFramePose([0, 0, 0], [10, 0, 0], 4)
      expect(pose.position[0]).toBeCloseTo(4)
      expect(pose.position[1]).toBeCloseTo(0)
      expect(pose.position[2]).toBeCloseTo(2)
      expect(pose.target).toEqual([0, 0, 0])
    })

    it('falls back to +x when the camera is directly above or below the target', () => {
      const pose = gotoFramePose([5, 5, 5], [5, 5, 50], 4)
      expect(pose.position[0]).toBeCloseTo(9)
      expect(pose.position[1]).toBeCloseTo(5)
      expect(pose.position[2]).toBeCloseTo(7)
    })
  })
})
