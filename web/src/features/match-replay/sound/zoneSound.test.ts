// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { zoneSoundEvents } from './zoneSound'

/** A Strongholds-like document: two zones, owner spans only, no gauge and no placed geometry. */
function docOf(objectives: { t: number; stat: string; xuid: string }[]): ReplayDocumentReady {
  return {
    frameIntervalMs: 100,
    objectives,
    tracks: [],
    zoneStates: [
      { zoneRef: 0, spans: [{ t0: 0, t1: 99, owner: null }, { t0: 100, t1: 199, owner: 0 }, { t0: 200, t1: 300, owner: 1 }] },
      { zoneRef: 1, spans: [{ t0: 0, t1: 149, owner: null }, { t0: 150, t1: 300, owner: 1 }] },
    ],
  } as unknown as ReplayDocumentReady
}

const captured = (events: { ms: number; stem: string }[]) =>
  events.filter((e) => e.stem.startsWith('objective_zone_captured')).map((e) => [e.ms, e.stem])

describe('zoneSoundEvents: captures the actions do not date', () => {
  it('sounds every owner change to a side, on the followed side', () => {
    expect(captured(zoneSoundEvents(docOf([]), 0))).toEqual([
      [10_000, 'objective_zone_captured_team'],
      [15_000, 'objective_zone_captured_enemy'],
      [20_000, 'objective_zone_captured_enemy'],
    ])
  })
  it('leaves a capture a zone_captures action dates to objectiveSound', () => {
    const dated = [{ t: 101, stat: 'zone_captures', xuid: 'a' }, { t: 150, stat: 'zone_captures', xuid: 'b' }]
    expect(captured(zoneSoundEvents(docOf(dated), 0))).toEqual([[20_000, 'objective_zone_captured_enemy']])
  })
  it('stays silent without a followed side', () => {
    expect(captured(zoneSoundEvents(docOf([]), null))).toEqual([])
  })
})
