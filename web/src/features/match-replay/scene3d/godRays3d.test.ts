// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { FIREFLY_FRAGMENT, GameBloomPass } from './gameBloom3d'
import { lightShaftEnabled, lightShaftFrame, lightShaftRange, lightShaftsOf, SHAFT_CUTOFF_FRAGMENT } from './godRays3d'

describe('SHAFT_CUTOFF_FRAGMENT', () => {
  it('leaves the no-bloom sparks out as the firefly tap does, before the exposure, in one program', () => {
    const subtract = 'max(c - texture2D(tNoBloom, vUv).rgb * uNoBloom, vec3(0.0))'
    expect(SHAFT_CUTOFF_FRAGMENT).toContain(`if (uNoBloom > 0.0) c = ${subtract};`)
    expect(FIREFLY_FRAGMENT).toContain(subtract.replace('vUv', 'uv'))
    expect(SHAFT_CUTOFF_FRAGMENT.indexOf(subtract)).toBeLessThan(SHAFT_CUTOFF_FRAGMENT.indexOf('c *= uExposure;'))
    // The depth cut stays first; no define selects the subtraction.
    expect(SHAFT_CUTOFF_FRAGMENT.indexOf('texture2D(tDepth, vUv).x <= uNearPlaneDepth')).toBeLessThan(SHAFT_CUTOFF_FRAGMENT.indexOf(subtract))
    expect(SHAFT_CUTOFF_FRAGMENT).not.toMatch(/#if/)
    const pass = new GameBloomPass({ highlight: 1, threshold: 1, ambient: 0, intensity: 1, layers: [1, 1, 1], tint: [1, 1, 1] })
    try {
      const cut = pass.materials().find((m) => (m as THREE.ShaderMaterial).fragmentShader === SHAFT_CUTOFF_FRAGMENT) as THREE.ShaderMaterial
      expect(cut.uniforms.tNoBloom).toEqual({ value: null })
      expect(cut.uniforms.uNoBloom).toEqual({ value: 0 })
      expect(cut.defines ?? {}).toEqual({})
    } finally {
      pass.dispose()
    }
  })
})

// Live Fire's fogg a6a053d4 crepuscular block as exported (Library livefire-look-audit.md "God-ray pass").
const LIVE_FIRE = { flags: 3, pitch: 0, yaw: 0, angularRadius: 0, sourcePosition: [0, 0, 0], tint: [0.315, 0.376, 0.4], intensity: 1, saturation: 2, timeVariation: 0.8, decay: 0.2, maxScreenDistance: 200, sampleDensity: 0.1, minCasterDistance: 50, fogg: 0xa6a053d4 }

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 5000)
  c.position.set(0, 0, 0)
  c.lookAt(0, 0, -1)
  c.updateMatrixWorld()
  return c
}

describe('lightShaftsOf', () => {
  it('reads the fogg block and refuses a malformed one', () => {
    const s = lightShaftsOf({ levelupLightShafts: LIVE_FIRE })
    expect(s).toMatchObject({ flags: 3, tint: [0.315, 0.376, 0.4], saturation: 2, decay: 0.2, maxScreenDistance: 200, sampleDensity: 0.1, minCasterDistance: 50 })
    expect(lightShaftEnabled(s)).toBe(true)
    expect(lightShaftsOf({})).toBeNull()
    expect(lightShaftsOf({ levelupLightShafts: { ...LIVE_FIRE, decay: 'x' } })).toBeNull()
    expect(lightShaftEnabled(lightShaftsOf({ levelupLightShafts: { ...LIVE_FIRE, flags: 2 } }))).toBe(false)
    expect(lightShaftEnabled(lightShaftsOf({ levelupLightShafts: { ...LIVE_FIRE, tint: [0, 0, 0] } }))).toBe(false)
  })
})

describe('lightShaftRange (LightShaftRangeClamped)', () => {
  it('is 4 at decay 0.2 and 64 at or near 1', () => {
    expect(lightShaftRange(0.2)).toBe(4)
    expect(lightShaftRange(1)).toBe(64)
    expect(lightShaftRange(0.99995)).toBe(64)
    expect(lightShaftRange(0.99)).toBe(64)
  })
})

describe('lightShaftFrame (cbLightShaftBuffer)', () => {
  it('puts a sun dead ahead at the screen center with the full tint, the plane at 50 u', () => {
    const c = camera()
    const s = lightShaftsOf({ levelupLightShafts: LIVE_FIRE })
    const f = lightShaftFrame(s, c, new THREE.Vector3(0, 0, -1))!
    expect(f.screen[0]).toBeCloseTo(0.5, 6)
    expect(f.screen[1]).toBeCloseTo(0.5, 6)
    expect(f.color[1]).toBeCloseTo(0.376, 6)
    expect(f.range).toBe(4)
    const p = new THREE.Vector4(0, 0, -50, 1).applyMatrix4(c.projectionMatrix)
    expect(f.nearPlaneDepth).toBeCloseTo(0.5 * (p.z / p.w) + 0.5, 9)
  })

  it('scales the color by cos(forward, sun) and skips a sun behind the camera', () => {
    const c = camera()
    const s = lightShaftsOf({ levelupLightShafts: LIVE_FIRE })
    const f = lightShaftFrame(s, c, new THREE.Vector3(1, 0, -1))!
    expect(f.color[0]).toBeCloseTo(0.315 * Math.SQRT1_2, 6)
    expect(f.screen[0]).toBeGreaterThan(0.5)
    expect(lightShaftFrame(s, c, new THREE.Vector3(0, 0, 1))).toBeNull()
    expect(lightShaftFrame(null, c, new THREE.Vector3(0, 0, -1))).toBeNull()
  })
})
