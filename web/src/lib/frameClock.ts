// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * frameClock — the page's per-frame callbacks for playback and drawing (the playback loop, the
 * broadcast motion, the 3D view's draw, the HUD's tick), run on the window that shows the
 * picture. Normally that is this window. While the broadcast output window holds the picture
 * (`broadcastOutput`), its own `requestAnimationFrame` drives them, so the picture keeps its rate
 * when the control window is covered, minimized or on a monitor with another refresh rate, and
 * paces to the monitor the output is on.
 *
 * Each request is one real frame request on that window, as `requestAnimationFrame` would make;
 * switching windows moves the pending ones. Every callback gets this window's
 * `performance.now()`, never the frame's own timestamp: two windows' timestamps count from
 * different origins.
 */

type FrameCallback = (now: number) => void

interface Pending {
  cb: FrameCallback
  /** The window the frame was asked of (null: this one) and its request id there. */
  on: Window | null
  raf: number
}

const pending = new Map<number, Pending>()
let nextId = 1
/** The window whose frames drive the callbacks; null: this one. */
let target: Window | null = null

/** The window to ask: the target while it is open and shown (a minimized one gives no frames). */
function frameWindow(): Window | null {
  if (!target || target.closed) return null
  try {
    return target.document.visibilityState === 'hidden' ? null : target
  } catch {
    return null
  }
}

function schedule(id: number, p: Pending): void {
  const on = frameWindow()
  const fire = () => {
    pending.delete(id)
    p.cb(performance.now())
  }
  p.on = on
  p.raf = on ? on.requestAnimationFrame(fire) : requestAnimationFrame(fire)
}

function unschedule(p: Pending): void {
  try {
    if (p.on) p.on.cancelAnimationFrame(p.raf)
    else cancelAnimationFrame(p.raf)
  } catch { /* a closed window: its frame never comes */ }
}

/** requestFrame — `cb` at the next frame of the picture's window. */
export function requestFrame(cb: FrameCallback): number {
  const id = nextId++
  const p: Pending = { cb, on: null, raf: 0 }
  pending.set(id, p)
  schedule(id, p)
  return id
}

/** cancelFrame — drops a callback asked for with `requestFrame`. */
export function cancelFrame(id: number): void {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  unschedule(p)
}

/** setFrameWindow — the window whose frames drive the callbacks from now on (null: this one). */
export function setFrameWindow(win: Window | null): void {
  if (win === target) return
  target = win
  refreshFrameWindow()
}

/**
 * refreshFrameWindow — re-asks every pending frame of the window that gives frames now: call it
 * when the target is minimized or shown again (a hidden window's frames never come, so its
 * callbacks move to this window meanwhile).
 */
export function refreshFrameWindow(): void {
  for (const [id, p] of pending) {
    unschedule(p)
    schedule(id, p)
  }
  for (const fn of frameWindowListeners) fn()
}

/** framesExpected — some window of this page gives frames now: the output window shown, or this one. */
export function framesExpected(): boolean {
  return frameWindow() !== null || typeof document === 'undefined' || document.visibilityState !== 'hidden'
}

const frameWindowListeners = new Set<() => void>()

/** onFrameWindowChange — `fn` whenever the window giving frames may have changed; returns the stopper. */
export function onFrameWindowChange(fn: () => void): () => void {
  frameWindowListeners.add(fn)
  return () => { frameWindowListeners.delete(fn) }
}
