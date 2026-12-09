// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'

import { meterGlowOf, setMeterGlow } from './emitterMeter3d'
import {
  applyScreenFamily, injectScreenFamily, readScreenFamily, screenAtGameLevel, screenClock, screenFamilyState,
  screenKeyOf, screenMaterialCountForTests, setScreenFamily, uvTransform, type ScreenInfo,
} from './screenFamily3d'
import { GAME_LEVEL_KEY } from './signMask3d'

const info = (amount = 0.5): ScreenInfo => ({
  amount,
  panning: 0.25,
  white: 1,
  black: 0,
  transform: new THREE.Matrix3().set(2, 0, 0, 0, 1, 0, 0, 0, 1),
  scanlineTexture: null,
})

const physicalShader = () => ({
  uniforms: {} as Record<string, THREE.IUniform>,
  vertexShader: THREE.ShaderLib.physical.vertexShader,
  fragmentShader: THREE.ShaderLib.physical.fragmentShader,
})

const compile = (m: THREE.MeshStandardMaterial, shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }) => {
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
}

afterEach(() => setScreenFamily(true))

describe('readScreenFamily', () => {
  it('reads the blend weight and the scanline term, clamping the weight to [0, 1]', () => {
    const f = readScreenFamily({
      screenFamily: {
        montant: 2,
        scanline: { texture: 3, texCoord: 2, scale: [2, 3], offset: [0.5, 0], srgb: true, panning: 0.25, white: 1, black: 0 },
      },
    })
    expect(f).toEqual({ montant: 1, scanline: { texture: 3, texCoord: 2, scale: [2, 3], offset: [0.5, 0], srgb: true, panning: 0.25, white: 1, black: 0 }, control: null })
    expect(readScreenFamily({ screenFamily: { montant: -3 } })).toEqual({ montant: 0, scanline: null, control: null })
  })

  it('defaults panning, white and black, and carries no scanline when the game bound none', () => {
    expect(readScreenFamily({ screenFamily: { montant: 0.4 } })).toEqual({ montant: 0.4, scanline: null, control: null })
    expect(readScreenFamily({ screenFamily: { montant: 0.4, scanline: { texture: 0, texCoord: 0, scale: [1, 1], offset: [0, 0], srgb: false } } })).toEqual({
      montant: 0.4,
      scanline: { texture: 0, texCoord: 0, scale: [1, 1], offset: [0, 0], srgb: false, panning: 0, white: 1, black: 0 },
      control: null,
    })
  })

  it('reads the control map on UV0, and drops one on another set or malformed (cb stays 1)', () => {
    const control = { texture: 4, texCoord: 0, scale: [2, 2], offset: [0.5, 0], srgb: false }
    // A map built before BuildFormat 103 carries no roughness remap.
    expect(readScreenFamily({ screenFamily: { montant: 1, control } })?.control).toEqual({ ...control, roughness: null })
    // Recharge's Elevator screen (mat_ce6349de): base_roughness_white 0.95, black 0.05.
    expect(readScreenFamily({ screenFamily: { montant: 1, control: { ...control, roughness: [0.95, 0.05] } } })?.control?.roughness).toEqual([0.95, 0.05])
    expect(readScreenFamily({ screenFamily: { montant: 1, control: { ...control, roughness: [0.95] } } })?.control?.roughness).toBeNull()
    expect(readScreenFamily({ screenFamily: { montant: 1, control: { ...control, texCoord: 1 } } })?.control).toBeNull()
    expect(readScreenFamily({ screenFamily: { montant: 1, control: { ...control, scale: 'x' } } })?.control).toBeNull()
  })

  it('is null without a family, and with a malformed amount or scanline', () => {
    expect(readScreenFamily(undefined)).toBeNull()
    expect(readScreenFamily({})).toBeNull()
    expect(readScreenFamily({ screenFamily: 'on' })).toBeNull()
    expect(readScreenFamily({ screenFamily: { montant: 'high' } })).toBeNull()
    for (const scanline of [
      'a',
      { texture: 1.5, texCoord: 0, scale: [1, 1], offset: [0, 0] },
      { texture: -1, texCoord: 0, scale: [1, 1], offset: [0, 0] },
      { texture: 0, texCoord: 7, scale: [1, 1], offset: [0, 0] },
      { texture: 0, texCoord: 0, scale: [1], offset: [0, 0] },
      { texture: 0, texCoord: 0, scale: [1, 1], offset: 'no' },
    ]) {
      expect(readScreenFamily({ screenFamily: { montant: 1, scanline } })).toBeNull()
    }
  })
})

