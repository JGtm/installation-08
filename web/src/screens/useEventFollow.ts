// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useEventFollow — the transport's "Event follow" checkbox and the "Following" chip (Jordan,
 * 2026-12-10, replacing the Finder mode of cdd1bc53).
 *
 * The checkbox is a persisted viewer preference (`EVENT_FOLLOW_KEY`, `replayPreferences`), on by
 * default. Checked, a timeline mark's click seeks to the event and the orbit camera rides the
 * event's object (a grenade from the throw to the blast, a kill's victim, a pickup's player, the
 * Oddball); unchecked, the click only seeks. Stepping with `[` and `]` only seeks either way: the
 * view stays as it was. A tool's reach (`frameLedgerEvent`, `theater.mjs clip`) always frames and
 * never touches the setting.
 *
 * While the camera is on an event a reach framed, the page shows "Following: <what>" with "Back to
 * my view", which puts back the camera mode and followed player from before the first such reach.
 * A camera or player choice of the user's own takes over: the chip goes, the setting stays.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import type { SceneObject } from '../features/match-replay/scene3d/cameraScript3d'
import type { CameraMode3d } from '../features/match-replay/scene3d/replayScene3d'
import type { SceneView3d } from '../features/match-replay/scene3d/topDownLogic'
import { persistPreference, readStoredFlag, subscribePreference } from '../features/match-replay/settings/replayPreferences'
import { matchPos } from './eventFinder'
import type { PlayerEvent } from './scrubMarks'

/** The checkbox's preference key, and its default (on). */
export const EVENT_FOLLOW_KEY = 'replay-event-follow'
export const EVENT_FOLLOW_DEFAULT = true

/**
 * How an event was reached: `pick`, a timeline mark's click (or the marks menu's pick); `step`,
 * `[` / `]` or the previous / next buttons; `tool`, a tool over CDP (`frameLedgerEvent`).
 */
export type ReachVia = 'pick' | 'step' | 'tool'

/**
 * frameEventSpec: what an event reached is framed with in the 3D view; null means seek only.
 * A step never frames; a pick frames only with Event follow checked; a tool's reach always does.
 * Framed, a match event rides its film object (`eventFinder.objectOf`) or turns around its place,
 * and a player's own kill, death or medal gets its place and object from the ledger's match
 * (`matchPos`). An event with no place anywhere is seek-only.
 */
export function frameEventSpec(
  p: { follow: boolean; via: ReachVia; view: SceneView3d; player: string | null; ledger: readonly LedgerEvent[] },
  event: PlayerEvent,
): { pos: { x: number; y: number; z: number }; object?: SceneObject } | null {
  if (p.view !== '3d' || p.via === 'step') return null
  if (p.via === 'pick' && !p.follow) return null
  if (event.pos) return { pos: event.pos, ...(event.object ? { object: event.object } : {}) }
  if (p.player && event.kind !== 'event') {
    const m = matchPos(p.ledger, event.kind, event.ms, p.player)
    if (m?.pos) return { pos: m.pos, ...(m.object ? { object: m.object } : {}) }
  }
  return null
}

/**
 * followingLabel: what the chip names after "Following:". The framed object decides it: a
 * grenade throw's flight is "<type> grenade" (the ledger's type, as the event's label carries it:
 * "Grenade throw (plasma): Alpha" gives "plasma grenade"), a detonation's "<type> detonation",
 * another flight "<type> projectile"; a player is his name; the Oddball, a flag, the bomb and a
 * vehicle are named as such. An event framed at its place only is its label's head ("Zone
 * captured").
 */
export function followingLabel(event: PlayerEvent, object: SceneObject | undefined, nameOfXuid: (xuid: string) => string | null): string {
  const head = event.label.split(':')[0].trim()
  const sub = /\(([^)]+)\)/.exec(head)?.[1]?.trim()
  if (!object) return head || event.label
  switch (object.kind) {
    case 'projectile': {
      if (!sub) return event.ledgerKind === 'grenade' ? 'grenade' : 'projectile'
      if (/\bgrenade\b/.test(sub)) return `${sub.replace(/\s*\bgrenade\b\s*/, ' ').trim()} grenade`
      if (event.ledgerKind === 'grenade') return `${sub} grenade`
      if (event.ledgerKind === 'detonation') return `${sub} detonation`
      return `${sub} projectile`
    }
    case 'player': return nameOfXuid(object.xuid) ?? 'player'
    case 'ball': return 'Oddball'
    case 'flag': return 'flag'
    case 'bomb': return 'bomb'
    case 'vehicle': return 'vehicle'
  }
}

export interface EventFollow {
  /** The checkbox: a mark's click frames the event. Persisted, on by default. */
  enabled: boolean
  setEnabled: (on: boolean) => void
  /** What the camera follows since a reach framed it (the chip), null when nothing. */
  following: string | null
  /** A reach framed an event: show the chip; the view from before is remembered on the first one. */
  began: (what: string) => void
  /** The chip's button: the camera mode and followed player from before, and the chip goes. */
  backToMyView: () => void
  /** The camera mode the USER chose: it takes over (the chip goes), the setting stays. */
  userSetMode: (mode: CameraMode3d) => void
  /** The viewpoint the USER chose: the same rule. */
  userSetPov: (xuid: string | null) => void
}

export function useEventFollow(p: {
  mode: CameraMode3d
  player: string | null
  setMode: (mode: CameraMode3d) => void
  setPov: (xuid: string | null) => void
}): EventFollow {
  const { mode, player, setMode, setPov } = p
  const [enabled, setEnabledState] = useState(() => readStoredFlag(EVENT_FOLLOW_KEY, EVENT_FOLLOW_DEFAULT))
  useEffect(() => subscribePreference(EVENT_FOLLOW_KEY, (raw) => setEnabledState(raw === 'true')), [])
  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on)
    persistPreference(EVENT_FOLLOW_KEY, String(on))
  }, [])

  const [following, setFollowing] = useState<string | null>(null)
  const saved = useRef<{ mode: CameraMode3d; player: string | null } | null>(null)

  // Called before the reach switches the camera, so `mode` and `player` are the view from before.
  const began = useCallback((what: string) => {
    if (!saved.current) saved.current = { mode, player }
    setFollowing(what)
  }, [mode, player])
  const clear = useCallback(() => {
    saved.current = null
    setFollowing(null)
  }, [])
  const backToMyView = useCallback(() => {
    const was = saved.current
    clear()
    if (!was) return
    if (was.mode !== mode) setMode(was.mode)
    if (was.player !== player) setPov(was.player)
  }, [clear, mode, player, setMode, setPov])
  const userSetMode = useCallback((m: CameraMode3d) => {
    clear()
    setMode(m)
  }, [clear, setMode])
  const userSetPov = useCallback((x: string | null) => {
    clear()
    setPov(x)
  }, [clear, setPov])

  return { enabled, setEnabled, following, began, backToMyView, userSetMode, userSetPov }
}
