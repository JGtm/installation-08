// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { layerPlaceOf, layerPlaysIn, pickLayerTake, soundLayersOf, staiIndexOf, staiTailPlaysFor } from './layeredSound'
import { reverbSendOf } from './zoneReverb'

describe('soundLayersOf — the zone reverb send of each layer', () => {
  it('a grenade blast layer without reverbDb is dry; a layer that sends carries it', () => {
    const layers = soundLayersOf({
      sounds: {
        explosion_frag: { layers: [{ file: 'explosion_frag__l0.ogg', offsetMs: 0, gainDb: -2 }] },
        equipment_x: { layers: [{ file: 'equipment_x__l0.ogg', offsetMs: 0, gainDb: 0, reverbDb: 0 }] },
      },
    })
    const frag = layers.get('explosion_frag')?.[0]
    expect(frag?.reverbDb).toBeUndefined()
    expect(reverbSendOf(frag?.reverbDb)).toBe(0)
    const eq = layers.get('equipment_x')?.[0]
    expect(eq?.reverbDb).toBe(0)
    expect(reverbSendOf(eq?.reverbDb)).toBe(1)
  })
})

describe('layerPlaceOf — each blast layer at its own distance band (events.json 23)', () => {
  // The Plasma grenade's layers and their attenuations, read with `libtool sound -attenuation`.
  const plasma = soundLayersOf({
    sounds: {
      explosion_plasma: {
        layers: [
          { file: '38aa225e.ogg', offsetMs: 0, gainDb: 10, falloff: '20206ce7' }, // exterior crackle pool
          { file: '0c8bd2c5.ogg', offsetMs: 0, gainDb: 0, falloff: '20206ce7' }, // interior pool
          { file: '2aadf3a0.ogg', offsetMs: 0, gainDb: 3.5, falloff: '16f83323' },
          { file: '070df087.ogg', offsetMs: 0, gainDb: 0, falloff: '0ebe2854' },
          { file: '313ed92b.ogg', offsetMs: 0, gainDb: 0, falloff: '0f5dea7a' },
          { file: '2ba1ad80.ogg', offsetMs: 0, gainDb: 0, falloff: '3c364d58' },
        ],
      },
    },
    falloffs: {
      '20206ce7': { volume: [[0, 0, 9], [2, 0, 2], [5, -1, 9], [15, -1, 4]] },
      '16f83323': {
        volume: [[0, -1, 9], [2.45, -1, 6], [3.79, 0, 6], [10.01, -0.36, 4], [12.02, -0.59, 4], [15, -1, 4]],
        highPass: [[0, 0, 9], [0.55, 0, 4], [15, 10, 4]],
      },
      '0ebe2854': { volume: [[0, -1, 9], [9.92, -1, 6], [15.05, -0.19, 8], [30.13, -1, 9], [55, -1, 4]] },
      '0f5dea7a': { volume: [[0, -1, 9], [18.08, -1, 6], [30.15, 0, 7], [100, -1, 4]] },
      '3c364d58': { volume: [[0, 0, 9], [0.9, 0, 2], [8.63, -1, 9], [15, -1, 4]] },
    },
  }).get('explosion_plasma')!
  const listener = { x: 0, y: 0, heading: 0 }
  const sounding = (d: number) =>
    plasma
      .filter((l) => (layerPlaceOf(listener, { at: { x: d, y: 0 } }, l)?.gain ?? 1) > 0)
      .map((l) => l.urls[0].match(/([0-9a-f]{8})/)![1])

  it('reads each layer its own curve, and the high-pass curve where there is one', () => {
    expect(plasma.every((l) => l.falloff !== undefined)).toBe(true)
    expect(plasma[2].highPass).toEqual([[0, 0, 9], [0.55, 0, 4], [15, 10, 4]])
    expect(plasma[0].highPass).toBeUndefined()
  })

  it('at 20 units only 070df087 and 313ed92b sound: the crackle pool does not', () => {
    expect(sounding(20)).toEqual(['070df087', '313ed92b'])
  })

  it('at 1 unit the close layers sound and the far ones do not', () => {
    expect(sounding(1)).toEqual(['38aa225e', '0c8bd2c5', '2ba1ad80'])
  })

  it('a layer without a falloff keeps the event placement', () => {
    expect(layerPlaceOf(listener, { at: { x: 20, y: 0 } }, {})?.gain).toBeGreaterThan(0)
  })
})

