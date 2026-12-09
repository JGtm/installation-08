// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { PICKUP_OUTLINE_STYLES, PICKUP_STENCIL, addPickupOutline, composite, outlineColorScale, outlineMaterial, ringAlpha, ringCount } from './itemOutline3d'

function item(material: THREE.Material): { root: THREE.Group; mesh: THREE.Mesh } {
  const root = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  root.add(mesh)
  return { root, mesh }
}

function hullsOf(mesh: THREE.Mesh): THREE.Mesh[] {
  return mesh.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.pickupOutlineHull === true)
}

describe('addPickupOutline', () => {
  it('gives each mesh a hull and makes its material mark the stencil', () => {
    const { root, mesh } = item(new THREE.MeshStandardMaterial())
    // Blue weight 2 at 540 lines: one pixel, one ring.
    addPickupOutline(root, 'standard', 540)
    expect(hullsOf(mesh)).toHaveLength(1)
    const m = mesh.material as THREE.Material
    expect(m.stencilWrite).toBe(true)
    expect(m.stencilRef).toBe(PICKUP_STENCIL)
    expect(m.stencilFunc).toBe(THREE.AlwaysStencilFunc)
    expect(m.stencilZPass).toBe(THREE.ReplaceStencilOp)
  })

  it('gives a see-through part a stencil marker and no hull', () => {
    const glass = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false })
    const { root, mesh } = item(glass)
    addPickupOutline(root)
    const [marker, ...rest] = hullsOf(mesh)
    expect(rest).toHaveLength(0)
    const m = marker.material as THREE.Material
    expect(m.colorWrite).toBe(false)
    expect(m.depthWrite).toBe(false)
    expect(m.transparent).toBe(false)
    expect(m.stencilZPass).toBe(THREE.ReplaceStencilOp)
    expect(m.stencilRef).toBe(PICKUP_STENCIL)
    expect(marker.renderOrder).toBe(0)
  })

  it('marks a material whose userData came from an already marked one', () => {
    // A glow material shares its source's userData (pickups3d.glowMaterialOf): marking the source's
    // first glow must not leave a later copy with that userData unmarked.
    const first = new THREE.MeshStandardMaterial()
    addPickupOutline(item(first).root)
    const later = first.clone()
    later.stencilWrite = false
    later.stencilZPass = THREE.KeepStencilOp
    later.userData = first.userData
    const { root, mesh } = item(later)
    addPickupOutline(root)
    expect((mesh.material as THREE.Material).stencilWrite).toBe(true)
    expect((mesh.material as THREE.Material).stencilZPass).toBe(THREE.ReplaceStencilOp)
  })

  it('draws a power item in the gold outline type and every other in the blue one', () => {
    const blue = item(new THREE.MeshStandardMaterial())
    const gold = item(new THREE.MeshStandardMaterial())
    addPickupOutline(blue.root)
    addPickupOutline(gold.root, 'power')
    const blueHull = hullsOf(blue.mesh)[0].material as THREE.ShaderMaterial
    const goldHull = hullsOf(gold.mesh)[0].material as THREE.ShaderMaterial
    expect(blueHull).toBe(outlineMaterial('standard'))
    expect(goldHull).toBe(outlineMaterial('power'))
    expect(goldHull).not.toBe(blueHull)
    // One program: the same shaders, only the uniform values apart.
    expect(goldHull.vertexShader).toBe(blueHull.vertexShader)
    expect(goldHull.fragmentShader).toBe(blueHull.fragmentShader)
    expect(goldHull.uniforms.uWeight.value).toBe(PICKUP_OUTLINE_STYLES.power.weight)
    expect(blueHull.uniforms.uWeight.value).toBe(PICKUP_OUTLINE_STYLES.standard.weight)
    expect(goldHull.uniforms.uViewport).toBe(blueHull.uniforms.uViewport)
    // The style's color as a display color, no intensity: read as linear x intensity x opacity it
    // clipped blue to white (2026-12-07).
    const c = goldHull.uniforms.uColor.value as THREE.Color
    const want = new THREE.Color().setRGB(0.6375969, 0.462077, 0.1878208, THREE.SRGBColorSpace)
    expect(c.r).toBeCloseTo(want.r, 6)
    expect(c.g).toBeCloseTo(want.g, 6)
    expect(c.b).toBeCloseTo(want.b, 6)
    const bc = blueHull.uniforms.uColor.value as THREE.Color
    expect(Math.max(bc.r, bc.g, bc.b)).toBeLessThan(1)
    expect(bc.b).toBeGreaterThan(bc.r * 2)
  })

  it('draws one hull per ring, inner first, each marking what it draws', () => {
    const { root, mesh } = item(new THREE.MeshStandardMaterial())
    addPickupOutline(root, 'standard', 2160)
    // Blue weight 1.5 at 2160 lines: 3 px, three rings.
    const hulls = hullsOf(mesh)
    expect(hulls).toHaveLength(3)
    expect(hulls.map((h) => h.renderOrder)).toEqual([1, 2, 3])
    expect(hulls.map((h) => (h.material as THREE.ShaderMaterial).uniforms.uRing.value)).toEqual([0, 1, 2])
    const m = hulls[0].material as THREE.ShaderMaterial
    expect(m.stencilFunc).toBe(THREE.NotEqualStencilFunc)
    expect(m.stencilZPass).toBe(THREE.ReplaceStencilOp)
    expect(m.blending).toBe(THREE.CustomBlending)
    expect(m.blendSrc).toBe(THREE.OneFactor)
    expect(m.blendDst).toBe(THREE.OneMinusSrcAlphaFactor)
  })
})

