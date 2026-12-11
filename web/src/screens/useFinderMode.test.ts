// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import type { CameraMode3d } from '../features/match-replay/scene3d/replayScene3d'
import { frameEventSpec, useFinderMode } from './useFinderMode'
import type { PlayerEvent } from './scrubMarks'

interface CamProps { mode: CameraMode3d; player: string | null }

function setup(initial: CamProps = { mode: 'fp', player: 'a' }) {
  const setMode = vi.fn()
  const setPov = vi.fn()
  const h = renderHook((p: CamProps) => useFinderMode({ ...p, setMode, setPov }), { initialProps: initial })
  return { ...h, setMode, setPov }
}

describe('useFinderMode', () => {
  it('is off in every new session', () => {
    const { result } = setup()
    expect(result.current.on).toBe(false)
    expect(result.current.onRef.current).toBe(false)
  })

  it('turning it on never touches the camera; turning it off restores the mode and viewpoint', () => {
    const { result, rerender, setMode, setPov } = setup()
    act(() => result.current.toggle())
    expect(result.current.on).toBe(true)
    expect(result.current.onRef.current).toBe(true)
    expect(setMode).not.toHaveBeenCalled()
    expect(setPov).not.toHaveBeenCalled()

    // While on, the reach put the orbit camera on the event and followed the object's player.
    rerender({ mode: 'orbit', player: 'b' })
    act(() => result.current.toggle())
    expect(result.current.on).toBe(false)
    expect(setMode).toHaveBeenLastCalledWith('fp')
    expect(setPov).toHaveBeenLastCalledWith('a')
  })

  it('a camera choice of the user\'s own while on wins: the mode turns off and does not restore', () => {
    const { result, rerender, setMode, setPov } = setup()
    act(() => result.current.toggle())
    act(() => result.current.userSetMode('tp'))
    expect(result.current.on).toBe(false)
    expect(setMode).toHaveBeenLastCalledWith('tp')
    expect(setPov).not.toHaveBeenCalled()

    // The user's choice is now the camera state: turning Finder back on remembers it, and
    // turning it off again restores it, not what came before.
    rerender({ mode: 'tp', player: 'a' })
    act(() => result.current.toggle())
    rerender({ mode: 'orbit', player: 'a' })
    act(() => result.current.toggle())
    expect(setMode).toHaveBeenLastCalledWith('tp')
  })

  it('user camera choices while off just pass through', () => {
    const { result, setMode, setPov } = setup()
    act(() => result.current.userSetMode('orbit'))
    act(() => result.current.userSetPov(null))
    expect(result.current.on).toBe(false)
    expect(setMode).toHaveBeenLastCalledWith('orbit')
    expect(setPov).toHaveBeenLastCalledWith(null)
  })

  it('enable turns it on without touching the camera, and is a no-op while on', () => {
    const { result, setMode, setPov } = setup()
    act(() => result.current.enable())
    expect(result.current.on).toBe(true)
    act(() => result.current.enable())
    expect(setMode).not.toHaveBeenCalled()
    expect(setPov).not.toHaveBeenCalled()
  })
})

describe('frameEventSpec', () => {
  const ledger: LedgerEvent[] = [
    { id: 'k1', kind: 'kill', frame: 210, ms: 7000, actor: { xuid: 'a' }, target: { xuid: 'b' }, pos: { x: 1, y: 2, z: 3, from: 'event' } },
  ]
  const playerKill: PlayerEvent = { kind: 'kill', ms: 7000, label: 'Kill: Bravo (BR75)' }
  const det: PlayerEvent = { kind: 'event', ledgerKind: 'detonation', ms: 5000, label: 'Detonation (frag): Bravo', pos: { x: 4, y: 5, z: 6 }, object: { kind: 'player', xuid: 'b' } }

  const zone: PlayerEvent = { kind: 'event', ledgerKind: 'zoneCapture', ms: 6000, label: 'Zone captured', pos: { x: 7, y: 8, z: 9 } }

  it('frames the event the camera reaches in 3D, never in 2D', () => {
    expect(frameEventSpec({ on: true, view: '3d', player: 'a', ledger, fps: 30 }, det))
      .toEqual({ pos: { x: 4, y: 5, z: 6 }, object: { kind: 'player', xuid: 'b' } })
    expect(frameEventSpec({ on: true, view: 'top', player: 'a', ledger, fps: 30 }, det)).toBeNull()
    expect(frameEventSpec({ on: false, view: 'top', player: 'a', ledger, fps: 30 }, det)).toBeNull()
  })

  it('with Finder off, a match event tied to a film object still rides it (a grenade mark\'s click follows the grenade)', () => {
    const grenade: PlayerEvent = {
      kind: 'event', ledgerKind: 'grenade', ms: 4000, label: 'Grenade (frag): Alpha', pos: { x: 1, y: 1, z: 1 },
      object: { kind: 'projectile', index: 12, by: 'a' },
    }
    expect(frameEventSpec({ on: false, view: '3d', player: 'b', ledger, fps: 30 }, grenade))
      .toEqual({ pos: { x: 1, y: 1, z: 1 }, object: { kind: 'projectile', index: 12, by: 'a' } })
    expect(frameEventSpec({ on: false, view: '3d', player: null, ledger, fps: 30 }, det))
      .toEqual({ pos: { x: 4, y: 5, z: 6 }, object: { kind: 'player', xuid: 'b' } })
    // No object: a place only, seek-only until Finder is on.
    expect(frameEventSpec({ on: false, view: '3d', player: 'a', ledger, fps: 30 }, zone)).toBeNull()
    expect(frameEventSpec({ on: true, view: '3d', player: 'a', ledger, fps: 30 }, zone)).toEqual({ pos: { x: 7, y: 8, z: 9 } })
    // The player's own kill mark never moves the camera with Finder off (the first-person scrubber).
    expect(frameEventSpec({ on: false, view: '3d', player: 'a', ledger, fps: 30 }, playerKill)).toBeNull()
  })

  it("gets a player's own kill its place from the ledger's match, and stays seek-only without one", () => {
    // The ledger's kill names the killer (a) as its actor; the orbit rides the victim (b).
    expect(frameEventSpec({ on: true, view: '3d', player: 'a', ledger, fps: 30 }, playerKill))
      .toEqual({ pos: { x: 1, y: 2, z: 3, from: 'event' }, object: { kind: 'player', xuid: 'b' } })
    expect(frameEventSpec({ on: true, view: '3d', player: 'b', ledger, fps: 30 }, playerKill)).toBeNull()
    expect(frameEventSpec({ on: true, view: '3d', player: 'a', ledger: [], fps: 30 }, playerKill)).toBeNull()
  })
})
