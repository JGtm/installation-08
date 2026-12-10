// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { expect, it } from 'vitest'

import { compileShadowDepth, depthTwin } from './shadowDepth3d'

it('depthTwin carries what three copies onto its shadow depth material, the drawn side flipped', () => {
  const map = new THREE.Texture()
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.FrontSide })
  m.clippingPlanes = [plane]
  m.clipShadows = true
  const twin = depthTwin(new THREE.Mesh(new THREE.BufferGeometry(), m), m, THREE.PCFSoftShadowMap) as THREE.MeshDepthMaterial
  expect(twin).toBeInstanceOf(THREE.MeshDepthMaterial)
  expect(twin.depthPacking).toBe(THREE.RGBADepthPacking)
  expect([twin.map, twin.alphaTest, twin.side, twin.clippingPlanes]).toEqual([map, 0.5, THREE.BackSide, [plane]])
  // A map alone (no alpha test) still rides along: three's shared depth material takes it too (the
  // `#5:false->uv` variant of the grenade pads, 2026-12-01).
  const plainMapped = new THREE.MeshStandardMaterial({ map })
  expect((depthTwin(new THREE.Mesh(undefined, plainMapped), plainMapped, THREE.PCFShadowMap) as THREE.MeshDepthMaterial).map).toBe(map)
  // Planes a shadow draw ignores (no clipShadows) are left off the compile's twin.
  m.clipShadows = false
  expect((depthTwin(new THREE.Mesh(undefined, m), m, THREE.PCFShadowMap) as THREE.MeshDepthMaterial).clippingPlanes).toBeNull()
})

it('depthTwin clones a custom depth material with its compile hooks, leaving the original as it was', () => {
  const custom = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  const hook = () => {}
  custom.onBeforeCompile = hook
  custom.customProgramCacheKey = () => 'custom-depth-v1'
  const caster = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))
  caster.customDepthMaterial = custom
  const twin = depthTwin(caster, caster.material, THREE.PCFShadowMap)
  expect(twin).not.toBe(custom)
  expect(twin.onBeforeCompile).toBe(hook)
  expect(twin.customProgramCacheKey()).toBe('custom-depth-v1')
  expect(twin.side).toBe(THREE.DoubleSide)
  expect(custom.side).toBe(THREE.FrontSide)
})

it('compileShadowDepth compiles one twin per depth kind against the scene, none without a depth shadow', async () => {
  const scene = new THREE.Scene()
  const a = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  const b = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  const mapped = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }))
  for (const m of [a, b, mapped]) m.castShadow = true
  scene.add(a, b, mapped)
  const compiled: { root: THREE.Object3D; target: THREE.Object3D | null | undefined }[] = []
  const renderer = {
    shadowMap: { enabled: true, type: THREE.PCFShadowMap },
    localClippingEnabled: false,
    compile: (root: THREE.Object3D, _camera: THREE.Camera, target?: THREE.Object3D | null) => {
      compiled.push({ root, target })
      const out = new Set<THREE.Material>()
      root.traverse((o) => { const m = (o as THREE.Mesh).material; if (m && !Array.isArray(m)) out.add(m) })
      return out
    },
    properties: { get: () => ({}) },
  } as unknown as THREE.WebGLRenderer
  const camera = new THREE.PerspectiveCamera()
  await compileShadowDepth(renderer, scene, camera)
  expect(compiled).toHaveLength(0) // no light casts a shadow
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  scene.add(sun)
  await compileShadowDepth(renderer, scene, camera)
  expect(compiled).toHaveLength(1)
  expect(compiled[0].target).toBe(scene)
  const twins: THREE.Material[] = []
  compiled[0].root.traverse((o) => { if ((o as THREE.Mesh).isMesh) twins.push((o as THREE.Mesh).material as THREE.Material) })
  expect(twins).toHaveLength(2) // a and b are one kind; the mapped one another
  expect(twins.every((t) => t instanceof THREE.MeshDepthMaterial)).toBe(true)
})

it('compileShadowDepth compiles without the scene fog the shadow pass never draws with, and puts it back', async () => {
  const scene = new THREE.Scene()
  const fog = new THREE.FogExp2(0x808080, 0.01)
  scene.fog = fog
  const caster = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }))
  caster.castShadow = true
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  scene.add(caster, sun)
  const fogAtCompile: (THREE.Fog | THREE.FogExp2 | null)[] = []
  const renderer = {
    shadowMap: { enabled: true, type: THREE.PCFShadowMap },
    localClippingEnabled: false,
    compile: (root: THREE.Object3D, _camera: THREE.Camera, target: THREE.Scene) => {
      // three keys a program on its target scene's fog (WebGLPrograms `fogExp2`, the `fog` layer bit).
      fogAtCompile.push(target.fog)
      const out = new Set<THREE.Material>()
      root.traverse((o) => { const m = (o as THREE.Mesh).material; if (m && !Array.isArray(m)) out.add(m) })
      return out
    },
    properties: { get: () => ({}) },
  } as unknown as THREE.WebGLRenderer
  await compileShadowDepth(renderer, scene, new THREE.PerspectiveCamera())
  expect(fogAtCompile).toEqual([null])
  expect(scene.fog).toBe(fog)
})
