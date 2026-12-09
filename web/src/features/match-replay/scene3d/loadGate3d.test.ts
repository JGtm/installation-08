// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { LoadGate } from './loadGate3d'

describe('LoadGate', () => {
  it('waits for chained loads and keeps their result', async () => {
    const gate = new LoadGate()
    let finish!: (value: number) => void
    const first = gate.track(new Promise<number>((resolve) => { finish = resolve }))
    first.then(() => gate.track(new Promise<void>((resolve) => setTimeout(resolve, 10))))
    const idle = gate.idle(1000)
    finish(7)
    expect(await first).toBe(7)
    expect(await idle).toEqual({ timedOut: false })
    expect(gate.pending).toBe(0)
  })
  it('keeps failures, caps the delay, and accepts a cancellation', async () => {
    const gate = new LoadGate()
    await expect(gate.track(Promise.reject(new Error('absent')))).rejects.toThrow('absent')
    gate.track(new Promise(() => {}))
    expect(await gate.idle(5)).toEqual({ timedOut: true })
    const abort = new AbortController()
    abort.abort()
    expect(await gate.idle(1000, abort.signal)).toEqual({ timedOut: false })
  })
  it('counts starts and finishes and removes subscriptions', async () => {
    const gate = new LoadGate()
    const snapshots: number[][] = []
    const unsubscribe = gate.subscribe(() => snapshots.push([gate.started, gate.finished, gate.pending]))
    let finish!: () => void
    const promise = gate.track(new Promise<void>((resolve) => { finish = resolve }))
    finish()
    await promise
    await expect(gate.track(Promise.reject(new Error('absent')))).rejects.toThrow('absent')
    unsubscribe()
    await gate.track(Promise.resolve())
    expect(snapshots).toEqual([[1, 0, 1], [1, 1, 0], [2, 1, 1], [2, 2, 0]])
    expect([gate.started, gate.finished, gate.pending]).toEqual([3, 3, 0])
  })
  it('idleWhileProgress waits past the stall window while loads keep finishing, and stops on a stall', async () => {
    const gate = new LoadGate()
    // Three loads finishing 15 ms apart, then one that never does: a 25 ms stall window outlasts
    // each gap, so the wait follows them all, then stops one window after the last.
    const finishers: (() => void)[] = []
    for (let i = 0; i < 3; i++) gate.track(new Promise<void>((resolve) => finishers.push(resolve)))
    gate.track(new Promise(() => {}))
    finishers.forEach((f, i) => setTimeout(f, 15 * (i + 1)))
    const start = performance.now()
    expect(await gate.idleWhileProgress(25, 5000)).toEqual({ timedOut: true })
    expect(gate.finished).toBe(3)
    expect(performance.now() - start).toBeGreaterThanOrEqual(45)
    // The cap holds even while loads keep finishing.
    const capped = new LoadGate()
    capped.track(new Promise(() => {}))
    const ticker = setInterval(() => capped.track(Promise.resolve()), 5)
    const t0 = performance.now()
    expect(await capped.idleWhileProgress(20, 60)).toEqual({ timedOut: true })
    clearInterval(ticker)
    expect(performance.now() - t0).toBeLessThan(500)
  })
})
