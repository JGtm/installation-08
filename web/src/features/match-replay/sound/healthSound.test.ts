// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { HEALTH_SOUND, HEALTH_SOUND_DB, HEALTH_SOUND_STEMS, healthAt, healthCuesBetween, healthCueStems, healthLoopRate, healthRiseAt, healthRisesOf, healthSoundGain } from './healthSound'

const MS = 33

// Hit to 0.4 at 20 (shield readings in between carry no health), back from 170 to full at 190.
function hurtLife() {
  const points: { t: number; hp?: number }[] = [{ t: 0, hp: 1 }, { t: 20, hp: 0.4 }, { t: 60 }, { t: 100, hp: 0.4 }]
  for (let i = 0; i <= 20; i++) points.push({ t: 170 + i, hp: 0.4 + 0.03 * i }, { t: 170.5 + i })
  points.push({ t: 300, hp: 1 })
  return points
}

describe('healthRisesOf', () => {
  it('finds the return from its first climbing sample to its last, not from the hit 5 s before', () => {
    const rises = healthRisesOf(hurtLife(), MS)
    expect(rises).toHaveLength(1)
    expect(rises[0].from).toBe(171)
    expect(rises[0].to).toBe(190)
  })

  it('ends a return at the hit that cuts it, and a second one starts its own', () => {
    const points = [{ t: 0, hp: 0.5 }, { t: 10, hp: 0.55 }, { t: 11, hp: 0.6 }, { t: 12, hp: 0.6 }, { t: 14, hp: 0.3 }, { t: 170, hp: 0.35 }, { t: 171, hp: 0.4 }, { t: 172, hp: 0.45 }]
    expect(healthRisesOf(points, MS).map((r) => [r.from, r.to])).toEqual([[10, 14], [170, 172]])
  })

  it('reads no return in one step, nor across a hole in the film', () => {
    expect(healthRisesOf([{ t: 0, hp: 0.5 }, { t: 200, hp: 1 }, { t: 300, hp: 1 }], MS)).toEqual([])
    expect(healthRisesOf([{ t: 0, hp: 0.5 }, { t: 10, hp: 0.6 }, { t: 11, hp: 0.7 }, { t: 90, hp: 1 }], MS).map((r) => [r.from, r.to])).toEqual([[10, 11]])
  })
})

describe('a return at a frame', () => {
  const [rise] = healthRisesOf(hurtLife(), MS)

  it('sounds from its start up to its end', () => {
    expect(healthRiseAt([rise], 170.9)).toBeNull()
    expect(healthRiseAt([rise], 171)).toBe(rise)
    expect(healthRiseAt([rise], 189.9)).toBe(rise)
    expect(healthRiseAt([rise], 190)).toBeNull()
  })

  it('reads the health between its samples, and holds its ends', () => {
    expect(healthAt(rise, 171.5)).toBeCloseTo(0.445, 6)
    expect(healthAt(rise, 100)).toBeCloseTo(0.43, 6)
    expect(healthAt(rise, 500)).toBeCloseTo(1, 6)
  })

  it('starts once and ends once, whatever the steps of the playback', () => {
    const whole = healthCuesBetween([rise], 0, 400)
    expect(whole).toEqual([{ kind: 'healthStart', frame: 171 }, { kind: 'healthEnd', frame: 190 }])
    const stepped = []
    for (let f = 0; f < 400; f += 0.37) stepped.push(...healthCuesBetween([rise], f, Math.min(400, f + 0.37)))
    expect(stepped).toEqual(whole)
    expect(healthCueStems(whole[0])).toEqual([HEALTH_SOUND.start])
    expect(healthCueStems(whole[1])).toEqual([HEALTH_SOUND.tail, HEALTH_SOUND.tailLayer])
  })
})

describe('the files', () => {
  it('pitch the layer by the health: the bank gives 281 cents at 0, 1160 at full', () => {
    expect(1200 * Math.log2(healthLoopRate(0))).toBeCloseTo(281, 6)
    expect(1200 * Math.log2(healthLoopRate(1))).toBeCloseTo(1160, 6)
  })

  it('each have a level', () => {
    for (const stem of HEALTH_SOUND_STEMS) expect(HEALTH_SOUND_DB[stem]).toBeLessThan(0)
    expect(healthSoundGain(HEALTH_SOUND.loop)).toBeCloseTo(0.01995, 4)
  })
})