// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hud3d_logic.live.test.ts — `prepareHudLive` carried across the updates of a live match equals the
 * whole `prepareHud` at every update (hits, hit ticks, ammo tracking), appends and wholes alike.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { testReplayDoc } from '../test/testDoc'
import type { ReplayKill } from './killFeedLogic'
import { prepareHud, prepareHudLive, type HudLiveState } from './hud3d_logic'

type Track = ReplayDocumentReady['tracks'][number]
type Damage = ReplayDocumentReady['damages'][number]
type Read = ReplayDocumentReady['ammoReads'][number]

const life = (slot: number, xuid: string, team: number, from: number, to: number) =>
  ({ slot, team, xuid, startFrame: from, points: [{ t: from, x: 0, y: slot }, { t: to, x: 5, y: slot }] }) as unknown as Track

const dmg = (t: number, by: number, slot: number, category?: string) => ({ t, by, slot, category }) as unknown as Damage
const read = (t: number, slot: number, w: number, mag?: number, res?: number) => ({ t, ms: t * 33, slot, w, mag, res, src: 'shot' }) as unknown as Read

function docs(): ReplayDocumentReady[] {
  const d0 = testReplayDoc({
    frameIntervalMs: 33,
    tracks: [life(1, 'A', 0, 0, 60), life(2, 'B', 1, 0, 60), life(3, 'C', 0, 0, 60)],
    damages: [dmg(10, 1, 2), dmg(12, 2, 1, 'Headshot'), dmg(12, 1, 1), dmg(20, 1, 3)],
    ammoReads: [read(10, 1, 0, 30, 90), read(12, 2, 0, 11)],
  })
  // Appended hits, one earlier than the slot's last (stable place), one at an equal instant.
  const d1: ReplayDocumentReady = {
    ...d0,
    tracks: [life(1, 'A', 0, 0, 120), d0.tracks[1], d0.tracks[2]],
    damages: [...d0.damages, dmg(15, 1, 2, 'Headshot'), dmg(20, 1, 2), dmg(30, 2, 3), dmg(31, 3, 3)],
    ammoReads: [...d0.ammoReads, read(15, 1, 0, 29), read(16, 1, 1, 4, 8), read(20, 2, 0, undefined, 40)],
  }
  // Nothing appended to damages; reads appended; a new life.
  const d2: ReplayDocumentReady = { ...d1, tracks: [...d1.tracks, life(4, 'D', 1, 100, 200)], ammoReads: [...d1.ammoReads, read(110, 4, 0, 12, 24)] }
  // A replaced damage (whole) and more reads.
  const d3: ReplayDocumentReady = { ...d2, damages: [dmg(9, 1, 2), ...d2.damages.slice(1), dmg(140, 4, 1)], ammoReads: [...d2.ammoReads, read(120, 4, 0)] }
  // A team change (whole hits): C moves to team 1.
  const d4: ReplayDocumentReady = { ...d3, tracks: [d3.tracks[0], d3.tracks[1], life(3, 'C', 1, 0, 60), d3.tracks[3]], damages: [...d3.damages, dmg(150, 2, 4)] }
  return [d0, d1, d2, d3, d4]
}

const pick = (s: ReturnType<typeof prepareHud>) => ({ impacts: s.impacts, hitTicks: s.hitTicks, ammo: s.ammo, eliminations: s.eliminations, feed: s.feed })

describe('prepareHudLive', () => {
  const killSets: ReplayKill[][] = [[], [{ xuid: 'A', replayMs: 20 * 33, headshot: true } as unknown as ReplayKill]]
  for (const kills of killSets) {
    it(`each update equals the whole build (${kills.length} kills)`, () => {
      let state: HudLiveState | null = null
      for (const doc of docs()) {
        state = prepareHudLive(state, doc, 'A', kills)
        expect(pick(state.source)).toEqual(pick(prepareHud(doc, 'A', kills)))
      }
    })
  }

  it('keeps the untouched slots and does not change the previous answer', () => {
    const [d0, d1] = docs()
    const s0 = prepareHudLive(null, d0, 'A', [])
    const before = JSON.stringify([...s0.source.impacts])
    const s1 = prepareHudLive(s0, d1, 'A', [])
    expect(JSON.stringify([...s0.source.impacts])).toBe(before)
    expect(s1.source.ammo.get(2 * 8)).not.toBe(s0.source.ammo.get(2 * 8))
    // An update that appends no damage and no life: every slot's hit list is the previous one.
    const s2 = prepareHudLive(s1, { ...d1, ammoReads: [...d1.ammoReads, read(30, 1, 0, 20)] }, 'A', [])
    expect(s2.hits.get(1)).toBe(s1.hits.get(1))
  })
})
