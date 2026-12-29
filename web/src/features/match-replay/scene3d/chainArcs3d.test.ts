// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { damageKey, filmArcs, parentFrames, reachOf, shotStart, type ArcDamage, type ArcPoint } from './chainArcs3d'
import type { ChainArc } from './gameShotEffects3d'

// The Shock Rifle's own numbers (chain_arcs.go): a direct hit 7ff0849c, its arc 1ae38096 within 3.5 units.
const DIRECT = 0x7ff0849c
const ARC = 0x1ae38096
const OTHER = 0x0bad0bad
const CHAIN: ChainArc = {
  projectile: '232cea71',
  effect: 'b76936d8',
  range: 3.5,
  from: [{ projectile: '232cea71', damages: ['1ae38096'] }, { projectile: '96555d72', damages: ['7ff0849c'] }],
}
const CHAINS = { '1ae38096': CHAIN }
const FPS = 30
const RADIUS = 0.12
const SHOOTER = 1

/** Players standing still: slot to x. */
const line = (xs: Record<number, number>) => (slot: number): ArcPoint | null => (slot in xs ? { x: xs[slot], y: 0, z: 0 } : null)
const arcsOf = (damages: ArcDamage[], xs: Record<number, number>) => filmArcs(damages, CHAINS, line(xs), FPS, RADIUS)

describe('filmArcs', () => {
  it('an arc runs from the player the shot hit to the one its own damage names', () => {
    const [arc, ...rest] = arcsOf([{ t: 100, slot: 2, by: SHOOTER, src: DIRECT }, { t: 101, slot: 3, by: SHOOTER, src: ARC }], { 1: -20, 2: 0, 3: 2.5 })
    expect(arc).toMatchObject({ t: 101, victim: 3, by: SHOOTER, from: 2 })
    expect(rest).toEqual([])
  })

  it('an arc that chains on leaves the player the arc before it hit', () => {
    const arcs = arcsOf([
      { t: 100, slot: 2, by: SHOOTER, src: DIRECT },
      { t: 100, slot: 3, by: SHOOTER, src: ARC },
      { t: 107, slot: 4, by: SHOOTER, src: ARC },
    ], { 1: -20, 2: 0, 3: 3, 4: 6 })
    expect(arcs.map((a) => [a.from, a.victim])).toEqual([[2, 3], [3, 4]])
  })

  it('a hit too far, too old, by another player or by another damage starts no arc', () => {
    const start = (hit: Partial<ArcDamage>, x = 0) => arcsOf([{ t: 100, slot: 2, by: SHOOTER, src: DIRECT, ...hit }, { t: 101, slot: 3, by: SHOOTER, src: ARC }], { 1: -20, 2: x, 3: 2.5 })[0].from
    expect(start({})).toBe(2)
    expect(start({}, -1.5)).toBeNull()
    expect(start({ t: 101 - parentFrames(FPS) - 1 })).toBeNull()
    expect(start({ by: 9 })).toBeNull()
    expect(start({ src: OTHER })).toBeNull()
  })

  it('no arc without its damage', () => {
    expect(arcsOf([{ t: 100, slot: 2, by: SHOOTER, src: DIRECT }, { t: 100, slot: 3, by: SHOOTER, src: OTHER }, { t: 100, slot: 3, by: null, src: ARC }], { 2: 0, 3: 1 })).toEqual([])
  })

  it('a damage source is written as the table writes it', () => {
    expect(damageKey(ARC)).toBe('1ae38096')
    expect(damageKey(0xd580)).toBe('0000d580')
  })
})

describe('shotStart', () => {
  // The shooter hits a metal prop at x = 0; a player stands 2 units from it and is damaged by the arc.
  const [arc] = arcsOf([{ t: 101, slot: 3, by: SHOOTER, src: ARC }], { 3: 2 })
  const shot = (time: number, slot = SHOOTER, projectile = '96555d72', x: number | null = 0) => ({ time, slot, projectile, x })
  const start = (shots: ReturnType<typeof shot>[]) =>
    shotStart(arc, shots, (e, projectiles) => projectiles.includes(e.projectile), (e) => (e.x === null ? null : { x: e.x, y: 0, z: 0 }), { x: 2, y: 0, z: 0 }, FPS, RADIUS)

  it('an arc off a metal object starts where the shot landed', () => {
    expect(arc.from).toBeNull()
    expect(start([shot(100.5)])).toEqual({ x: 0, y: 0, z: 0 })
  })

  it('and nowhere when the shot is another player\'s, another weapon\'s, too old, too far, or lands on nothing', () => {
    expect(start([])).toBeNull()
    expect(start([shot(100.5, 9)])).toBeNull()
    expect(start([shot(100.5, SHOOTER, '580b8831')])).toBeNull()
    expect(start([shot(101 - parentFrames(FPS) - 1)])).toBeNull()
    expect(start([shot(100.5, SHOOTER, '96555d72', 2 + reachOf(CHAIN, RADIUS) + 0.1)])).toBeNull()
    expect(start([shot(100.5, SHOOTER, '96555d72', null)])).toBeNull()
  })

  it('takes the latest shot that landed near enough', () => {
    expect(start([shot(99, SHOOTER, '96555d72', 1), shot(100.5, SHOOTER, '96555d72', 0.5), shot(130)])).toEqual({ x: 0.5, y: 0, z: 0 })
  })
})
