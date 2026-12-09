// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { AutoExposure3d, DEFAULT_ADAPTATION, UNIT_OFFSET, meterDue, meteredLight, readLevelAdaptation } from './autoExposure3d'
import { meterTargetStops, stepExposure } from './autoExposure3d_logic'

/** fakeGl: the WebGL2 calls the meter's readback makes, with a fence the test signals. */
function fakeGl() {
  const state = { signaled: false, reads: 0, copies: 0, getParameter: 0, red: 0.5 }
  const gl = {
    PIXEL_PACK_BUFFER: 1, STREAM_READ: 2, RGBA: 3, FLOAT: 4, SYNC_GPU_COMMANDS_COMPLETE: 5, SYNC_STATUS: 6, SIGNALED: 7, UNSIGNALED: 8,
    createBuffer: () => ({}),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    readPixels: () => { state.reads++ },
    fenceSync: () => ({}),
    flush: vi.fn(),
    getSyncParameter: () => (state.signaled ? 7 : 8),
    deleteSync: vi.fn(),
    deleteBuffer: vi.fn(),
    getBufferSubData: (_t: number, _o: number, out: Float32Array) => { state.copies++; out.fill(0); for (let i = 0; i < out.length; i += 4) { out[i] = state.red; out[i + 3] = 1 } },
    getParameter: () => { state.getParameter++ },
  }
  return { gl, state }
}

function fakeRenderer(gl: unknown) {
  return {
    getRenderTarget: () => null,
    getClearAlpha: () => 1,
    setClearAlpha: vi.fn(),
    setRenderTarget: vi.fn(),
    clear: vi.fn(),
    render: vi.fn(),
    getContext: () => gl,
  } as unknown as THREE.WebGLRenderer
}

