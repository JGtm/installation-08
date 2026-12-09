// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'

import { feedPlateShown } from '../model/feedBackground'
import { dispositionEntries } from './dispositionPalette'
import { gameAudioHaloDefaultsOf, haloDefaultsOf, loadHaloSettings } from './haloSettings'
import {
  applyHaloDefaults,
  clearHaloDefaults,
  persistPreference,
  preferenceFromHalo,
  readStoredChoice,
  readStoredNumber,
  resetPreference,
  subscribePreference,
} from './replayPreferences'

const any = () => true

afterEach(() => {
  clearHaloDefaults()
  localStorage.clear()
})

describe('haloDefaultsOf', () => {
  it("maps Jordan's 2026-12-01 values to the viewer's preferences", () => {
    const d = haloDefaultsOf({
      spec_control_field_of_view: 108,
      spec_control_sharpening: 100,
      hud_opacity: 100,
      friendly_ui_color: 0,
      enemy_ui_color: 3,
      event_feed_background_mode: 1,
      event_feed_background_opacity: 50,
    })
    expect(d.get('replay-3d-fov')).toBe('108')
    expect(d.get('replay-3d-sharpening')).toBe('100')
    expect(d.get('replay-3d-hud-opacity')).toBe('100')
    expect(d.get('replay-team-color-ally')).toBe(dispositionEntries('friendly')[0].name)
    expect(d.get('replay-team-color-enemy')).toBe(dispositionEntries('enemy')[3].name)
    expect(d.get('replay-3d-feed-background-mode')).toBe('yours')
    expect(d.get('replay-3d-feed-background-opacity')).toBe('50')
    expect(haloDefaultsOf({ bloom_enabled: 0 }).get('replay-3d-ui-bloom')).toBe('false')
    expect(haloDefaultsOf({ navpoint_opacity: 70 }).get('replay-3d-navpoint-opacity')).toBe('70')
    expect(haloDefaultsOf({ reticle_outline_thickness: 150 }).get('replay-3d-reticle-outline-thickness')).toBe('150')
    const screen = haloDefaultsOf({ spec_control_screen_effects: 0, spec_control_exposure: 0 })
    expect(screen.get('replay-3d-screen-effects')).toBe('0')
    expect(screen.get('replay-3d-screen-effects-exposure')).toBe('0')
  })

  it('maps the two Observer Team colors to entries of the Observer Team list', () => {
    const d = haloDefaultsOf({ observer_team_1_color: 7, observer_team_2_color: 15 })
    expect(d.get('replay-observer-team-1-color')).toBe('purple')
    expect(d.get('replay-observer-team-2-color')).toBe('yellow')
    expect(haloDefaultsOf({ observer_team_1_color: 0 }).get('replay-observer-team-1-color')).toBe('light_orange')
    expect(haloDefaultsOf({ observer_team_1_color: 16, observer_team_2_color: -1 }).size).toBe(0)
  })

  it('drops what maps to nothing: an index past the list, a non-integer, an unknown key', () => {
    const d = haloDefaultsOf({ enemy_ui_color: 16,event_feed_background_mode: 3, hud_opacity: 50.5, navpoint_opacity: 70.5, spec_control_basic: 3 })
    expect(d.size).toBe(0)
    expect(haloDefaultsOf(null).size).toBe(0)
  })
})

describe('Halo values as defaults', () => {
  it('is the default while the user has set nothing, and the user wins once they do', () => {
    applyHaloDefaults(new Map([['replay-3d-fov', '108']]))
    expect(readStoredNumber('replay-3d-fov', 90, any)).toBe(108)
    expect(preferenceFromHalo('replay-3d-fov')).toBe(true)
    persistPreference('replay-3d-fov', '95')
    expect(readStoredNumber('replay-3d-fov', 90, any)).toBe(95)
    expect(preferenceFromHalo('replay-3d-fov')).toBe(false)
  })

  it('announces itself to readers mounted before it arrived, unless the user set the key', () => {
    localStorage.setItem('replay-3d-hud-opacity', '80')
    const seen: string[] = []
    const off1 = subscribePreference('replay-3d-fov', (v) => seen.push(`fov=${v}`))
    const off2 = subscribePreference('replay-3d-hud-opacity', (v) => seen.push(`hud=${v}`))
    applyHaloDefaults(new Map([['replay-3d-fov', '108'], ['replay-3d-hud-opacity', '100']]))
    off1()
    off2()
    expect(seen).toEqual(['fov=108'])
  })

  it('is what a reset returns to', () => {
    applyHaloDefaults(new Map([['replay-3d-feed-background-mode', 'all']]))
    persistPreference('replay-3d-feed-background-mode', 'none')
    const seen: string[] = []
    const off = subscribePreference('replay-3d-feed-background-mode', (v) => seen.push(v))
    resetPreference('replay-3d-feed-background-mode')
    off()
    expect(seen).toEqual(['all'])
    expect(readStoredChoice('replay-3d-feed-background-mode', 'yours', ['none', 'yours', 'all'])).toBe('all')
  })

  it('leaves the viewer as it was when the server has no settings', async () => {
    const noFiles = (async () => new Response(JSON.stringify({ found: false, values: {} }))) as unknown as typeof fetch
    await loadHaloSettings(noFiles)
    expect(preferenceFromHalo('replay-3d-fov')).toBe(false)
    expect(readStoredNumber('replay-3d-fov', 108, any)).toBe(108)
  })
})

describe('gameAudioHaloDefaultsOf', () => {
  it("maps Jordan's own values (2026-12-07)", () => {
    const d = gameAudioHaloDefaultsOf({
      spec_control_dynamic_range: 1,
      spec_control_master_volume: 10,
      spec_control_music_volume: 1,
      spec_control_dialog_volume: 5,
      spec_control_sfx_volume: 10,
      spec_control_hit_detection_volume: 10,
      spec_control_ambience_volume: 3,
    })
    expect(d).toEqual({ dynamicRange: 1, master: 10, music: 1, dialog: 5, sfx: 10, hitDetection: 10, ambience: 3 })
  })

  it('clamps an out-of-range slider and skips a non-integer or missing one', () => {
    const d = gameAudioHaloDefaultsOf({ spec_control_master_volume: 15, spec_control_sfx_volume: -2, spec_control_music_volume: 5.5 })
    expect(d).toEqual({ master: 10, sfx: 0 })
  })

  it('is null with nothing usable', () => {
    expect(gameAudioHaloDefaultsOf({})).toBeNull()
    expect(gameAudioHaloDefaultsOf(null)).toBeNull()
  })
})

describe('feedPlateShown', () => {
  it('follows the mode: none, yours (the followed player’s lines), all', () => {
    expect([feedPlateShown('none', true), feedPlateShown('yours', true), feedPlateShown('yours', false), feedPlateShown('all', false)]).toEqual([false, true, false, true])
  })
})