describe('screenKeyOf', () => {
  it('is empty for a surface without a family', () => {
    expect(screenKeyOf(new THREE.MeshStandardMaterial())).toBe('')
  })

  it('groups surfaces that share their terms, and splits them on any difference', () => {
    const a = new THREE.MeshStandardMaterial()
    const b = new THREE.MeshStandardMaterial()
    const c = new THREE.MeshStandardMaterial()
    const d = new THREE.MeshStandardMaterial()
    a.userData.screenFamily = info(0.5)
    b.userData.screenFamily = info(0.5)
    c.userData.screenFamily = info(0.7)
    d.userData.screenFamily = { ...info(0.5), scanlineTexture: new THREE.DataTexture(new Uint8Array(4), 1, 1) }
    const ka = screenKeyOf(a)
    expect(ka).not.toBe('')
    expect(screenKeyOf(b)).toBe(ka)
    expect(screenKeyOf(c)).not.toBe(ka)
    expect(screenKeyOf(d)).not.toBe(ka)
    // A batched draw shares one scanline transform and one control map: either splits it.
    const e = new THREE.MeshStandardMaterial()
    e.userData.screenFamily = { ...info(0.5), transform: uvTransform([16, 16], [0, 0]) }
    expect(screenKeyOf(e)).not.toBe(ka)
    const f = new THREE.MeshStandardMaterial()
    f.userData.screenFamily = { ...info(0.5), controlTexture: new THREE.DataTexture(new Uint8Array(4), 1, 1), controlTransform: uvTransform([1, 1], [0, 0]) }
    expect(screenKeyOf(f)).not.toBe(ka)
    // The roughness remap is a uniform of the draw: a different one splits it too.
    const g = new THREE.MeshStandardMaterial()
    g.userData.screenFamily = { ...f.userData.screenFamily, controlRoughness: [0.95, 0.05] }
    const h = new THREE.MeshStandardMaterial()
    h.userData.screenFamily = { ...f.userData.screenFamily, controlRoughness: [0.5, 0] }
    expect(screenKeyOf(g)).not.toBe(screenKeyOf(f))
    expect(screenKeyOf(h)).not.toBe(screenKeyOf(g))
  })
})

describe('uvTransform', () => {
  it('maps uv to uv x scale + offset (the offset in the third column)', () => {
    const p = new THREE.Vector3(0.25, 0.5, 1).applyMatrix3(uvTransform([16, 4], [0.5, 0.125]))
    expect([p.x, p.y, p.z]).toEqual([0.25 * 16 + 0.5, 0.5 * 4 + 0.125, 1])
  })
})