describe('every map auto-exposes (readLevelAdaptation)', () => {
  it('reads a full block as stored, the offset added', () => {
    const e = { levelupExposure: { exposure: 3, offset: 0, min: -1, max: 3, maxChange: 0.01, blendSpeed: 0.2 } }
    expect(readLevelAdaptation(e)).toEqual({ stops: 3, min: -1, max: 3, maxChange: 0.01, blendSpeed: 0.2 })
  })
  it('a native map takes its dwsg Dynamic Camera FX over the LigS cfxs (Recharge)', () => {
    // Recharge: LigS cfxs 1a6b8b19 flags 0x50 (fixed 1, [-5, 5]); dwsg c4e7ef16 flags 0x0004, E 1.75
    // in [0, 3], adaptive, sensitivity 0.5 (Library look-audit-exposure.md Q1).
    const ligs = { exposure: 1, offset: 0, min: -5, max: 5, autoTarget: false, targetLuminance: 0.1, sensitivity: 1 }
    const cameraFx = { exposure: 1.75, offset: 0, min: 0, max: 3, maxChange: 0.1, blendSpeed: 1.5, targetLuminance: 0, sensitivity: 0.5, autoTarget: true, lock: 0, flags: 4, fluctuationRange: 0.1 }
    const recharge = readLevelAdaptation({ levelupExposure: ligs, levelupSky: { cameraFx } })
    expect(recharge).toMatchObject({ stops: 1.75, min: 0, max: 3, maxChange: 0.1, blendSpeed: 1.5, ease: false, sensitivity: 0.5, screenBrightness: 0, fluctuationRange: 0.1 })
    // The LigS export carries no fluctuation range: no window.
    expect(readLevelAdaptation({ levelupExposure: ligs }).fluctuationRange).toBeUndefined()
    expect(recharge.fixedStops).toBeUndefined()
    // An export without the block keeps the LigS cfxs.
    expect(readLevelAdaptation({ levelupExposure: ligs }).fixedStops).toBe(1)
  })
  it('a Forge map takes its dwsg Dynamic Camera FX over the canvas cfxs', () => {
    // Solitude: canvas cfxs 5f245b38 range [0, 4]; dwsg d2a7a22f +0x204 (Library display-scale.md 9).
    const canvas = { exposure: 0, offset: 0, min: 0, max: 4, maxChange: 0.04, blendSpeed: 0.1, sensitivity: 0.5, autoTarget: true, targetLuminance: 0.3 }
    const cameraFx = { exposure: 0.25, offset: 0, min: -1, max: 1, maxChange: 0.1, blendSpeed: 1.5, targetLuminance: 0, sensitivity: 0.25, autoTarget: true, lock: 0 }
    const forge = readLevelAdaptation({ levelupExposure: canvas, levelupForgeLighting: {}, levelupSky: { cameraFx } })
    expect(forge).toEqual({ stops: 0.25, min: -1, max: 1, maxChange: 0.1, blendSpeed: 1.5, ease: false, sensitivity: 0.25, screenBrightness: 0, fixedStops: undefined })
    // Flags 0x0004 (bit 1 clear): no easing, so the 1.5 blend speed never reaches the eased step
    // (which made the exposure NaN, the 12-03 flashing); every step stays finite.
    const law = { minStops: -1, maxStops: 1, maxChangeStops: 0.1, blendSpeed: 1.5, ease: false }
    for (const dt of [0.37, 1, 1.9, 2.5]) {
      const v = stepExposure(0.2, 3, law, dt)
      expect(Number.isFinite(v)).toBe(true)
      expect(v).toBeCloseTo(Math.min(0.2 + 0.1 * Math.LN2 * dt, Math.LN2), 12)
    }
    // Even an eased law with an out-of-range blend speed stays finite.
    expect(Number.isFinite(stepExposure(0.2, 3, { ...law, ease: true }, 0.37))).toBe(true)
    // A nonzero exposure lock stops the copier before the sensitivity (0x14092d091).
    const locked = readLevelAdaptation({ levelupExposure: canvas, levelupForgeLighting: {}, levelupSky: { cameraFx: { ...cameraFx, lock: 1 } } })
    expect(locked.sensitivity).toBe(0.5)
    expect(locked.max).toBe(1)
    // Bit 2 clear in the dwsg: its stored exposure, no meter.
    const fixed = readLevelAdaptation({ levelupExposure: canvas, levelupForgeLighting: {}, levelupSky: { cameraFx: { ...cameraFx, autoTarget: false } } })
    expect(fixed.fixedStops).toBe(0.25)
    expect(fixed.screenBrightness).toBeUndefined()
  })
  it('a map with no block (Forge canvas fo09_academy, Vacancy) takes the engine default', () => {
    expect(readLevelAdaptation({ levelupFog: {} })).toEqual(DEFAULT_ADAPTATION)
    expect(readLevelAdaptation(null)).toEqual(DEFAULT_ADAPTATION)
  })
  it('an older export without the speed fields keeps its range and takes the default speeds', () => {
    const e = { levelupExposure: { autoTarget: true, exposure: 0, max: 2, min: 0, offset: 0 } }
    expect(readLevelAdaptation(e)).toEqual({ stops: 0, min: 0, max: 2, maxChange: 0.04, blendSpeed: 0.1 })
  })
  it('reads the meter sensitivity and the screen brightness (targetLuminance) when exported', () => {
    const e = { levelupExposure: { exposure: 1, offset: 0, min: -5, max: 5, sensitivity: 0.5, targetLuminance: 0.1, autoTarget: true } }
    const a = readLevelAdaptation(e)
    expect(a.sensitivity).toBe(0.5)
    expect(a.screenBrightness).toBe(0.1)
    // Not adaptive (flags bit 2 clear, Aquarius 0x50 with +0x28 = 1): the CPU never adds it.
    expect(readLevelAdaptation({ levelupExposure: { ...e.levelupExposure, targetLuminance: 1, autoTarget: false } }).screenBrightness).toBeUndefined()
    expect(readLevelAdaptation({ levelupExposure: { exposure: 0, min: 0, max: 2 } }).sensitivity).toBeUndefined()
  })
  it('a level without auto-adjust target (flags bit 2 clear) takes its stored exposure, no meter', () => {
    // Recharge: flags 0x50, exposure 1, range [-5, 5] (exe 0x140596e70..0x140596e9c, 0x140597b9c).
    const rech = readLevelAdaptation({ levelupExposure: { exposure: 1, offset: 0, min: -5, max: 5, autoTarget: false, targetLuminance: 0.1 } })
    expect(rech.fixedStops).toBe(1)
    expect(rech.screenBrightness).toBeUndefined()
    expect(readLevelAdaptation({ levelupExposure: { exposure: 0, min: 0, max: 2, autoTarget: true } }).fixedStops).toBeUndefined()
    const auto = new AutoExposure3d(rech)
    // Known before any meter lands: E = 1 stop, UNIT_OFFSET after.
    expect(Math.log(auto.exposure(0, 0) as number)).toBeCloseTo(Math.LN2 + UNIT_OFFSET, 12)
    // Clamped to the range like the exe's T: Aquarius-like stored 3 in [-2, 2] draws 2.
    const pinned = new AutoExposure3d({ stops: 3, min: -2, max: 2, maxChange: 0.04, blendSpeed: 0.1, fixedStops: 3 })
    expect(Math.log(pinned.exposure(0, 0) as number)).toBeCloseTo(2 * Math.LN2 + UNIT_OFFSET, 12)
    auto.dispose()
    pinned.dispose()
  })
})

