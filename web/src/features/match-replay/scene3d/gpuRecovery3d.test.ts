// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type * as THREE from 'three'

import {
  COVER_RELAUNCHING, COVER_RELOADING, COVER_STUCK, RELOADS_MAX, RESUME_KEY, RESTORE_WAIT_MS, RESUME_MAX_AGE_MS,
  hasGpuResume, installGpuRecovery, peekGpuResume, reloadAllowed, saveGpuResume, setGpuResumeSource, takeGpuResume, type GpuResume,
} from './gpuRecovery3d'

function memoryStore() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

const place: GpuResume = { matchId: 'm1', frame: 1200, playing: true, speed: 2, viewpoint: 'x1', cameraMode: 'tp', view: '3d', at: 1000 }

function fakeRenderer() {
  const canvas = new EventTarget()
  const draws: string[] = []
  const renderer = { domElement: canvas, render: () => draws.push('render'), compile: () => new Set(), compileAsync: () => Promise.resolve() }
  return { renderer: renderer as unknown as THREE.WebGLRenderer, canvas, draws }
}

function harness(now = 5000) {
  const store = memoryStore()
  const shown: string[] = []
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  let reloads = 0
  const deps = {
    reload: () => { reloads++ },
    now: () => now,
    setTimer: (fn: () => void, ms: number) => { const t = { fn, ms, live: true }; timers.push(t); return t },
    clearTimer: (h: unknown) => { (h as { live: boolean }).live = false },
    store,
    show: (text: string) => { shown.push(text) },
  }
  return { store, shown, timers, deps, reloads: () => reloads }
}

describe('gpu resume', () => {
  it('is taken once, for its own match, while fresh', () => {
    const store = memoryStore()
    saveGpuResume(place, store)
    expect(hasGpuResume('m1', 2000, store)).toBe(true)
    expect(hasGpuResume('m2', 2000, store)).toBe(false)
    expect(takeGpuResume('m1', 2000, store)).toEqual(place)
    expect(takeGpuResume('m1', 2000, store)).toBeNull()
    saveGpuResume(place, store)
    expect(takeGpuResume('m1', place.at + RESUME_MAX_AGE_MS + 1, store)).toBeNull()
    expect(hasGpuResume('m1', 2000, store)).toBe(false)
  })

  it('is peeked while the match loads without being taken, for its own match, while fresh', () => {
    const store = memoryStore()
    saveGpuResume(place, store)
    expect(peekGpuResume('m1', 2000, store)).toEqual(place)
    expect(peekGpuResume('m1', 2000, store)).toEqual(place)
    expect(peekGpuResume('m2', 2000, store)).toBeNull()
    expect(peekGpuResume('m1', place.at + RESUME_MAX_AGE_MS + 1, store)).toBeNull()
    // Still there for the after-ready restore of the frame and play state.
    expect(takeGpuResume('m1', 2000, store)).toEqual(place)
    expect(peekGpuResume('m1', 2000, store)).toBeNull()
  })

  it('allows RELOADS_MAX automatic reloads inside the window, then none', () => {
    const store = memoryStore()
    for (let i = 0; i < RELOADS_MAX; i++) expect(reloadAllowed(1000 + i, store)).toBe(true)
    expect(reloadAllowed(2000, store)).toBe(false)
    expect(reloadAllowed(2000 + 6 * 60_000, store)).toBe(true)
  })
})

describe('installGpuRecovery', () => {
  it('at the loss stops drawing, keeps the place and covers; at the restore reloads', () => {
    const { renderer, canvas, draws } = fakeRenderer()
    const h = harness()
    setGpuResumeSource(() => ({ ...place, at: 0 }))
    installGpuRecovery(renderer, h.deps)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    renderer.render({} as THREE.Scene, {} as THREE.Camera)
    expect(draws).toEqual([])
    expect(h.shown).toEqual([COVER_RELOADING])
    expect(takeGpuResume('m1', 5000, h.store)).toEqual({ ...place, at: 5000 })
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(h.reloads()).toBe(1)
    expect(h.timers[0].live).toBe(false)
    setGpuResumeSource(null)
  })

  it('asks for Ctrl+R when no restore comes, or after too many reloads', () => {
    const { renderer, canvas } = fakeRenderer()
    const h = harness()
    installGpuRecovery(renderer, h.deps)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(h.timers[0].ms).toBe(RESTORE_WAIT_MS)
    h.timers[0].fn()
    expect(h.shown.at(-1)).toBe(COVER_STUCK)

    const again = fakeRenderer()
    const h2 = harness()
    for (let i = 0; i < RELOADS_MAX; i++) reloadAllowed(5000, h2.store)
    installGpuRecovery(again.renderer, h2.deps)
    again.canvas.dispatchEvent(new Event('webglcontextlost'))
    again.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(h2.reloads()).toBe(0)
    expect(h2.shown.at(-1)).toBe(COVER_STUCK)
  })

  it('a restore without a loss does nothing', () => {
    const { renderer, canvas } = fakeRenderer()
    const h = harness()
    installGpuRecovery(renderer, h.deps)
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(h.reloads()).toBe(0)
    expect(h.shown).toEqual([])
  })
})

describe('installGpuRecovery with the app window host', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('at the restore hands the address and the resume to the host, and does not reload', async () => {
    const { renderer, canvas } = fakeRenderer()
    const h = harness()
    const calls: [string, string][] = []
    setGpuResumeSource(() => ({ ...place, at: 0 }))
    installGpuRecovery(renderer, { ...h.deps, href: () => 'http://127.0.0.1:8177/#/match/m1', restartHost: (href, resume) => { calls.push([href, resume]); return Promise.resolve(true) } })
    canvas.dispatchEvent(new Event('webglcontextlost'))
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('http://127.0.0.1:8177/#/match/m1')
    expect(JSON.parse(calls[0][1])).toMatchObject({ matchId: 'm1', frame: 1200 })
    expect(calls[0][1]).toBe(h.store.getItem(RESUME_KEY))
    expect(h.reloads()).toBe(0)
    expect(h.shown).toEqual([COVER_RELOADING, COVER_RELAUNCHING])
  })

  it('reloads as before when the host declines or fails', async () => {
    for (const answer of [() => Promise.resolve(false), () => Promise.reject(new Error('no host'))]) {
      const { renderer, canvas } = fakeRenderer()
      const h = harness()
      setGpuResumeSource(() => ({ ...place, at: 0 }))
      installGpuRecovery(renderer, { ...h.deps, href: () => 'x', restartHost: answer })
      canvas.dispatchEvent(new Event('webglcontextlost'))
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      await flush()
      expect(h.reloads()).toBe(1)
      expect(h.shown).toEqual([COVER_RELOADING])
    }
  })
})