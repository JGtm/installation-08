// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayFlagCarryReady } from '@/lib/replay/replayNormalize'

import { devicePositionAt } from './forgeProps3d'
import { FLAG_SPAWN_LABEL, flagSpawnTargets, parseForgeObjectEffects } from './levelEffects3d'

// 30 frames per second: one frame is 1000 / 30 ms.
const MS = 1000 / 30

describe('devicePositionAt', () => {
  // The Flag Spawn's speed: 0.15 positions per second (a 6.667 s transition).
  const speed = 0.15
  const spans = [
    { t0: 0, t1: 299, target: 0 },
    { t0: 300, t1: 899, target: 1 },
    { t0: 900, t1: 2000, target: 0 },
  ]

  it('holds 0 while home from the start', () => {
    expect(devicePositionAt(spans, 100, MS, speed)).toBe(0)
  })

  it('moves toward 1 at its speed once the flag is taken, and holds there', () => {
    // 100 frames after the take: 3.333 s x 0.15 = 0.5.
    expect(devicePositionAt(spans, 400, MS, speed)).toBeCloseTo(0.5, 6)
    expect(devicePositionAt(spans, 899, MS, speed)).toBe(1)
  })

  it('moves back toward 0 when the flag is home again', () => {
    expect(devicePositionAt(spans, 1000, MS, speed)).toBeCloseTo(0.5, 6)
    expect(devicePositionAt(spans, 1500, MS, speed)).toBe(0)
  })

  it('jumps to the target without a speed', () => {
    expect(devicePositionAt(spans, 301, MS, 0)).toBe(1)
  })

  it('reverses from where it is when the target changes mid-move', () => {
    const quick = [
      { t0: 0, t1: 49, target: 1 },
      { t0: 50, t1: 500, target: 0 },
    ]
    // 50 frames up (0.25), then 20 frames down (0.1).
    expect(devicePositionAt(quick, 70, MS, speed)).toBeCloseTo(0.15, 6)
  })
})

describe('flagSpawnTargets', () => {
  it('gives each flag_spawn object the targets of the flag paired with it', () => {
    const raw = {
      effects: { '8e0fadad': { systems: [], cameraRange: [0, 1] } },
      placements: [{
        object: 7, effect: '8e0fadad', gate: 'bd8059b5', labels: [FLAG_SPAWN_LABEL],
        frame: { origin: [1, 2, 3], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
      }],
    }
    const index = parseForgeObjectEffects(raw)
    expect(index?.placements[0].object).toBe(7)
    const flag = { team: 0, spans: [
      { t0: 0, t1: 10, state: 'home', x: 1, y: 2 },
      { t0: 11, t1: 20, state: 'carried', x: 5, y: 5 },
    ] } as unknown as ReplayFlagCarryReady
    const placed = index!.placements.map((p) => ({ ...p, flag }))
    expect(flagSpawnTargets(placed).get(7)).toEqual([
      { t0: 0, t1: 10, target: 0 },
      { t0: 11, t1: 20, target: 1 },
    ])
  })
})