describe('AutoExposure3d readback', () => {
  it('reads through a fenced buffer, meters once the fence passes, and never asks getParameter', () => {
    const { gl, state } = fakeGl()
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    auto.meter(renderer, scene, camera, () => {})
    expect(state.reads).toBe(1)
    // In flight: later frames poll, neither draw nor read again.
    for (let i = 0; i < 10; i++) auto.meter(renderer, scene, camera, () => {})
    expect(state.reads).toBe(1)
    expect(state.copies).toBe(0)
    expect(auto.exposure(0, 0)).toBeNull()
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {})
    expect(state.copies).toBe(1)
    expect(auto.exposure(0, 0)).not.toBeNull()
    expect(state.getParameter).toBe(0)
    auto.dispose()
    expect(gl.deleteBuffer).toHaveBeenCalled()
  })

  it('meters on the wall clock: at most every 250 ms, however many frames are drawn', () => {
    const { gl, state } = fakeGl()
    state.signaled = true // every read lands at once: only the cadence holds a draw back
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    // 200 Hz for one second: draws at 0, 250, 500, 750 ms (the polls in between land the reads).
    for (let i = 0; i < 200; i++) {
      const now = 1000 + i * 5
      const due = auto.due(false, now)
      const before = state.reads
      auto.meter(renderer, scene, camera, () => {}, false, now)
      expect(state.reads > before).toBe(due) // `due` says exactly which frames draw
    }
    expect(state.reads).toBe(4)
    auto.dispose()
  })

  it('keeps a due metering off film-tick frames, waiting at most 100 ms for one without', () => {
    expect(meterDue(249, false)).toBe(false)
    expect(meterDue(250, false)).toBe(true)
    expect(meterDue(250, true)).toBe(false)
    expect(meterDue(349, true)).toBe(false)
    expect(meterDue(350, true)).toBe(true)
    const { gl, state } = fakeGl()
    state.signaled = true
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    auto.meter(renderer, scene, camera, () => {}, false, 1000) // the first meters
    // 60 fps, every frame a tick: the next metering lands on the first frame past 350 ms.
    let drawnAt = -1
    for (let i = 1; i < 30 && drawnAt < 0; i++) {
      const now = 1000 + i * 16.7
      const before = state.reads
      auto.meter(renderer, scene, camera, () => {}, true, now)
      if (state.reads > before) drawnAt = now - 1000
    }
    expect(drawnAt).toBeGreaterThanOrEqual(350)
    expect(drawnAt).toBeLessThan(367)
    auto.dispose()
  })
})

