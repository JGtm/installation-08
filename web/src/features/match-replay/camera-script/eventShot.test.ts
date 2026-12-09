// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { CameraScript } from '../scene3d/cameraScript3d'
import type { EventShot } from '../scene3d/cameraScriptStore'
import { applyEventShot, eventShotKeys } from './eventShot'

const script = (keys: CameraScript['keys'] = []): CameraScript => ({ version: 1, matchId: 'm', name: 's', keys })

const place: EventShot = {
  eventMs: 43600,
  center: [19.6, -2.83, 2.2],
  positions: [[20.4, -3.3, 2.7], [20.5, -2.8, 2.7], [20.4, -2.3, 2.7]],
  object: null,
  bodyCenter: 0.345,
}

describe('eventShotKeys', () => {
  it('pins a place shot to the world, looking at the event, 1.5 s either side', () => {
    const keys = eventShotKeys(place, script())
    expect(keys.map((k) => k.t)).toEqual([42100, 43600, 45100])
    expect(keys[1]).toEqual({ t: 43600, pos: { at: 'world', point: [20.5, -2.8, 2.7] }, look: { at: 'world', point: [19.6, -2.83, 2.2] } })
    expect(keys[0].ease).toBeUndefined()
  })

  it('rides a followed player: offsets from the feet, looking at the body', () => {
    const keys = eventShotKeys({ ...place, object: { kind: 'player', xuid: 'A' }, center: [10, 10, 1.345], positions: [[11, 10, 1.845], [11, 10, 1.845], [11, 10, 1.845]] }, script())
    expect(keys[0].pos).toEqual({ at: 'player', xuid: 'A', offset: [1, 0, expect.closeTo(0.845, 6)] })
    expect(keys[0].look).toEqual({ at: 'player', xuid: 'A' })
  })

  it('rides any other object through object points', () => {
    const grenade = { kind: 'projectile' as const, index: 4, by: 'A' }
    const keys = eventShotKeys({ ...place, object: grenade }, script())
    expect(keys[1].pos).toEqual({ at: 'object', object: grenade, offset: [expect.closeTo(0.9, 6), expect.closeTo(0.03, 6), expect.closeTo(0.5, 6)] })
    expect(keys[1].look).toEqual({ at: 'object', object: grenade })
    // The script's validator keeps an object point as it is.
    const res = applyEventShot(script(), { ...place, object: grenade })
    expect(res.ok && res.script.keys[1].pos).toEqual(keys[1].pos)
  })

  it('cuts in when the script already has a key before the shot', () => {
    const earlier = { t: 10000, pos: { at: 'world' as const, point: [0, 0, 0] as [number, number, number] }, look: { at: 'world' as const, point: [1, 0, 0] as [number, number, number] } }
    const res = applyEventShot(script([earlier]), place)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.keys.map((k) => [k.t, k.ease])).toEqual([[10000, undefined], [42100, 'cut'], [43600, undefined], [45100, undefined]])
  })

  it('refuses a script with a clock', () => {
    const res = applyEventShot({ ...script(), clock: { startMs: 0, rates: [{ s: 0, rate: 1, ease: 'smooth' }] } }, place)
    expect(res.ok).toBe(false)
  })
})
