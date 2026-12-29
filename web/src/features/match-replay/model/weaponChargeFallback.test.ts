// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

import { GAUGE_QUANTUM } from './batteryGauge'
import { chargeMomentAt } from './weaponCharge'

// A held charge in the battery reads: one quantum per packet, then the release's jump.
const ammoReads = Array.from({ length: 101 }, (_, i) => {
  const step = i < 100 ? i : 399
  const ms = Math.round(i * 16.7)
  return { t: Math.floor(ms / 33), ms, slot: 1, w: 0, gauge: (1 + step) * GAUGE_QUANTUM, src: 'delta' }
})
const doc = (controlSpans?: unknown[]) => ({ frameIntervalMs: 33, ammoReads, controlSpans }) as unknown as ReplayDocumentReady

describe('chargeMomentAt without trigger spans', () => {
  it('reads the battery drain when only the alternate mode is published, as without control spans', () => {
    const none = chargeMomentAt(doc(undefined), 1, 0, 1000, 1)
    expect(none.fraction).toBe(1)
    expect(chargeMomentAt(doc([{ kind: 'altMode', slot: 1, t0: 0, t1: 9, ms0: 0, ms1: 300 }]), 1, 0, 1000, 1)).toEqual(none)
    expect(chargeMomentAt(doc([]), 1, 0, 1000, 1)).toEqual(none)
  })
})