describe('a seek on the screen snaps to the new place\'s own meter (exposure, awaitingMeter)', () => {
  const law = { minStops: -4, maxStops: 4, maxChangeStops: 1, blendSpeed: 0.01 }
  /** The clamped target an image of red `red`, alpha 1, meters to. */
  function targetOf(red: number): number {
    const lum = new Float32Array(192 * 108).fill(red * Math.exp(UNIT_OFFSET))
    const t = meterTargetStops(lum, 192, 108, Number.NaN)!.stops * Math.LN2
    return Math.min(Math.max(t, law.minStops * Math.LN2), law.maxStops * Math.LN2)
  }
  const shown = (e: number | null) => Math.log(e as number) - UNIT_OFFSET

  it('the old place\'s meter landing after the seek does not set the exposure; the first new one does, with a snap', () => {
    const { gl, state } = fakeGl()
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.01 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const a = targetOf(0.05) // a dark place
    const b = targetOf(20) // a bright one (Lattice's snow under the sky)
    expect(Math.abs(a - b)).toBeGreaterThan(1)
    // Settled at A: metered and landed, snapped on the first frame.
    state.red = 0.05
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 1000) // draws A
    auto.meter(renderer, scene, camera, () => {}, false, 1010) // lands A
    expect(shown(auto.exposure(1010, 0))).toBeCloseTo(a, 9)
    // A second A meter goes in flight, its fence not passed; then the replay seeks to B (paused).
    state.signaled = false
    auto.meter(renderer, scene, camera, () => {}, false, 1300) // draws A again (in flight)
    expect(shown(auto.exposure(1300, 0))).toBeCloseTo(a, 9)
    state.red = 20 // the camera is at B from here on
    auto.meter(renderer, scene, camera, () => {}, false, 1320) // the seek frame: only polls the A read
    expect(shown(auto.exposure(1320, 60000))).toBeCloseTo(a, 9) // seek seen: holds
    expect(auto.awaitingMeter).toBe(true)
    // The stale A read lands (its pixels were copied at A; the fake reads `red` at land time, so
    // it is set back to A's for this landing).
    state.red = 0.05
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 1340) // lands the stale A meter
    expect(shown(auto.exposure(1340, 60000))).toBeCloseTo(a, 9) // not set by it
    expect(auto.awaitingMeter).toBe(true)
    // The first meter drawn at B: made due at once (the wall-clock interval has not passed).
    state.red = 20
    state.signaled = false
    const reads = state.reads
    auto.meter(renderer, scene, camera, () => {}, false, 1360)
    expect(state.reads).toBe(reads + 1)
    expect(shown(auto.exposure(1360, 60000))).toBeCloseTo(a, 9) // in flight: still holds
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 1380) // lands B
    expect(shown(auto.exposure(1380, 60000))).toBeCloseTo(b, 9) // a snap, not an ease (blend 0.01)
    expect(auto.awaitingMeter).toBe(false)
    // Afterwards the exposure eases as before.
    auto.meter(renderer, scene, camera, () => {}, false, 1400)
    expect(shown(auto.exposure(1400 + 1000 / 60, 60000))).toBeCloseTo(b, 9)
    auto.dispose()
  })

  it('a meter drawn on the seek frame itself is the new place\'s: it sets the exposure when it lands', () => {
    const { gl, state } = fakeGl()
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.01 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    state.red = 0.05
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 1000)
    auto.meter(renderer, scene, camera, () => {}, false, 1010)
    expect(shown(auto.exposure(1010, 0))).toBeCloseTo(targetOf(0.05), 9)
    state.red = 20
    state.signaled = false
    auto.meter(renderer, scene, camera, () => {}, false, 2000) // the seek frame draws, at B
    expect(shown(auto.exposure(2000, 60000))).toBeCloseTo(targetOf(0.05), 9)
    expect(auto.awaitingMeter).toBe(true)
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 2020)
    expect(shown(auto.exposure(2020, 60000))).toBeCloseTo(targetOf(20), 9)
    auto.dispose()
  })
})

describe('the screen eases each new reading in (no stair between meterings)', () => {
  const shown = (e: number | null) => Math.log(e as number) - UNIT_OFFSET
  function targetOf(red: number): number {
    const lum = new Float32Array(192 * 108).fill(red * Math.exp(UNIT_OFFSET))
    return meterTargetStops(lum, 192, 108, Number.NaN)!.stops * Math.LN2
  }

  it('a reading does not move the exposure on the frame it lands, then eases over the interval', () => {
    const { gl, state } = fakeGl()
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const a = targetOf(0.5)
    state.red = 0.5
    state.signaled = true
    auto.meter(renderer, scene, camera, () => {}, false, 1000) // draws A
    auto.meter(renderer, scene, camera, () => {}, false, 1010) // lands A
    expect(shown(auto.exposure(1010, 0))).toBeCloseTo(a, 9) // first reading: a snap
    state.red = 1
    auto.meter(renderer, scene, camera, () => {}, false, 1300) // draws B
    auto.meter(renderer, scene, camera, () => {}, false, 1310) // lands B, 300 ms after A
    // (B is metered at A's exposure, not iterated from scratch, so its target is read back at the end.)
    const landed = shown(auto.exposure(1310, 300))
    const mid = shown(auto.exposure(1460, 450))
    const b = shown(auto.exposure(1610, 600))
    expect(landed).toBeCloseTo(a, 9) // no jump on the frame it lands
    expect(Math.abs(b - a)).toBeGreaterThan(0.3) // a real change of target
    expect(mid).toBeCloseTo((a + b) / 2, 9) // half way, eased
    expect(shown(auto.exposure(1700, 700))).toBeCloseTo(b, 9) // settled
    auto.dispose()
  })
})