describe('Sound Tails — a blast plays its stai tail for its acoustic space (events.json 27)', () => {
  // The Frag's detonation snd! 22480118 -> stai 70b4f1dd: index 9 (exterior open) and 0, 5, 6, 7 name
  // 6b30b78c (node chain -4 dB, attenuation 3002c5f9: 0 dB to 2.0, -0.37 at 18.78, silent at 100);
  // index 8 (exterior reflective) names aa04e331 (libtool tag / sound -attenuation).
  const frag = soundLayersOf({
    sounds: {
      explosion_frag: {
        layers: [{ file: 'explosion_frag__l0.ogg', offsetMs: 0, gainDb: 8, falloff: '16f83323' }],
        tails: { '0': 'tail_6b30b78c', '5': 'tail_6b30b78c', '9': 'tail_6b30b78c', '8': 'tail_aa04e331' },
      },
      tail_6b30b78c: { layers: [{ files: ['tail_6b30b78c__l0_t0.ogg', 'tail_6b30b78c__l0_t1.ogg'], offsetMs: 0, gainDb: -4, bus: 'ff2ef7d6', falloff: '3002c5f9' }] },
      tail_aa04e331: { layers: [{ files: ['tail_aa04e331__l0_t0.ogg', 'tail_aa04e331__l0_t1.ogg'], offsetMs: 0, gainDb: 0, bus: 'ff2ef7d6', falloff: '3002c5f9' }] },
    },
    falloffs: {
      '16f83323': { volume: [[0, -1, 9], [2.45, -1, 6], [3.79, 0, 6], [10.01, -0.36, 4], [12.02, -0.59, 4], [15, -1, 4]] },
      '3002c5f9': { volume: [[0, 0, 9], [2, 0, 4], [18.78, -0.37, 4], [100, -1, 4]] },
    },
  }).get('explosion_frag')!
  const listener = { x: 0, y: 0, heading: 0 }
  const scheduled = (d: number, space: string | null) =>
    frag
      .filter((l) => layerPlaysIn(l, frag, space))
      .map((l) => ({ url: l.urls[0], gain: layerPlaceOf(listener, { at: { x: d, y: 0 } }, l)?.gain ?? 1, gainDb: l.gainDb }))
      .filter((l) => l.gain > 0)

  it('maps the space values to the stai indexes, and none to index 0', () => {
    expect(staiIndexOf('d44dad57')).toBe(9)
    expect(staiIndexOf('41340480')).toBe(8)
    expect(staiIndexOf('09c1d050')).toBe(1)
    expect(staiIndexOf(null)).toBe(0)
    expect(staiIndexOf('ffffffff')).toBe(0)
  })

  it('at 17 units in an exterior-open zone the 6b30b78c tail plays at its curve gain, about 0.67', () => {
    const tails = scheduled(17, 'd44dad57').filter((l) => l.url.includes('tail_'))
    expect(tails.map((l) => l.url.match(/tail_([0-9a-f]{8})/)![1])).toEqual(['6b30b78c'])
    expect(tails[0].gain).toBeCloseTo(1 - 0.37 * (15 / 16.78), 2)
    expect(tails[0].gainDb).toBe(-4)
  })

  it('an exterior-reflective zone plays aa04e331 instead', () => {
    const tails = scheduled(17, '41340480').filter((l) => l.url.includes('tail_'))
    expect(tails.map((l) => l.url.match(/tail_([0-9a-f]{8})/)![1])).toEqual(['aa04e331'])
  })

  it('at 120 units the tail does not play', () => {
    expect(scheduled(120, 'd44dad57').filter((l) => l.url.includes('tail_'))).toEqual([])
  })
})

describe('staiTailPlaysFor', () => {
  it('keeps a shot tail only for the listener space that picks one of its indexes; a non-tail always plays', () => {
    expect(staiTailPlaysFor([0, 9], null)).toBe(true)
    expect(staiTailPlaysFor([0, 9], 'd44dad57')).toBe(true)
    expect(staiTailPlaysFor([1], 'd44dad57')).toBe(false)
    expect(staiTailPlaysFor([1], '09c1d050')).toBe(true)
    expect(staiTailPlaysFor(undefined, '09c1d050')).toBe(true)
  })
})

describe('pickLayerTake — a layer whose takes differ plays each take at its own normalization', () => {
  const layers = soundLayersOf({
    sounds: {
      blast: {
        layers: [
          { files: ['blast__l0_t0.ogg', 'blast__l0_t1.ogg'], offsetMs: 0, gainDb: -6, normalizeDbs: [-8.5, -11.25] },
          { file: 'blast__l1.ogg', offsetMs: 0, gainDb: -3 },
        ],
      },
    },
  }).get('blast')!

  it('adds the picked take its own dB on top of the layer gain', () => {
    expect(layers[0].takeNormalizeDb).toEqual([-8.5, -11.25])
    const first = pickLayerTake(layers[0], () => 0)
    const second = pickLayerTake(layers[0], () => 0.99)
    expect(first.url).toContain('blast__l0_t0')
    expect(first.gainDb).toBeCloseTo(-14.5, 6)
    expect(second.url).toContain('blast__l0_t1')
    expect(second.gainDb).toBeCloseTo(-17.25, 6)
  })

  it('leaves a layer without per-take values at its folded gain', () => {
    expect(layers[1].takeNormalizeDb).toBeUndefined()
    expect(pickLayerTake(layers[1], () => 0.5).gainDb).toBe(-3)
  })
})