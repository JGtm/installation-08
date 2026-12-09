// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * gpuHeartbeat3d.ts — THE PAGE'S HEARTBEAT TO THE APP HOST WHILE A MATCH SHOWS.
 *
 * A GPU-process hang holds this page's main thread inside a GL call; nothing here can run until
 * the GPU process dies, which Chromium's watchdog does only after about 93 s (four hangs on
 * 2026-12-04). So the page beats to the host (`it3dGpuHeartbeat`, cmd window_gpu_heartbeat_windows.go)
 * about once a second from the picture's own frames, and the host ends its GPU process after 30 s
 * of silence; the context loss then takes the faster recovery (`gpuRecovery3d`).
 *
 * The beat is armed only while the match is ready (never during a load) and a window of this page
 * gives frames. When none does (the main window hidden and the output window closed or hidden),
 * the page says so at once (disarmed), so a minimized app never looks hung.
 */
import { framesExpected, onFrameWindowChange, requestFrame } from '../../../lib/frameClock'

declare global {
  interface Window {
    /** App shell: the heartbeat (armed, the shown match, when it became ready in ms since the epoch). */
    it3dGpuHeartbeat?: (armed: boolean, matchId: string, readyAt: number) => unknown
  }
}

/** How often an armed beat goes out (ms). */
export const BEAT_MS = 1000

/** The part of `window.__it3dState` the beat reads. */
export type BeatState = { route?: string; matchId?: string; match?: { stage: string }; at?: number } | undefined

export type Beat = { armed: boolean; matchId: string; readyAt: number }

/**
 * beatOf — what to tell the host: armed while a match is ready on the match route and frames come;
 * `readyAt` is when the state last changed into ready (kept across beats by the caller).
 */
export function beatOf(state: BeatState, frames: boolean, readyAt: number): Beat {
  const ready = !!state && state.route === 'match' && state.match?.stage === 'ready' && !!state.matchId
  return { armed: ready && frames, matchId: ready ? state!.matchId! : '', readyAt: ready ? readyAt : 0 }
}

let installed = false

/** installGpuHeartbeat — starts the beat once per page (in the app window only). */
export function installGpuHeartbeat(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  let lastSent = 0
  let lastArmed = false
  let readyKey = ''
  let readyAt = 0
  const send = (frames: boolean, now: number) => {
    const host = window.it3dGpuHeartbeat
    if (!host) return
    const state = (window as Window & { __it3dState?: BeatState }).__it3dState
    // When this match became ready: the state's change time at the first ready seen.
    const key = state?.match?.stage === 'ready' ? `${state.matchId}` : ''
    if (key !== readyKey) {
      readyKey = key
      readyAt = key ? (state?.at ?? Date.now()) : 0
    }
    const beat = beatOf(state, frames, readyAt)
    // Armed: every BEAT_MS. Disarmed: once, at the change.
    if (beat.armed ? now - lastSent < BEAT_MS : !lastArmed) return
    lastSent = now
    lastArmed = beat.armed
    try { void host(beat.armed, beat.matchId, beat.readyAt) } catch { /* the host is going away */ }
  }
  const tick = (now: number) => {
    send(true, now)
    requestFrame(tick)
  }
  requestFrame(tick)
  // No window gives frames any more: disarm now, before the frames stop.
  const check = () => { if (!framesExpected()) send(false, performance.now()) }
  document.addEventListener('visibilitychange', check)
  onFrameWindowChange(check)
}