describe('the export\'s frame metering (meterFrame, landRead, stepFrame)', () => {
  const law = { minStops: -4, maxStops: 4, maxChangeStops: 1, blendSpeed: 0.5 }
  /** The target the fake\'s 0.5-red, alpha-1 image meters to, by the meter\'s own arithmetic. */
  function fakeTarget(): number {
    const lum = new Float32Array(192 * 108).fill(0.5 * Math.exp(UNIT_OFFSET))
    return meterTargetStops(lum, 192, 108, Number.NaN)!.stops * Math.LN2 + UNIT_OFFSET
  }
  const clamp = (t: number) => Math.min(Math.max(t, law.minStops * Math.LN2), law.maxStops * Math.LN2)

  it('meterFrame has no wall-clock interval of its own: where meter refused at 10 ms, it drew', () => {
    const { gl, state } = fakeGl()
    state.signaled = true // every read lands on the next poll
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.5 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    auto.meter(renderer, scene, camera, () => {}, false, 1000) // 1 draw
    auto.meter(renderer, scene, camera, () => {}, false, 1010) // the wall clock says no: still 1
    expect(state.reads).toBe(1)
    auto.meterFrame(renderer, scene, camera, () => {}) // 10 ms after the last draw: it drew
    expect(state.reads).toBe(2)
    auto.meterFrame(renderer, scene, camera, () => {}) // lands the previous read, then draws: every call draws
    expect(state.reads).toBe(3)
    expect(state.copies).toBe(2)
    auto.dispose()
  })

  it('landRead lands a meter whose fence has not signaled yet: a blocking read out, no spin', () => {
    const { gl, state } = fakeGl()
    state.signaled = false // the fence never reports SIGNALED from within one task
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.5 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    auto.meterFrame(renderer, scene, camera, () => {})
    auto.landRead() // must return: getBufferSubData stalls until the copy is done
    expect(state.copies).toBe(1)
    expect(auto.stepFrame(0, 0)).toBeCloseTo(Math.exp(clamp(fakeTarget())), 12)
    auto.dispose()
  })

  it('stepFrame is null until a metering is landed, never polls a passed fence itself, and takes the target without easing', () => {
    const { gl, state } = fakeGl()
    state.signaled = false
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.5 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    expect(auto.stepFrame(0, 1)).toBeNull() // nothing metered: the level\'s fixed exposure stays
    auto.meterFrame(renderer, scene, camera, () => {})
    expect(auto.stepFrame(0, 1)).toBeNull() // in flight, fence not passed
    state.signaled = true
    expect(auto.stepFrame(0, 1)).toBeNull() // fence passed, but only a landed meter enters
    auto.landRead()
    expect(state.copies).toBe(1)
    expect(auto.stepFrame(0, 0)).toBeCloseTo(Math.exp(clamp(fakeTarget())), 12) // snap, no easing
    auto.dispose()
  })

  it('stepFrame eases by the file frame\'s MATCH duration, snaps on a seek, and forget drops to a fresh snap', () => {
    const { gl, state } = fakeGl()
    state.signaled = true
    const renderer = fakeRenderer(gl)
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 0.5 })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    auto.meterFrame(renderer, scene, camera, () => {})
    auto.landRead()
    const target = fakeTarget()
    const first = auto.stepFrame(0, 0)
    expect(first).toBeCloseTo(Math.exp(clamp(target)), 12)
    if (first === null) throw new Error('stepFrame must return the snap once the first metering lands')
    // One file frame of 33.3 ms of match is two of the law\'s 60 Hz frames.
    const second = auto.stepFrame(100 / 3, 2)
    expect(second).toBeCloseTo(Math.exp(stepExposure(Math.log(first), target, law, 2)), 12)
    // A jump past 1500 ms of match snaps to the target again, on the next frame\'s dt.
    const seek = auto.stepFrame(10000, 1)
    expect(seek).toBeCloseTo(Math.exp(clamp(target)), 12)
    auto.forget()
    expect(auto.stepFrame(10000 + 100 / 3, 2)).toBeCloseTo(Math.exp(clamp(target)), 12) // fresh snap
    auto.dispose()
  })
})

