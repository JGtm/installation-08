// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import type { CameraMode3d } from '../features/match-replay/scene3d/replayScene3d'
import { EVENT_FOLLOW_KEY, followingLabel, frameEventSpec, useEventFollow } from './useEventFollow'
import type { PlayerEvent } from './scrubMarks'

interface CamProps { mode: CameraMode3d; player: string | null }

function setup(initial: CamProps = { mode: 'fp', player: 'a' }) {
  const setMode = vi.fn()
  const setPov = vi.fn()
  const h = renderHook((p: CamProps) => useEventFollow({ ...p, setMode, setPov }), { initialProps: initial })
  return { ...h, setMode, setPov }
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('useEventFollow', () => {
  it('is on by default, and the choice is persisted', () => {
    const { result, unmount } = setup()
    expect(result.current.enabled).toBe(true)
    act(() => result.current.setEnabled(false))
    expect(result.current.enabled).toBe(false)
    expect(window.localStorage.getItem(EVENT_FOLLOW_KEY)).toBe('false')
    unmount()
    expect(setup().result.current.enabled).toBe(false)
  })

  it('"Back to my view" restores the camera mode and followed player from before the first reach', () => {
    const { result, rerender, setMode, setPov } = setup({ mode: 'fp', player: 'a' })
    act(() => result.current.began('plasma grenade'))
    expect(result.current.following).toBe('plasma grenade')
    // The reach put the orbit camera on the event, and the user's view then moved on.
    rerender({ mode: 'orbit', player: 'b' })
    // A second reach while following keeps the view from before the first.
    act(() => result.current.began('Bravo'))
    expect(result.current.following).toBe('Bravo')
    act(() => result.current.backToMyView())
    expect(result.current.following).toBeNull()
    expect(setMode).toHaveBeenLastCalledWith('fp')
    expect(setPov).toHaveBeenLastCalledWith('a')
  })

  it("a camera or player choice of the user's own takes over: the chip goes, the setting stays", () => {
    const { result, setMode, setPov } = setup()
    act(() => result.current.began('frag grenade'))
    act(() => result.current.userSetMode('tp'))
    expect(result.current.following).toBeNull()
    expect(result.current.enabled).toBe(true)
    expect(setMode).toHaveBeenLastCalledWith('tp')
    expect(window.localStorage.getItem(EVENT_FOLLOW_KEY)).toBeNull()

    act(() => result.current.began('frag grenade'))
    act(() => result.current.userSetPov(null))
    expect(result.current.following).toBeNull()
    expect(result.current.enabled).toBe(true)
    expect(setPov).toHaveBeenLastCalledWith(null)

    // Nothing to go back to: the button does not touch the camera.
    setMode.mockClear()
    setPov.mockClear()
    act(() => result.current.backToMyView())
    expect(setMode).not.toHaveBeenCalled()
    expect(setPov).not.toHaveBeenCalled()
  })
})

describe('frameEventSpec', () => {
  const ledger: LedgerEvent[] = [
    { id: 'k1', kind: 'kill', frame: 210, ms: 7000, actor: { xuid: 'a' }, target: { xuid: 'b' }, pos: { x: 1, y: 2, z: 3, from: 'event' } },
  ]
  const playerKill: PlayerEvent = { kind: 'kill', ms: 7000, label: 'Kill: Bravo (BR75)' }
  const grenade: PlayerEvent = {
    kind: 'event', ledgerKind: 'grenade', ms: 4000, label: 'Grenade throw (plasma): Alpha', pos: { x: 1, y: 1, z: 1 },
    object: { kind: 'projectile', index: 12, by: 'a' },
  }
  const zone: PlayerEvent = { kind: 'event', ledgerKind: 'zoneCaptured', ms: 6000, label: 'Zone captured', pos: { x: 7, y: 8, z: 9 } }
  const base = { follow: true, view: '3d' as const, player: 'a', ledger }

  it('a mark click with Event follow checked rides the event\'s object', () => {
    expect(frameEventSpec({ ...base, via: 'pick' }, grenade))
      .toEqual({ pos: { x: 1, y: 1, z: 1 }, object: { kind: 'projectile', index: 12, by: 'a' } })
    expect(frameEventSpec({ ...base, via: 'pick' }, zone)).toEqual({ pos: { x: 7, y: 8, z: 9 } })
    // A player's own kill: its place and the victim from the ledger's match.
    expect(frameEventSpec({ ...base, via: 'pick' }, playerKill))
      .toEqual({ pos: { x: 1, y: 2, z: 3, from: 'event' }, object: { kind: 'player', xuid: 'b' } })
    expect(frameEventSpec({ ...base, via: 'pick', player: 'b' }, playerKill)).toBeNull()
  })

  it('a step only seeks, checked or not', () => {
    expect(frameEventSpec({ ...base, via: 'step' }, grenade)).toBeNull()
    expect(frameEventSpec({ ...base, follow: false, via: 'step' }, grenade)).toBeNull()
  })

  it('a mark click with Event follow unchecked only seeks', () => {
    expect(frameEventSpec({ ...base, follow: false, via: 'pick' }, grenade)).toBeNull()
    expect(frameEventSpec({ ...base, follow: false, via: 'pick' }, playerKill)).toBeNull()
  })

  it("a tool's reach (frameLedgerEvent) frames with the setting off", () => {
    expect(frameEventSpec({ ...base, follow: false, via: 'tool' }, grenade))
      .toEqual({ pos: { x: 1, y: 1, z: 1 }, object: { kind: 'projectile', index: 12, by: 'a' } })
  })

  it('never frames in 2D', () => {
    expect(frameEventSpec({ ...base, view: 'top', via: 'pick' }, grenade)).toBeNull()
    expect(frameEventSpec({ ...base, view: 'top', via: 'tool' }, grenade)).toBeNull()
  })
})

describe('followingLabel', () => {
  const nameOf = (xuid: string) => (xuid === 'b' ? 'Bravo' : null)
  it('names the framed object', () => {
    const throwEvent: PlayerEvent = { kind: 'event', ledgerKind: 'grenade', ms: 0, label: 'Grenade throw (plasma): Alpha' }
    expect(followingLabel(throwEvent, { kind: 'projectile', index: 1 }, nameOf)).toBe('plasma grenade')
    const det: PlayerEvent = { kind: 'event', ledgerKind: 'detonation', ms: 0, label: 'Detonation (frag): Alpha' }
    expect(followingLabel(det, { kind: 'projectile', index: 1 }, nameOf)).toBe('frag detonation')
    const pickup: PlayerEvent = { kind: 'event', ledgerKind: 'pickup', ms: 0, label: 'Pickup (grenade plasma): Bravo' }
    expect(followingLabel(pickup, { kind: 'projectile', index: 1 }, nameOf)).toBe('plasma grenade')
    expect(followingLabel(pickup, { kind: 'player', xuid: 'b' }, nameOf)).toBe('Bravo')
    expect(followingLabel(pickup, { kind: 'ball' }, nameOf)).toBe('Oddball')
    const zone: PlayerEvent = { kind: 'event', ledgerKind: 'zoneCaptured', ms: 0, label: 'Zone captured: team 1' }
    expect(followingLabel(zone, undefined, nameOf)).toBe('Zone captured')
  })
})
