// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { cancelFrame, requestFrame, setFrameWindow } from './frameClock'

/** A window stand-in whose frames run only when `fire` is called. */
function fakeWindow() {
  let due: FrameRequestCallback | null = null
  return {
    closed: false,
    document: { visibilityState: 'visible' },
    requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => { due = cb; return 7 }),
    cancelAnimationFrame: vi.fn(() => { due = null }),
    fire() { const cb = due; due = null; cb?.(0) },
  }
}

afterEach(() => setFrameWindow(null))

describe('frameClock', () => {
  it("runs the callbacks on the picture's window, and back on this one", () => {
    const own: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { own.push(cb); return own.length })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const out = fakeWindow()
    const seen: string[] = []
    requestFrame(() => seen.push('a'))
    expect(own).toHaveLength(1)
    // The output window takes over: this window's pending frame is dropped, the popup's asked.
    setFrameWindow(out as unknown as Window)
    expect(out.requestAnimationFrame).toHaveBeenCalledOnce()
    out.fire()
    expect(seen).toEqual(['a'])
    const id = requestFrame(() => seen.push('b'))
    cancelFrame(id)
    requestFrame(() => seen.push('c'))
    out.fire()
    expect(seen).toEqual(['a', 'c'])
    // Minimized, it gives no frames: they come from this window until it is shown again.
    out.document.visibilityState = 'hidden'
    requestFrame(() => seen.push('m'))
    own[own.length - 1](0)
    expect(seen).toEqual(['a', 'c', 'm'])
    out.document.visibilityState = 'visible'
    seen.length = 0
    seen.push('a', 'c')
    // Closed: frames come from this window again.
    requestFrame(() => seen.push('d'))
    setFrameWindow(null)
    expect(out.cancelAnimationFrame).toHaveBeenCalled()
    own[own.length - 1](0)
    expect(seen).toEqual(['a', 'c', 'd'])
    vi.unstubAllGlobals()
  })
})