describe('injectScreenFamily', () => {
  it('rewrites the outgoing light into the game\'s blend, with the family terms as uniforms', () => {
    const shader = physicalShader()
    expect(injectScreenFamily(shader, info(0.6))).toBe(true)
    expect(shader.fragmentShader).toContain('vec3 screenLit = totalDiffuse + totalSpecular;')
    expect(shader.fragmentShader).toContain('mix( screenLit * ( 1.0 - screenCb ), screenLit + totalEmissiveRadiance * ( screenCb * screenCb * screenScan ), uScreenAmount )')
    expect(shader.fragmentShader).not.toContain('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;')
    expect(shader.vertexShader).toContain('uScreenScanTransform')
    expect(shader.uniforms.uScreenAmount.value).toBe(0.6)
    expect(shader.uniforms.uScreenCb.value).toBe(1.0)
    expect(shader.uniforms.uScreenPanning.value).toBe(0.25)
    expect(shader.uniforms.uScreenTime).toBe(screenClock)
    expect(shader.uniforms.uScreenScan).toBeUndefined()
  })

  it('keeps the picture at full weight when the game bound no scanline texture', () => {
    // A no-scanline screen samples the engine's default white picture (green 1): the scan is remap
    // white plus black. A bare remap black would zero the picture (a lit panel with no source).
    const shader = physicalShader()
    expect(injectScreenFamily(shader, info(0.4))).toBe(true)
    expect(shader.fragmentShader).not.toContain('#define SCREEN_HAS_SCAN')
    expect(shader.fragmentShader).toContain('float screenScan = uScreenWhite + uScreenBlack;')
    expect(shader.fragmentShader).not.toMatch(/float screenScan = uScreenBlack;/)
    expect(shader.uniforms.uScreenAmount.value).toBe(0.4)
    expect(shader.uniforms.uScreenWhite.value).toBe(1)
    expect(shader.uniforms.uScreenBlack.value).toBe(0)
    expect(shader.uniforms.uScreenScan).toBeUndefined()
  })

  it('samples the bound scanline texture on uv2, panned by match time, in the vertex', () => {
    const t = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const shader = physicalShader()
    expect(injectScreenFamily(shader, { ...info(), scanlineTexture: t })).toBe(true)
    expect(shader.fragmentShader).toContain('#define SCREEN_HAS_SCAN')
    expect(shader.fragmentShader).toContain('texture( uScreenScan, vScreenScanUv ).g * uScreenWhite + uScreenBlack')
    expect(shader.vertexShader).toContain('vScreenScanUv = ( uScreenScanTransform * vec3( EMISSIVEMAP_UV')
    expect(shader.uniforms.uScreenScan.value).toBe(t)
  })

  it('declares its varyings at file scope, before main (a varying inside main does not compile)', () => {
    const shader = physicalShader()
    const k = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    injectScreenFamily(shader, { ...info(), scanlineTexture: k, controlTexture: k, controlTransform: new THREE.Matrix3() })
    const main = shader.vertexShader.indexOf('void main()')
    for (const decl of ['varying vec2 vScreenScanUv;', 'varying vec2 vScreenControlUv;', 'uniform mat3 uScreenControlTransform;']) {
      const at = shader.vertexShader.indexOf(decl)
      expect(at, decl).toBeGreaterThan(-1)
      expect(at, decl).toBeLessThan(main)
      expect(shader.vertexShader.lastIndexOf(decl), decl).toBe(at)
    }
    // Each define on a line of its own, never glued to the include before it.
    expect(shader.vertexShader).not.toMatch(/#include <common>#define/)
    expect(shader.fragmentShader).not.toMatch(/#include <common>#define/)
  })

  it('pans the scanline by panning x time, not times the scale again (01f8ba5a:721-731)', () => {
    const shader = physicalShader()
    injectScreenFamily(shader, info())
    expect(shader.vertexShader).toContain('EMISSIVEMAP_UV + vec2( uScreenPanning * uScreenTime )')
    expect(shader.vertexShader).not.toContain('uScreenScanTransform[0].x')
  })

  it('masks the picture by cb^2 and the lit surface by (1 - cb), cb the control map blue on uv0', () => {
    const k = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const transform = uvTransform([2, 2], [0, 0])
    const shader = physicalShader()
    expect(injectScreenFamily(shader, { ...info(1), controlTexture: k, controlTransform: transform })).toBe(true)
    expect(shader.vertexShader).toContain('#define SCREEN_HAS_CONTROL')
    expect(shader.fragmentShader).toContain('#define SCREEN_HAS_CONTROL')
    expect(shader.vertexShader).toContain('vScreenControlUv = ( uScreenControlTransform * vec3( uv, 1.0 ) ).xy;')
    expect(shader.fragmentShader).toContain('float screenCb = texture( uScreenControl, vScreenControlUv ).b;')
    expect(shader.fragmentShader).toContain('mix( screenLit * ( 1.0 - screenCb ), screenLit + totalEmissiveRadiance * ( screenCb * screenCb * screenScan ), uScreenAmount )')
    expect(shader.uniforms.uScreenControl.value).toBe(k)
    expect(shader.uniforms.uScreenControlTransform.value).toBe(transform)
    // Without one, cb is the uniform 1.0 and no sampler is bound.
    const plain = physicalShader()
    injectScreenFamily(plain, info(1))
    expect(plain.fragmentShader).not.toContain('#define SCREEN_HAS_CONTROL')
    expect(plain.fragmentShader).toContain('float screenCb = uScreenCb;')
    expect(plain.uniforms.uScreenControl).toBeUndefined()
  })

  it('takes the surface roughness and metal from the control map\'s red and alpha (01f8ba5a:198-199, 245-256)', () => {
    const k = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const shader = physicalShader()
    expect(injectScreenFamily(shader, { ...info(1), controlTexture: k, controlTransform: new THREE.Matrix3(), controlRoughness: [0.95, 0.05] })).toBe(true)
    expect(shader.fragmentShader).toContain('#define SCREEN_HAS_PBR')
    expect(shader.fragmentShader).toContain('roughnessFactor = screenControlPbr.r * uScreenRoughWhite + uScreenRoughBlack;')
    expect(shader.fragmentShader).toContain('metalnessFactor = screenControlPbr.a;')
    expect(shader.uniforms.uScreenRoughWhite.value).toBe(0.95)
    expect(shader.uniforms.uScreenRoughBlack.value).toBe(0.05)
    // After three's metalness line, which stays for a batched draw to replace with its row.
    const f = shader.fragmentShader
    expect(f.indexOf('#include <metalnessmap_fragment>')).toBeGreaterThan(-1)
    expect(f.indexOf('roughnessFactor = screenControlPbr')).toBeGreaterThan(f.indexOf('#include <metalnessmap_fragment>'))
    expect(f.indexOf('roughnessFactor = screenControlPbr')).toBeLessThan(f.indexOf('#include <lights_physical_fragment>'))
    // A batched draw's row replaces the line; the control map's values still come after it.
    const rowed = f.replace('#include <metalnessmap_fragment>', 'float metalnessFactor = plainRow2.y;')
    expect(rowed.indexOf('roughnessFactor = screenControlPbr')).toBeGreaterThan(rowed.indexOf('float metalnessFactor = plainRow2.y;'))
  })

  it('keeps the surface\'s own roughness and metal without a remap or a control map', () => {
    const k = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const old = physicalShader()
    injectScreenFamily(old, { ...info(1), controlTexture: k, controlTransform: new THREE.Matrix3(), controlRoughness: null })
    expect(old.fragmentShader).not.toContain('#define SCREEN_HAS_PBR')
    expect(old.fragmentShader).not.toContain('screenControlPbr')
    expect(old.uniforms.uScreenRoughWhite).toBeUndefined()
    const bare = physicalShader()
    injectScreenFamily(bare, { ...info(1), controlRoughness: [0.95, 0.05] })
    expect(bare.fragmentShader).not.toContain('#define SCREEN_HAS_PBR')
    expect(bare.fragmentShader).not.toContain('screenControlPbr')
  })

  it('is idempotent: a shader already carrying the block is left as it is', () => {
    const shader = physicalShader()
    expect(injectScreenFamily(shader, info())).toBe(true)
    const frozen = { v: shader.vertexShader, f: shader.fragmentShader }
    expect(injectScreenFamily(shader, info(0.9))).toBe(true)
    expect(shader.vertexShader).toBe(frozen.v)
    expect(shader.fragmentShader).toBe(frozen.f)
    expect(shader.uniforms.uScreenAmount.value).toBe(0.5)
  })

  it('refuses a shader lacking the outgoing light line, and the family switched off', () => {
    const shader = physicalShader()
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
      'vec3 outgoingLight = somethingElse;',
    )
    expect(injectScreenFamily(shader, info())).toBe(false)
    expect(shader.fragmentShader).not.toContain('screenLit')
    setScreenFamily(false)
    expect(injectScreenFamily(physicalShader(), info())).toBe(false)
  })
})

describe('applyScreenFamily', () => {
  it('marks the material and injects through its onBeforeCompile chain, once', () => {
    const m = new THREE.MeshStandardMaterial()
    let chained = 0
    m.onBeforeCompile = () => { chained++ }
    applyScreenFamily(m, info(0.3))
    expect(m.userData.screenFamily.amount).toBe(0.3)
    const shader = physicalShader()
    compile(m, shader)
    expect(chained).toBe(1)
    expect(shader.fragmentShader).toContain('screenLit')
    expect(m.customProgramCacheKey()).toContain('|screen-family-v2')
    applyScreenFamily(m, info(0.8))
    expect(chained).toBe(1)
    expect(m.userData.screenFamily.amount).toBe(0.3)
  })

  it('keys each variant (scanline, control map) to its own program', () => {
    const k = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const keys = [
      info(), { ...info(), scanlineTexture: k }, { ...info(), controlTexture: k }, { ...info(), scanlineTexture: k, controlTexture: k },
      { ...info(), controlTexture: k, controlRoughness: [0.95, 0.05] as [number, number] },
    ].map((i) => {
      const m = new THREE.MeshStandardMaterial()
      applyScreenFamily(m, i)
      return m.customProgramCacheKey()
    })
    expect(new Set(keys).size).toBe(5)
  })

  it('setScreenFamily switches the family, re-compiling the registered screens', () => {
    const m = new THREE.MeshStandardMaterial()
    applyScreenFamily(m, info())
    expect(screenFamilyState.on).toBe(true)
    const version = m.version
    setScreenFamily(false)
    expect(screenFamilyState.on).toBe(false)
    expect(m.version).toBe(version + 1)
  })

  it('lets a disposed screen material go (the registry held every match\'s screens for the session)', () => {
    const m = new THREE.MeshStandardMaterial()
    const before = screenMaterialCountForTests()
    applyScreenFamily(m, info())
    expect(screenMaterialCountForTests()).toBe(before + 1)
    m.dispose()
    expect(screenMaterialCountForTests()).toBe(before)
  })
})

describe('screenAtGameLevel', () => {
  // Recharge's workbench screens (mat_ce6349de) and battery plates (mat_f4a93bae): 01f8ba5a's
  // base_emissive_color_tint (0.2195, 0.6514, 1) x base_emissive_intensity 100, unscaled.
  const source = () => {
    const s = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(0.2195, 0.6514, 1) })
    s.emissiveIntensity = 100
    return s
  }

  it('draws the picture at the game\'s color x force, off the stand-in, its meter factor 1', () => {
    // The deleted stand-in had brought it to 1.4, 71x under the game.
    const m = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(0.2195, 0.6514, 1) })
    m.emissiveIntensity = 1.4
    setMeterGlow(m, 100 / 1.4)
    applyScreenFamily(m, info(1))
    const program = m.customProgramCacheKey()
    screenAtGameLevel(m, source())
    expect([m.emissive.r, m.emissive.g, m.emissive.b]).toEqual([
      expect.closeTo(0.2195, 4), expect.closeTo(0.6514, 4), expect.closeTo(1, 4),
    ])
    expect(m.emissiveIntensity).toBe(100)
    expect(m.userData[GAME_LEVEL_KEY]).toBe(true)
    expect(meterGlowOf(m)).toBe(1)
    // A strength, not a new program.
    expect(m.customProgramCacheKey()).toBe(program)
  })

  it('leaves a source that emits nothing as it is', () => {
    const m = new THREE.MeshStandardMaterial()
    m.emissiveIntensity = 1.4
    const dark = new THREE.MeshStandardMaterial()
    dark.emissiveIntensity = 100
    screenAtGameLevel(m, dark)
    expect(m.emissiveIntensity).toBe(1.4)
    expect(m.userData[GAME_LEVEL_KEY]).toBeUndefined()
  })
})
