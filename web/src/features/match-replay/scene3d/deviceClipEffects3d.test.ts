// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests: an equipment device's activation clip effects (Go equipment_clip_effects.go): the table's
 * clips parse with their events at the device's markers, and the holder's weapon class picks the
 * clip (rifle, else `any`; a pistol's own clip fires nothing).
 */
import { describe, expect, it } from 'vitest'

import { deviceClipFor, parseDeviceClips } from './gameShotEffects3d'

const body = (effect: string) => ({ effect, locations: { '54b94882': '1a50b03a' }, gadgetMarkers: { '54b94882': [[0, 0, 0.1]] } })
const raw = {
  translocator_beacon: [
    { class: 'any', frames: 160, fps: 60, events: [{ frame: 10, seconds: 10 / 60, body: body('fbe195c5') }, { frame: 96, seconds: 96 / 60, body: body('22e2ca4b') }] },
    { class: 'pistol', frames: 120, fps: 60, events: [] },
    { class: 'rifle', frames: 188, fps: 60, events: [{ frame: 10, seconds: 10 / 60, body: body('fbe195c5') }, { frame: 99, seconds: 99 / 60, body: body('22e2ca4b') }] },
  ],
  powerup_camo: [{ class: 'any', frames: 60, fps: 60, events: [] }],
}
const effects = { fbe195c5: {}, '22e2ca4b': {} }

describe('device clip effects', () => {
  it('keeps families with a firing clip, events with a known effect, and the event-less clips', () => {
    const clips = parseDeviceClips(raw, effects)
    expect(Object.keys(clips)).toEqual(['translocator_beacon'])
    expect(clips.translocator_beacon.map((c) => [c.class, c.events.length])).toEqual([['any', 2], ['pistol', 0], ['rifle', 2]])
    expect(clips.translocator_beacon[2].events[1].body.gadgetMarkers?.['54b94882']).toEqual([[0, 0, 0.1]])
    expect(parseDeviceClips(raw, { fbe195c5: {} }).translocator_beacon[0].events.map((e) => e.frame)).toEqual([10])
  })

  it('picks the clip of the holder weapon class, else the any clip', () => {
    const clips = parseDeviceClips(raw, effects).translocator_beacon
    expect(deviceClipFor(clips, 'rifle')?.events[1].frame).toBe(99)
    expect(deviceClipFor(clips, 'turret')?.events[1].frame).toBe(96)
    expect(deviceClipFor(clips, 'pistol')?.events).toEqual([])
    expect(deviceClipFor(undefined, 'rifle')).toBeNull()
  })
})