describe('the resolve formula (b928f0b9)', () => {
  const blue = PICKUP_OUTLINE_STYLES.standard
  const gold = PICKUP_OUTLINE_STYLES.power

  it('ramps alpha linearly over the width, unsaturated', () => {
    // Gold at 1080 lines: w 1.5 px; ring 0 full, ring 1 a third, ring 2 past the width.
    expect(ringAlpha(gold, 0, 1080, 0)).toBeCloseTo(1, 6)
    expect(ringAlpha(gold, 1, 1080, 0)).toBeCloseTo(1 / 3, 6)
    expect(ringAlpha(gold, 2, 1080, 0)).toBe(0)
    // Blue (35126fa3) at 1080 lines: w 1.5 px, opacity 1: 1 then a third.
    expect(ringAlpha(blue, 0, 1080, 0)).toBeCloseTo(1, 6)
    expect(ringAlpha(blue, 1, 1080, 0)).toBeCloseTo(1 / 3, 6)
    expect(ringAlpha(blue, 2, 1080, 0)).toBe(0)
    // Under one pixel the alpha takes the width too (540 lines: gold w 0.75).
    expect(ringAlpha(gold, 0, 540, 0)).toBeCloseTo(0.75, 6)
  })

  it('fades with distance as each style says', () => {
    // Blue, the passive ping's 35126fa3: 1 at the eye to 0.2 at 20 u, never gone (it once read
    // 229d13f3's 3 to 4 u fade to 0, a hairline gone a few steps from the pad).
    expect(ringAlpha(blue, 0, 1080, 10)).toBeCloseTo(0.6, 6)
    expect(ringAlpha(blue, 0, 1080, 4)).toBeGreaterThan(0.8)
    expect(ringAlpha(blue, 0, 1080, 200)).toBeCloseTo(0.2, 6)
    // Gold: 1 at the eye to 0.2 at 20 u.
    expect(ringAlpha(gold, 0, 1080, 10)).toBeCloseTo(0.6, 6)
    expect(ringAlpha(gold, 0, 1080, 30)).toBeCloseTo(0.2, 6)
  })

  it('composites C a + scene sat(1 - a (1 - additiveness))', () => {
    expect(composite(gold, 0, 1, 0.5)).toBeCloseTo(0.6375969 * 1.2 + 0.5 * 0.2, 6)
    // Blue's inner ring (a 1) is 1.5 x its color over a fifth of the scene.
    expect(composite(blue, 2, 1, 0.5)).toBeCloseTo(0.8069523 * 1.5 + 0.5 * 0.2, 6)
  })

  it('counts the rings a target needs', () => {
    expect(ringCount(gold, 1080)).toBe(2)
    expect(ringCount(blue, 1080)).toBe(2)
    expect(ringCount(blue, 2160)).toBe(3)
    expect(ringCount(gold, 540)).toBe(1)
  })
})

describe('the outline in the game exposed units', () => {
  it('divides the color by the view exposure the output applies after (the game adds C to an exposed scene)', () => {
    expect(outlineColorScale(4)).toBeCloseTo(0.25)
    expect(outlineColorScale(0.5)).toBeCloseTo(2)
    // So the displayed outline is C x scale x view = C, whatever the view's exposure.
    for (const view of [0.1, 1, 7.5]) expect(PICKUP_OUTLINE_STYLES.power.color[0] * outlineColorScale(view) * view).toBeCloseTo(PICKUP_OUTLINE_STYLES.power.color[0])
    expect(outlineColorScale(0)).toBe(1)
    expect(outlineColorScale(Number.NaN)).toBe(1)
  })

  it('every ring material shares one color scale uniform', () => {
    const a = outlineMaterial('power', 0).uniforms.uColorScale
    const b = outlineMaterial('standard', 1).uniforms.uColorScale
    expect(a).toBe(b)
  })
})