describe('what the meter counts', () => {
  it('counts a lit surface and every emitter, whatever its mark or the glows stacked on it, and skips bare metal', () => {
    expect(meteredLight(0.4, 1)).toBe(0.4) // a lit wall
    expect(meteredLight(250, 1.6)).toBe(250) // a lamp panel, most of its light its own
    expect(meteredLight(12, 2)).toBe(12) // an unlit emitter's mark
    expect(meteredLight(6000, 7)).toBe(6000) // six additive sign layers over a wall (BUENA)
    expect(meteredLight(3, 0)).toBeNaN() // bare metal, or nothing drawn
    // A degenerate effect writing Inf/NaN (the S7 tracer ribbon, 12-03) saturates like the
    // game's histogram input instead of turning the exposure NaN for good.
    expect(meteredLight(Number.NaN, 1)).toBe(0)
    expect(meteredLight(Number.POSITIVE_INFINITY, 1)).toBe(1e6)
    expect(meteredLight(Number.NaN, Number.NaN)).toBeNaN()
  })

  it('hides the sky for the meter\'s draw only, and leaves a hidden sky hidden', () => {
    const { gl } = fakeGl()
    const renderer = fakeRenderer(gl)
    const sky = new THREE.Mesh()
    const seen: boolean[] = []
    ;(renderer.render as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => seen.push(sky.visible))
    const auto = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    auto.meter(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), () => {}, false, 1000, sky)
    expect(seen).toEqual([false])
    expect(sky.visible).toBe(true)
    const hiddenSky = new THREE.Mesh()
    hiddenSky.visible = false
    const later = new AutoExposure3d({ stops: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1 })
    later.meter(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), () => {}, false, 1000, hiddenSky)
    expect(hiddenSky.visible).toBe(false)
    auto.dispose()
    later.dispose()
  })
})

describe('exposure compensation is 0 (Library look-audit-exposure.md "Dig M-exposure")', () => {
  /** Live Fire's LigS curve (sgh_interlock): a line from -0.667 to -1.867 stops, 33 samples. */
  function liveFireSamples(): number[] {
    return Array.from({ length: 33 }, (_, k) => -0.667 - (1.2 * k) / 32)
  }
  /** Live Fire's export shape: the LigS block with its curve, and the dwsg camera FX block over it. */
  function liveFireExtras(): unknown {
    return {
      levelupExposure: { exposure: 0, offset: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1, autoTarget: true, compensation: { samples: liveFireSamples() } },
      levelupSky: { cameraFx: { exposure: 0, offset: 0, min: -4, max: 4, maxChange: 1, blendSpeed: 1, autoTarget: true, flags: 6, lock: 0 } },
    }
  }
  /** The target the fake's 0.5-red, alpha-1 image meters to, as `measure` stores it. */
  function rawTarget(): number {
    const lum = new Float32Array(192 * 108).fill(0.5 * Math.exp(UNIT_OFFSET))
    return meterTargetStops(lum, 192, 108, Number.NaN)!.stops * Math.LN2
  }
  const clamp4 = (t: number) => Math.min(Math.max(t, -4 * Math.LN2), 4 * Math.LN2)

  it('Live Fire\'s LigS curve is not read: the drawn exposure is the clamped S plus UNIT_OFFSET only', () => {
    const level = readLevelAdaptation(liveFireExtras())
    expect('compensation' in level).toBe(false)
    const { gl } = fakeGl()
    const auto = new AutoExposure3d(level)
    auto.meterFrame(fakeRenderer(gl), new THREE.Scene(), new THREE.PerspectiveCamera(), () => {})
    auto.landRead()
    const clamped = clamp4(rawTarget())
    expect(auto.stepFrame(0, 0)).toBeCloseTo(Math.exp(clamped + UNIT_OFFSET), 12)
    expect(auto.stops).toBeCloseTo(clamped / Math.LN2, 12)
    expect(auto.pvExposure).toBeCloseTo(Math.exp(clamped), 12)
  })

  it('the LigS-only fallback (no dwsg block) takes no compensation either', () => {
    const extras = liveFireExtras() as { levelupExposure: unknown }
    const level = readLevelAdaptation({ levelupExposure: extras.levelupExposure })
    expect('compensation' in level).toBe(false)
  })
})