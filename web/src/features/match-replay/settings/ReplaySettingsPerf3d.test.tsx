// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplaySettingsPerf3d.test.tsx — the drawer's Performance switches: on by default, costliest
 * first, and a flip reaches the scene's knobs live (`currentPerfToggles` reads the drawer AND the
 * console), with the console knob still able to turn a knob off on its own.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { registerReplay3DExport, type Replay3DExportEntry } from '../export/replay3dExportStore'
import { SCENE3D_TEXT } from '../i18n/scene3dText'
import { PERF_DRAWER_KEYS, PERF_DRAWER_ORDER, PERF_TOGGLES_DEFAULT, currentPerfToggles, type PerfToggles } from '../scene3d/perfToggles3d'
import { persistPreference, resetPreference } from './replayPreferences'
import { Perf3dSection } from './ReplaySettingsPerf3d'

const fresh = (): PerfToggles => ({ ...PERF_TOGGLES_DEFAULT })
let unregister: (() => void) | null = null

beforeEach(() => {
  localStorage.clear()
  for (const k of PERF_DRAWER_ORDER) resetPreference(PERF_DRAWER_KEYS[k])
  unregister = registerReplay3DExport({} as Replay3DExportEntry)
})

afterEach(() => {
  cleanup()
  unregister?.()
  unregister = null
  delete window.__it3dPerfToggles
})

it('shows one switch per knob, costliest first, all on', () => {
  render(<Perf3dSection locale="en" />)
  const switches = screen.getAllByRole('switch')
  expect(switches).toEqual(PERF_DRAWER_ORDER.map((k) => screen.getByRole('switch', { name: SCENE3D_TEXT.en.perf[k].label })))
  for (const s of switches) expect(s.getAttribute('aria-checked')).toBe('true')
  for (const k of PERF_DRAWER_ORDER) expect(currentPerfToggles(fresh())[k]).toBe(true)
})

it('turns each knob off live when its switch is flipped, and back on', () => {
  render(<Perf3dSection locale="en" />)
  for (const k of PERF_DRAWER_ORDER) {
    const toggle = screen.getByRole('switch', { name: SCENE3D_TEXT.en.perf[k].label })
    fireEvent.click(toggle)
    expect(localStorage.getItem(PERF_DRAWER_KEYS[k])).toBe('false')
    expect(currentPerfToggles(fresh())[k]).toBe(false)
    fireEvent.click(toggle)
    expect(currentPerfToggles(fresh())[k]).toBe(true)
  }
})

it('keeps the console knob: off in the console stays off with the drawer on', () => {
  window.__it3dPerfToggles = { ...PERF_TOGGLES_DEFAULT, backFaces: false }
  expect(currentPerfToggles(fresh()).backFaces).toBe(false)
  persistPreference(PERF_DRAWER_KEYS.smaa, 'false')
  const k = currentPerfToggles(fresh())
  expect(k.smaa).toBe(false)
  expect(k.outline).toBe(true)
})

it('reads a stored off at the scene start', async () => {
  vi.resetModules()
  localStorage.setItem(PERF_DRAWER_KEYS.lightCones, 'false')
  const fresh3d = await import('../scene3d/perfToggles3d')
  expect(fresh3d.currentPerfToggles({ ...fresh3d.PERF_TOGGLES_DEFAULT }).lightCones).toBe(false)
  expect(fresh3d.currentPerfToggles({ ...fresh3d.PERF_TOGGLES_DEFAULT }).shadows).toBe(true)
})
