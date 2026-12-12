// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { GAUGE_QUANTUM, ammoText, batteryPercent, chargeHeldAt, gaugeWeapons, heldChargeAt, heldCharges } from './batteryGauge'
import { batteryAmmo } from './hud3d_logic'
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

type Read = ReplayDocumentReady['ammoReads'][number]

/** A held charge as match 19628ee2 slot 603 records it: one quantum per ~16.7 ms packet, then the release's jump. */
function holdReads(slot: number, w: number, fromMs: number, steps: number, startQ: number, releaseQ: number): Read[] {
  const out: Read[] = []
  for (let i = 0; i <= steps; i++) {
    const ms = fromMs + Math.round(i * 16.7)
    out.push({ t: Math.floor(ms / 33), ms, slot, w, gauge: (startQ + i) * GAUGE_QUANTUM, src: 'delta' } as Read)
  }
  const last = out[out.length - 1]
  out.push({ t: last.t + 1, ms: last.ms + 29, slot, w, gauge: (startQ + steps + releaseQ) * GAUGE_QUANTUM, src: 'delta' } as Read)
  return out
}

describe('batteryPercent', () => {
  it('shows the complement of the consumed gauge, in whole percent', () => {
    expect(batteryPercent(0)).toBe(100)
    expect(batteryPercent(0.24566545)).toBe(75)
    expect(batteryPercent(0.104029305)).toBe(90)
    expect(batteryPercent(1)).toBe(0)
    expect(batteryPercent(1.2)).toBe(0)
  })
})

describe('heldCharges', () => {
  it('reads the hold from the one-quantum drain and the release from the jump that ends it', () => {
    // 19628ee2 slot 603: drain from 429 618 ms, release at 441 503 ms (0.167 -> 0.246, 322 quanta).
    const reads = holdReads(603, 1, 429618, 711, 1, 322)
    const [c, ...rest] = heldCharges({ ammoReads: reads })
    expect(rest).toHaveLength(0)
    expect(c.slot).toBe(603)
    expect(c.w).toBe(1)
    expect(c.startMs).toBe(429618)
    expect(c.endMs).toBe(reads[reads.length - 2].ms)
    expect(c.releaseMs).toBe(reads[reads.length - 1].ms)
    expect(heldChargeAt([c], 603, 435000)).toBe(c)
    expect(heldChargeAt([c], 603, c.releaseMs! + 1)).toBeNull()
    expect(heldChargeAt([c], 517, 435000)).toBeNull()
  })

  it('makes no hold of single tap shots (a jump each, no drain run)', () => {
    const reads: Read[] = [0, 1, 2, 3].map((i) => ({ t: i * 10, ms: i * 330, slot: 7, w: 0, gauge: (i + 1) * 40 * GAUGE_QUANTUM, src: 'delta' }) as Read)
    expect(heldCharges({ ammoReads: reads })).toEqual([])
  })

  it('keeps a hold the film ends without a release (no releaseMs)', () => {
    const reads = holdReads(9, 0, 1000, 20, 0, 0).slice(0, -1)
    const [c] = heldCharges({ ammoReads: reads })
    expect(c.startMs).toBe(1000)
    expect(c.releaseMs).toBeUndefined()
    expect(chargeHeldAt([c], 9, 0, c.endMs)).toBe(true)
    expect(chargeHeldAt([c], 9, 0, c.endMs + 1)).toBe(false)
  })
})

describe('chargeHeldAt', () => {
  it('holds exactly from the drain start to the release frame, on the charging emplacement only', () => {
    const reads = holdReads(603, 1, 429618, 711, 1, 322)
    const charges = heldCharges({ ammoReads: reads })
    const [c] = charges
    expect(chargeHeldAt(charges, 603, 1, c.startMs - 1)).toBe(false)
    expect(chargeHeldAt(charges, 603, 1, c.startMs)).toBe(true)
    expect(chargeHeldAt(charges, 603, 1, c.endMs + 1)).toBe(true)
    expect(chargeHeldAt(charges, 603, 1, c.releaseMs!)).toBe(true)
    expect(chargeHeldAt(charges, 603, 1, c.releaseMs! + 1)).toBe(false)
    expect(chargeHeldAt(charges, 603, 0, 435000)).toBe(false)
    expect(chargeHeldAt(charges, 517, 1, 435000)).toBe(false)
  })
})

describe('gaugeWeapons', () => {
  it('names the families whose emplacement reads carry a gauge, by the loadout of the read frame', () => {
    const doc = {
      ammoReads: [{ t: 13018, ms: 429618, slot: 603, w: 1, gauge: GAUGE_QUANTUM, src: 'delta' }, { t: 13260, ms: 437581, slot: 603, w: 0, res: 60, src: 'delta' }],
      loadouts: [{ t: 12664, slot: 603, w: ['0x6ACDC44D'] }, { t: 12948, slot: 603, w: ['0x6ACDC44D', '0xc3542946'] }],
      inventory: [],
    } as unknown as ReplayDocumentReady
    expect([...gaugeWeapons(doc)]).toEqual(['0xC3542946'])
  })
  it('leaves out a magazine weapon with a stray gauge read (1af6fa99 slot 560, the Bandit Evo at its kill frame)', () => {
    const doc = {
      ammoReads: [
        { t: 7841, ms: 258760, slot: 560, w: 0, mag: 14, src: 'delta' },
        { t: 7852, ms: 259146, slot: 560, w: 0, gauge: 0.16019537, src: 'delta' },
      ],
      loadouts: [{ t: 7173, slot: 560, w: ['0x6ACDC44D'] }],
      inventory: [],
    } as unknown as ReplayDocumentReady
    expect([...gaugeWeapons(doc)]).toEqual([])
  })
})

describe('battery HUD text', () => {
  it('shows a battery weapon as a percent and drops its film reserve of 0', () => {
    expect(batteryAmmo({ res: 0, gauge: 0.104029305 }, true)).toEqual({ gauge: 0.104029305, pct: 90 })
    expect(ammoText(batteryAmmo({ res: 0, gauge: 0.24566545 }, true))).toBe('75%')
  })
  it('shows a battery weapon the film has not written yet as full', () => {
    expect(ammoText(batteryAmmo(undefined, true))).toBe('100%')
    expect(ammoText(batteryAmmo({ res: 0 }, true))).toBe('100%')
  })
  it('leaves a magazine weapon as its count', () => {
    expect(batteryAmmo({ mag: 14, res: 60 }, false)).toEqual({ mag: 14, res: 60 })
    expect(ammoText(batteryAmmo({ mag: 14, res: 56, gauge: 0.16019537 }, false))).toBe('14')
    expect(ammoText({ mag: 14 })).toBe('14')
    expect(ammoText(undefined)).toBeUndefined()
  })
})
