// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ReplayDocument } from '@/lib/api/types'
import { testReplayDoc } from '../test/testDoc'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { carriedUseSoundEvents } from './carriedUseSound'
import { EQUIPMENT_WORLD_TWINS, withWorldTwins, worldTwinOf } from './equipmentWorldTwin'
import { meleeKillIsHeard } from './replaySound'
import { soundEvent } from './replaySoundVariants'

describe('equipment world twins: the followed player hears the _player event, others the _nonplayer one', () => {
  it('a placed (another player\'s) gesture takes its world twin with the twin\'s own takes', () => {
    const e = worldTwinOf(soundEvent(100, 'grapple_fire', { x: 1, y: 2 }))
    expect(e).toMatchObject({ ms: 100, stem: 'grapple_fire_world', at: { x: 1, y: 2 } })
    expect(e.variants).toEqual(['grapple_fire_world', 'grapple_fire_world_v2', 'grapple_fire_world_v3'])
    // A single-take twin carries no variants of the player stem.
    expect(worldTwinOf(soundEvent(0, 'camo_deactivate', { x: 0, y: 0 })).variants).toBeUndefined()
  })

  it('the followed player\'s own (unplaced) gesture keeps the player event; an untwinned stem is unchanged', () => {
    const own = soundEvent(0, 'thruster_activate')
    const wall = soundEvent(0, 'wall_activate', { x: 1, y: 1 })
    expect(withWorldTwins([own, wall])).toEqual([own, wall])
    expect(withWorldTwins([soundEvent(0, 'thruster_activate', { x: 1, y: 1 })])[0].stem).toBe('thruster_activate_world')
  })

  it('every twin is its stem plus _world', () => {
    for (const [stem, twin] of Object.entries(EQUIPMENT_WORLD_TWINS)) expect(twin).toBe(`${stem}_world`)
  })
})

describe('the Threat Sensor plays its player event for the followed player only', () => {
  const doc = (): ReplayDocumentReady =>
    testReplayDoc({
      frameIntervalMs: 100,
      frameCount: 50,
      tracks: [
        { slot: 1, team: 0, xuid: 'A', startFrame: 0, endFrame: 40, points: [{ t: 0, x: 3, y: 4, h: 0 }] },
        { slot: 2, team: 1, xuid: 'B', startFrame: 0, endFrame: 40, points: [{ t: 0, x: 9, y: 9, h: 0 }] },
      ],
      abilityLabels: { '8': { family: 'sensor' } },
      carriedEquipment: [
        { slot: 1, r: 8, t0: 0, t1: 40, energy: [], uses: [10] },
        { slot: 2, r: 8, t0: 0, t1: 40, energy: [], uses: [20] },
      ],
    } as unknown as Partial<ReplayDocument>)

  it('followed A: A\'s use is sensor_activate_player unplaced, B\'s the world event placed', () => {
    const out = carriedUseSoundEvents(doc(), 'A')
    expect(out.map((e) => [e.stem, e.at])).toEqual([
      ['sensor_activate_player', undefined],
      ['sensor_activate', { x: 9, y: 9 }],
    ])
    expect(out[0].variants).toEqual(['sensor_activate_player', 'sensor_activate_player_v2', 'sensor_activate_player_v3'])
  })

  it('no followed player: every use is the world event', () => {
    expect(carriedUseSoundEvents(doc(), null).map((e) => e.stem)).toEqual(['sensor_activate', 'sensor_activate'])
  })
})

describe('the melee kill confirm is the killer\'s own HUD sound', () => {
  it('sounds only for the followed player\'s own melee kills', () => {
    expect(meleeKillIsHeard({ xuid: 'A' }, 'A')).toBe(true)
    expect(meleeKillIsHeard({ xuid: 'B' }, 'A')).toBe(false)
    expect(meleeKillIsHeard({ xuid: 'A' }, null)).toBe(false)
  })
})
