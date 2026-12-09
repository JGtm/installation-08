// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { buildCamo, buildHeldCamo, CAMO_BODY_ORDER, releaseHeldCamo, showHeldCamo } from './activeCamo3d'

function spartanWithGun(): { root: THREE.Group; own: THREE.Material; gun: THREE.Group; part: THREE.Mesh; shadow: THREE.Mesh } {
  const own = new THREE.MeshStandardMaterial()
  const root = new THREE.Group()
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), own))
  const gun = new THREE.Group()
  const part = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  part.renderOrder = 3
  const shadow = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  shadow.userData.noOutline = true
  gun.add(part, shadow)
  return { root, own, gun, part, shadow }
}

describe('held camo', () => {
  it('doubles the held weapon with the carrier material, not its shadow', () => {
    const { root, own, gun, part, shadow } = spartanWithGun()
    const camo = buildCamo(root, [own])
    const held = buildHeldCamo(gun, camo)
    expect(held.overlays).toHaveLength(1)
    expect(held.overlays[0]!.material).toBe(camo.material)
    expect(held.overlays[0]!.parent).toBe(part)
    expect(shadow.children).toHaveLength(0)
    // Built visible so the copy's compile links it; the material decides whether it draws.
    expect(held.overlays[0]!.visible).toBe(true)
  })

  it('draws the held parts after the scene copy only when held under camo', () => {
    const { root, own, gun, part } = spartanWithGun()
    const held = buildHeldCamo(gun, buildCamo(root, [own]))
    showHeldCamo(held, true, false)
    expect(part.renderOrder).toBe(3)
    showHeldCamo(held, true, true)
    expect(part.renderOrder).toBe(CAMO_BODY_ORDER)
    // First person: the view's weapon fades with the rig, the overlay does not draw.
    showHeldCamo(held, false, true)
    expect(part.renderOrder).toBe(3)
    expect(held.overlays[0]!.visible).toBe(false)
    releaseHeldCamo(held)
    expect(part.children).toHaveLength(0)
  })
})
