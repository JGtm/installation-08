// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayMapObjectives } from '@/lib/api/types'

import { normalizeMapObjectives } from './objectivesLayer'

describe('normalizeMapObjectives', () => {
  it("carries a zone's served heights (the hill wall's span) and type id, and 0 for a marker", () => {
    const mo = {
      zones: [{ role: 'hill', team: -1, x: 1, y: 2, z: 3, family: 'cylinder', radius: 4, fwdX: 1, fwdY: 0, upZ: 2.5, downZ: 0.75, typeId: 1818458590 }],
      markers: [{ role: 'flag_spawn', team: 0, x: 0, y: 0, z: 0 }],
    } as ReplayMapObjectives
    const [zone, marker] = normalizeMapObjectives(mo)
    expect(zone).toMatchObject({ kind: 'zone', family: 'cylinder', radius: 4, upZ: 2.5, downZ: 0.75, typeId: 1818458590 })
    expect(marker).toMatchObject({ kind: 'marker', upZ: 0, downZ: 0, typeId: 0 })
  })

  it('reads a zone served without heights or type id as 0, never NaN', () => {
    const mo = { zones: [{ role: 'hill', team: -1, x: 0, y: 0, z: 0, family: 'box', halfX: 1, halfY: 1, fwdX: 1, fwdY: 0 }] } as unknown as ReplayMapObjectives
    const [zone] = normalizeMapObjectives(mo)
    expect(zone.upZ).toBe(0)
    expect(zone.downZ).toBe(0)
    expect(zone.typeId).toBe(0)
  })
})
