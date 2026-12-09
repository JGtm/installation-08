// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useFinderMode — the event finder's MODE: an explicit toggle, OFF in every new session and not
 * remembered. While on, reaching an event (a mark's click, `[` or `]`) frames it with the orbit
 * camera riding its object; while off, a reach only seeks, so a first-person scrubber is never
 * yanked into orbit. Turning it on remembers the camera's mode and viewpoint; turning it off
 * puts both back. A camera choice of the user's own while it is on wins: the mode turns off and
 * does not restore.
 */
import { useCallback, useRef, useState, type RefObject } from 'react'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import type { SceneObject } from '../features/match-replay/scene3d/cameraScript3d'
import type { CameraMode3d } from '../features/match-replay/scene3d/replayScene3d'
import type { SceneView3d } from '../features/match-replay/scene3d/topDownLogic'
import { matchPos } from './eventFinder'
import type { PlayerEvent } from './scrubMarks'

/**
 * frameEventSpec: what an event reached is framed with, while Finder is on and the 3D view is
 * up; null means seek only. A match event carries its place; a player's own kill, death or medal
 * gets its place from the ledger's match (`matchPos`); an event with no place anywhere (or in
 * the 2D view, or with Finder off) is seek-only.
 */
export function frameEventSpec(
  p: { on: boolean; view: SceneView3d; player: string | null; ledger: readonly LedgerEvent[]; fps: number },
  event: PlayerEvent,
): { pos: { x: number; y: number; z: number }; object?: SceneObject } | null {
  if (!p.on || p.view !== '3d') return null
  if (event.pos) return { pos: event.pos, ...(event.object ? { object: event.object } : {}) }
  if (p.player && event.kind !== 'event') {
    const m = matchPos(p.ledger, event.kind, event.ms, p.player)
    if (m?.pos) return { pos: m.pos, ...(m.object ? { object: m.object } : {}) }
  }
  return null
}

export interface FinderMode {
  on: boolean
  /** `on` as a ref: current even in the same tick an enable lands (a callback that enabled it
   *  and then reaches an event in one go). */
  onRef: RefObject<boolean>
  /** The bar's button: on remembers the camera's mode and viewpoint, off restores them. */
  toggle: () => void
  /** Turn it on without touching the camera (a tool framing one of its events). */
  enable: () => void
  /** The camera mode the USER chose: while Finder is on, the choice wins and Finder turns off
   *  without restoring. */
  userSetMode: (mode: CameraMode3d) => void
  /** The viewpoint the USER chose: the same rule. */
  userSetPov: (xuid: string | null) => void
}

export function useFinderMode(p: {
  mode: CameraMode3d
  player: string | null
  setMode: (mode: CameraMode3d) => void
  setPov: (xuid: string | null) => void
}): FinderMode {
  const [on, setOn] = useState(false)
  const onRef = useRef(false)
  const saved = useRef<{ mode: CameraMode3d; player: string | null } | null>(null)
  const { mode, player, setMode, setPov } = p
  const off = useCallback(
    (restore: boolean) => {
      onRef.current = false
      setOn(false)
      const was = saved.current
      saved.current = null
      if (restore && was) {
        if (was.mode !== mode) setMode(was.mode)
        if (was.player !== player) setPov(was.player)
      }
    },
    [mode, player, setMode, setPov],
  )
  const onIt = useCallback(() => {
    saved.current = { mode, player }
    onRef.current = true
    setOn(true)
  }, [mode, player])
  const toggle = useCallback(() => (on ? off(true) : onIt()), [on, off, onIt])
  const enable = useCallback(() => {
    if (!on) onIt()
  }, [on, onIt])
  const userSetMode = useCallback(
    (m: CameraMode3d) => {
      if (on) off(false)
      setMode(m)
    },
    [on, off, setMode],
  )
  const userSetPov = useCallback(
    (x: string | null) => {
      if (on) off(false)
      setPov(x)
    },
    [on, off, setPov],
  )
  return { on, onRef, toggle, enable, userSetMode, userSetPov }
}
