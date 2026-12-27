// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** The shots layer draws the film's arcs (`drawChainArcs`): when, from where, to where. */
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ActionContext } from './actionScene3d'
import { GameShotEffects, type ChainArc } from './gameShotEffects3d'
import { Shots3dLayer } from './shots3d'

const CHAIN: ChainArc = { projectile: '232cea71', effect: 'b76936d8', range: 3.5, from: [{ projectile: '96555d72', damages: ['7ff0849c'] }] }
const FEET = 0.4
const MARK = 0.4946

/** A layer over players standing at `xs` (slot to Halo x), whose film has `damages`. */
function layer(xs: Record<number, number>, damages: object[], show = true) {
  vi.spyOn(GameShotEffects.prototype, 'chains').mockReturnValue({ '1ae38096': CHAIN })
  vi.spyOn(GameShotEffects.prototype, 'chainSeconds').mockReturnValue(0.215)
  vi.spyOn(GameShotEffects.prototype, 'lifeSeconds').mockReturnValue(0)
  vi.spyOn(GameShotEffects.prototype, 'spreadSeconds').mockReturnValue(0)
  vi.spyOn(GameShotEffects.prototype, 'translocator').mockReturnValue({ ownerMarkerOffset: [0.0135, MARK, 0] } as never)
  const prepare = vi.spyOn(GameShotEffects.prototype, 'prepareChains').mockResolvedValue()
  const drawn: { from: number[]; to: number[]; age: number }[] = []
  vi.spyOn(GameShotEffects.prototype, 'drawChainArc').mockImplementation((_id, from, to, age) => {
    drawn.push({ from: from.toArray(), to: to.toArray(), age })
    return true
  })
  const ink = new THREE.Color(1, 1, 1)
  const inputs = { show: { shots: show }, shotFx: [], framesPerSecond: 30, inks: { fx: { core: 'x', tint: {} } }, aids: { shotLines: false }, shotHoldFrames: 0, kills: [], locale: 'en' }
  const ctx = {
    root: new THREE.Group(),
    // Every list the layer's other parts read is empty.
    doc: new Proxy({ damages, frameIntervalMs: 1000 / 30 } as Record<string, unknown>, { get: (d, k) => (k in d ? d[k as string] : []) }),
    ink: { of: () => ink },
    originAboveFloor: FEET,
    inputs: () => inputs,
    firstPersonSlot: () => null,
    slotState: (slot: number) => (slot in xs ? { x: xs[slot], y: 0, z: 10, h: 0, p: 0, dropOeil: 0, slot } : null),
  } as unknown as ActionContext
  return { shots: new Shots3dLayer(ctx), drawn, prepare }
}

const HIT = { t: 100, slot: 2, by: 1, src: 0x7ff0849c }
const ARC = { t: 101, slot: 3, by: 1, src: 0x1ae38096 }

afterEach(() => vi.restoreAllMocks())

describe('Shots3dLayer arcs', () => {
  it('draws an arc between the two players\' marks from its damage\'s frame, for its effect\'s life', () => {
    const { shots, drawn } = layer({ 1: -20, 2: 0, 3: 2 }, [HIT, ARC])
    shots.update(100.9)
    expect(drawn).toEqual([])
    shots.update(102)
    expect(drawn).toHaveLength(1)
    expect(drawn[0].age).toBeCloseTo(1 / 30)
    const [from, to] = [drawn[0].from, drawn[0].to]
    expect(Math.abs(to[0] - from[0])).toBeCloseTo(2)
    expect(from[1]).toBeCloseTo(10 - FEET + MARK)
    expect(to[1]).toBeCloseTo(10 - FEET + MARK)
    shots.update(101 + 0.215 * 30 + 1)
    expect(drawn).toHaveLength(1)
    shots.dispose()
  })

  it('draws nothing when the arc has nothing to start from, or when the shots are hidden', () => {
    const alone = layer({ 1: -20, 3: 2 }, [ARC])
    alone.shots.update(102)
    expect(alone.drawn).toEqual([])
    const hidden = layer({ 1: -20, 2: 0, 3: 2 }, [HIT, ARC], false)
    hidden.shots.update(102)
    expect(hidden.drawn).toEqual([])
  })

  it('makes the arcs\' pools at load, for the damages the match has', async () => {
    const { shots, prepare } = layer({ 2: 0, 3: 2 }, [HIT, ARC])
    await shots.prepareEffects()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect([...prepare.mock.calls[0][0]]).toEqual(['7ff0849c', '1ae38096'])
  })
})
