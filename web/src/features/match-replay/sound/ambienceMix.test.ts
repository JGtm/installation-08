// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ambienceMix.test.ts — the film export's ambience takes the live beds' own decisions: the same
 * emitter levels and audible set at a listener position (`AMBIENCE_EMITTER_CAP`), the same
 * placement, the zone switch hold, and the 2D rule (the fallback bed, no emitters).
 */
import { describe, expect, it } from 'vitest'
import { AMBIENCE_EMITTER_CAP, AMBIENCE_SWITCH_HOLD_S, ambienceLoopLevel, emitterLevelAt, emitterPlacementAt, pickEmitterVoices } from './ambienceBed'
import { AMBIENCE_MIX_STEP_S, emitterLoopsNeeded, planBeds, planEmitters, type AmbienceMixInput } from './ambienceMix'
import type { AmbienceEmitter, AmbienceLayout } from './ambienceZones'
import { falloffFrom, type SoundListener } from './soundSpatial'

const falloff = { volume: [[0, 0, 4], [20, -1, 4]] as Array<[number, number, number]>, lowPass: [[0, 0, 4], [20, 50, 4]] as Array<[number, number, number]> }
// 40 emitters in a line, 0.5 apart: more audible than the cap near the origin.
const emitters: AmbienceEmitter[] = Array.from({ length: 40 }, (_, i) => ({ object: i, loop: 'hum', position: [i * 0.5, 0, 0] }))
const layout: AmbienceLayout = {
  fallback: 'outside',
  files: { outside: 'outside.ogg', inside: 'inside.ogg', hum: 'hum.ogg' },
  gains: { hum: -12, outside: -20 },
  zones: [{ zone: 1, loop: 'inside', floor: -10, height: 100, points: [[100, -10], [120, -10], [120, 10], [100, 10]] }],
  emitters,
  falloffs: { hum: falloff },
}
const buf = { duration: 10, numberOfChannels: 1 } as AudioBuffer
const listener: SoundListener = { x: 0, y: 0, z: 0, heading: 0 }

describe('the export ambience is the live beds', () => {
  it('the same emitter levels, audible set and placement at a listener position', () => {
    const input: AmbienceMixInput = { layout, bounds: { startMs: 0, endMs: 300 }, listenerAt: () => listener }
    const segs = planEmitters(input, () => buf)
    // The live budget at the same position, from the same functions the live player calls.
    const curve = falloffFrom(falloff) ?? null
    const levels = emitters.map((e) => emitterLevelAt(e, ambienceLoopLevel(layout, 'hum'), curve, listener))
    const live = pickEmitterVoices(levels, AMBIENCE_EMITTER_CAP)
    expect(live.length).toBe(AMBIENCE_EMITTER_CAP)
    expect(segs.map((s) => s.index).sort((a, b) => a - b)).toEqual([...live].sort((a, b) => a - b))
    for (const s of segs) {
      expect(s.points[0].fadeIn).toBe(true)
      expect(s.points[0].p).toEqual(emitterPlacementAt(emitters[s.index], falloff, listener, 1))
    }
  })

  it('a zone switch waits the live hold, then crossfades', () => {
    const inside: SoundListener = { x: 110, y: 0, z: 0, heading: 0 }
    const input: AmbienceMixInput = { layout, bounds: { startMs: 0, endMs: 2000 }, listenerAt: (ms) => (ms < 500 ? listener : inside) }
    const beds = planBeds(input)
    expect(beds.map((b) => b.loop)).toEqual(['outside', 'inside'])
    const hold = Math.ceil((AMBIENCE_SWITCH_HOLD_S - 1e-9) / AMBIENCE_MIX_STEP_S) * AMBIENCE_MIX_STEP_S
    expect(beds[1].startS).toBeCloseTo(0.5 + hold, 6)
    expect(beds[0].stopS).toBe(beds[1].startS)
  })

  it('without a listener (2D) the fallback bed plays and no emitter does', () => {
    const input: AmbienceMixInput = { layout, bounds: { startMs: 0, endMs: 1000 } }
    expect(planBeds(input).map((b) => b.loop)).toEqual(['outside'])
    expect(emitterLoopsNeeded(input)).toEqual([])
    expect(planEmitters(input, () => buf)).toEqual([])
  })
})
