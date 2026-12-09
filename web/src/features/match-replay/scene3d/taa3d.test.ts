// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'

import { decodeTaaVelocity, encodeTaaVelocity, TaaPass, taaJitterPixels } from './taa3d'

describe('taa3d — the jitter (exe 0x140722b10, kernel 3)', () => {
  it('walks the Halton (2, 3) pairs of frame & 7, as h - 0.5 pixels', () => {
    expect(taaJitterPixels(0)).toEqual([0, 1 / 3 - 0.5])
    expect(taaJitterPixels(3)[0]).toBeCloseTo(0.125 - 0.5)
    expect(taaJitterPixels(3)[1]).toBeCloseTo(4 / 9 - 0.5)
    expect(taaJitterPixels(8)).toEqual(taaJitterPixels(0))
    for (let i = 0; i < 8; i++) for (const j of taaJitterPixels(i)) expect(Math.abs(j)).toBeLessThan(0.5)
  })
})

describe('taa3d — the velocity encoding (1d61c96f, 5970bd7a)', () => {
  it('stores zero motion as 512 and decodes to within the square-root step', () => {
    expect(encodeTaaVelocity(0)).toBe(512)
    for (const px of [0.3, -0.3, 1.5, -7, 40, -120, 255]) {
      const back = decodeTaaVelocity(encodeTaaVelocity(px))
      expect(Math.sign(back)).toBe(Math.sign(px))
      expect(Math.abs(back - px)).toBeLessThan(Math.sqrt(Math.abs(px)) / 16 + 1 / 1024)
    }
  })
  it('reads an overflow as 0 (invalid) on both sides, as the 10-bit unorm does', () => {
    expect(encodeTaaVelocity(256)).toBe(0)
    expect(encodeTaaVelocity(-300)).toBe(0)
    expect(encodeTaaVelocity(Number.NaN)).toBe(0)
  })
})

describe('taa3d — the idle targets', () => {
  type Inner = { velocity: THREE.WebGLRenderTarget; history: THREE.WebGLRenderTarget[]; drawnOnce: boolean; historyValid: boolean; releaseIdle(): void; wakeTargets(): void }
  it('releases its view-size targets once drawn and off, and takes the view size back for a frame it draws', () => {
    const taa = new TaaPass(new THREE.PerspectiveCamera(), () => null)
    taa.setSize(1920, 1080)
    const inner = taa as unknown as Inner
    inner.releaseIdle()
    // Not drawn yet (the warm-up links its programs by drawing): kept.
    expect(inner.velocity.width).toBe(1920)
    inner.drawnOnce = true
    inner.releaseIdle()
    expect([inner.velocity.width, inner.history[0].width, inner.history[1].height]).toEqual([1, 1, 1])
    taa.setSize(2560, 1440)
    expect(inner.velocity.width).toBe(1)
    inner.historyValid = true
    inner.wakeTargets()
    expect([inner.velocity.width, inner.velocity.height, inner.history[1].width]).toEqual([2560, 1440, 2560])
    expect(inner.historyValid).toBe(false)
  })
})

describe('taa3d — the camera jitter', () => {
  afterEach(() => { delete window.__it3dTaa })

  function pass() {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.02, 3000)
    const taa = new TaaPass(camera, () => null)
    taa.setSize(1920, 1080)
    return { camera, taa, before: camera.projectionMatrix.clone() }
  }

  it('leaves the projection alone while the toggle is off', () => {
    const { camera, taa, before } = pass()
    taa.beginFrame(camera)
    expect(camera.projectionMatrix.equals(before)).toBe(true)
  })

  it('moves the image by the jitter while on, never for another camera, and takes it off', () => {
    window.__it3dTaa = true
    const { camera, taa, before } = pass()
    taa.beginFrame(new THREE.OrthographicCamera())
    expect(camera.projectionMatrix.equals(before)).toBe(true)
    taa.beginFrame(camera)
    const [jx, jy] = taaJitterPixels(0)
    // A point ahead of the camera lands jx, jy pixels from where it did.
    const p = new THREE.Vector3(0.3, -0.2, -5)
    const moved = p.clone().applyMatrix4(camera.projectionMatrix)
    const still = p.clone().applyMatrix4(before)
    expect((moved.x - still.x) * 960).toBeCloseTo(jx, 6)
    expect((moved.y - still.y) * 540).toBeCloseTo(jy, 6)
    let inside: THREE.Matrix4 | null = null
    taa.withoutJitter(() => { inside = camera.projectionMatrix.clone() })
    expect(inside!.equals(before)).toBe(true)
    expect(camera.projectionMatrix.equals(before)).toBe(false)
    taa.endFrame()
    expect(camera.projectionMatrix.equals(before)).toBe(true)
    taa.endFrame() // idempotent
    expect(camera.projectionMatrix.equals(before)).toBe(true)
  })
})
