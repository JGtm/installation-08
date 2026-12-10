// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ReplayFlagCarryReady } from '@/lib/replay/replayNormalize'
import { FLAG_SPAWN_LABEL, flagHomeSince, flagSpawnGates, parseForgeObjectEffects } from './levelEffects3d'

const carry = (team: number, x: number, spans: { t0: number; t1: number; state: string }[]) =>
  ({ team, spans: spans.map((s) => ({ ...s, x, y: 0, xuid: null })) }) as unknown as ReplayFlagCarryReady

const frame = (x: number) => ({ origin: [x, 0, 62] as [number, number, number], x: [1, 0, 0] as [number, number, number], y: [0, 1, 0] as [number, number, number], z: [0, 0, 1] as [number, number, number] })

const effect = { systems: [], cameraRange: [0, 1] }

describe('flag spawn gate', () => {
  const raw = {
    effects: { '8e0fadad': effect, '53467df6': effect, 'be3a4833': effect },
    placements: [
      { effect: '8e0fadad', frame: frame(16), gate: 'bd8059b5', labels: ['8396dcf2', FLAG_SPAWN_LABEL] },
      { effect: '8e0fadad', frame: frame(-16), gate: 'bd8059b5', labels: ['8396dcf2', FLAG_SPAWN_LABEL] },
      // The Flag Delivery Plate at the same spot: gated by a function no known state drives.
      { effect: '53467df6', frame: frame(16), gate: '35c56392', labels: ['8396dcf2', 'd57dc3fd'] },
      { effect: 'be3a4833', frame: frame(0) },
    ],
  }
  const blue = carry(0, 15.9, [{ t0: 0, t1: 100, state: 'home' }, { t0: 101, t1: 200, state: 'carried' }, { t0: 201, t1: 300, state: 'home' }])
  const red = carry(1, -15.9, [{ t0: 0, t1: 300, state: 'home' }])

  it('reads the gate and the labels', () => {
    const index = parseForgeObjectEffects(raw)!
    expect(index.placements[0].gate).toBe('bd8059b5')
    expect(index.placements[0].labels).toContain(FLAG_SPAWN_LABEL)
    expect(index.placements[3].gate).toBeUndefined()
  })

  it('gives each flag spawn the flag whose home is nearest and drops the gates no state drives', () => {
    const kept = flagSpawnGates(parseForgeObjectEffects(raw)!.placements, [blue, red])
    expect(kept.map((p) => p.effect)).toEqual(['8e0fadad', '8e0fadad', 'be3a4833'])
    expect(kept[0].flag).toBe(blue)
    expect(kept[1].flag).toBe(red)
    expect(kept[2].flag).toBeUndefined()
  })

  it('drops every gated placement when no flag came home', () => {
    const kept = flagSpawnGates(parseForgeObjectEffects(raw)!.placements, [])
    expect(kept.map((p) => p.effect)).toEqual(['be3a4833'])
  })

  it('is on from the frame the flag came home, off while it is away', () => {
    expect(flagHomeSince(blue, 50)).toBe(0)
    expect(flagHomeSince(blue, 150)).toBeNull()
    expect(flagHomeSince(blue, 250)).toBe(201)
    expect(flagHomeSince(blue, 400)).toBeNull()
  })
})
