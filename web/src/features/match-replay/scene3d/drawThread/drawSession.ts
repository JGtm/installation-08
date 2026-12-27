// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * drawSession.ts — ONE DRAW THREAD FOR ONE MATCH, ended with it.
 *
 * The thread holds everything a match loads: the renderer, its programs, the map, the models. It used
 * to be kept for the next match, and with it whatever still pointed at an earlier one (a callback, a
 * list, a cache): each one found was let go of, and the next one kept a whole match again. Ended with
 * its match, a thread leaves nothing behind, whoever held it. The canvas goes with it: one is handed to
 * a worker once.
 *
 * A thread started before any match (`handOver` for something else) is the first match's.
 */
import { noteWarmed } from '../../ui/hudPaintKinds'
import { MirrorPage, type MirrorOp } from './mirrorDom'
import type { FromWorker, ToWorker } from './protocol'
import { drawLockName, earlierThreadGone } from './threadLock'

export interface DrawSession {
  readonly canvas: HTMLCanvasElement
  readonly labels: HTMLDivElement
  /** The match's number, 0 before it opens: what the thread says carries it. */
  match: number
  /** The shown match's listener, null while none is open. */
  hear: ((m: FromWorker) => void) | null
  /** An error no code of the thread caught. */
  failed: ((message: string) => void) | null
  /** Whether the thread ever spoke (its script loaded). */
  spoke: boolean
  post(m: ToWorker, transfer?: Transferable[]): void
  /**
   * The match is over: the thread is ended with the match still open. Never told to close it first: a
   * thread that was ending its own workers as it was ended itself never went away, and kept the match's
   * memory (6 GB) for the life of the app.
   */
  end(): void
  /** The canvas for the thread, once; null when it already has it. */
  handOver(): OffscreenCanvas | null
}

let current: DrawSession | null = null

const newWorker = () => new Worker(new URL('./drawWorker.ts', import.meta.url), { type: 'module', name: 'draw' })

/** drawSession: the draw thread for the next match: the one already started while no match is on it, else a new one. */
export function drawSession(start: () => Worker = newWorker): DrawSession {
  if (current?.match === 0) return current
  // The thread before this one, of this page or the page before: a match waits for its memory to be gone.
  // Asked before this thread takes the lock itself; what is said to it until then waits, in order.
  const lock = drawLockName()
  const gone = earlierThreadGone(lock)
  const worker = start()
  let held: [ToWorker, Transferable[]][] | null = null
  if (lock && gone) {
    worker.postMessage({ type: 'hold', lock } satisfies ToWorker)
    held = []
    void gone.then(() => {
      const waiting = held ?? []
      held = null
      for (const [m, transfer] of waiting) worker.postMessage(m, transfer)
    })
  }
  const canvas = document.createElement('canvas')
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'contain', background: '#000', touchAction: 'none' })
  const labels = document.createElement('div')
  Object.assign(labels.style, { position: 'absolute', inset: '0', pointerEvents: 'none' })
  const stage = document.createElement('div')
  document.body.appendChild(stage)
  const mirror = new MirrorPage(labels, stage)
  let handed = false
  // A page that goes away (a reload after a lost graphics context, a map tried again) ends the thread
  // itself: left to the browser, a match open at that moment was still in memory half a minute later.
  // The next page waits for it to be gone (`threadLock`).
  const leaving = (e: PageTransitionEvent) => { if (!e.persisted) worker.terminate() }
  const session: DrawSession = {
    canvas, labels, match: 0, hear: null, failed: null, spoke: false,
    post: (m, transfer = []) => { if (held) held.push([m, transfer]); else worker.postMessage(m, transfer) },
    end: () => {
      // Nothing of the page's points at the thread or its canvas afterwards.
      worker.onmessage = worker.onerror = null
      worker.terminate()
      window.removeEventListener('pagehide', leaving)
      session.hear = session.failed = null
      held = null
      for (const el of [canvas, labels, stage]) el.remove()
      if (current === session) current = null
    },
    handOver: () => {
      if (handed) return null
      handed = true
      return canvas.transferControlToOffscreen()
    },
  }
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    session.spoke = true
    const play = (ops: readonly MirrorOp[]) => {
      const sizes = mirror.play(ops)
      if (sizes.length > 0) session.post({ type: 'sizes', sizes })
    }
    if (data.type === 'frame') play(data.frame.dom)
    else if (data.type === 'labels') {
      play(data.dom)
      if (data.warm) noteWarmed([labels])
    }
    if (data.match === session.match) session.hear?.(data)
  }
  worker.onerror = (e) => {
    console.error('draw thread:', e.message, e.filename, e.lineno)
    session.failed?.(e.message)
    // Never started (its script did not load): the next view tries a new one.
    if (!session.spoke) session.end()
  }
  window.addEventListener('pagehide', leaving)
  current = session
  return session
}

/** dropDrawSession forgets the thread (tests). */
export function dropDrawSession(): void {
  current = null
}
