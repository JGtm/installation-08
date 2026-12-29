// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { registerCameraScriptHost, scriptPlayback, stopScript, type CameraScriptHost } from '../scene3d/cameraScriptStore'
import { useMapIntro, type MapIntroDeps } from './useMapIntro'

const camera = { index: 0, order: 0, type: 'start', pos: [0, 0, 10], forward: [1, 0, 0], up: [0, 0, 1], blendS: 0, holdS: 5, fade: 'none', hFov: 78, focusDistance: 20, fStop: 4 }
const deps = (over: Partial<MapIntroDeps>): MapIntroDeps => ({
  matchId: 'm', doc: { frameIntervalMs: 16 } as never, held: false, enabled: true, camera: { mode: 'first', setMode: vi.fn() } as never,
  frameRef: { current: 0 }, playing: false, showFrame: vi.fn(), setPlaying: vi.fn(), scopeRef: { current: null }, ...over,
})
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
let answer: () => void = () => {}
let fetched = vi.fn()
let leave: () => void = () => {}

beforeEach(() => {
  fetched = vi.fn(() => new Promise((resolve) => { answer = () => resolve({ ok: true, json: async () => ({ cameras: [camera, { ...camera, index: 1, order: 1, type: 'end', pos: [5, 0, 10], blendS: 5 }] }) }) }))
  vi.stubGlobal('fetch', fetched)
  leave = registerCameraScriptHost({ setScript: vi.fn(), setScriptTime: vi.fn() } as unknown as CameraScriptHost)
})
afterEach(() => {
  stopScript()
  leave()
  vi.unstubAllGlobals()
})

it('plays once the match is released', async () => {
  const { rerender } = renderHook((d: MapIntroDeps) => useMapIntro(d), { initialProps: deps({ held: true }) })
  expect(fetched).not.toHaveBeenCalled()
  rerender(deps({}))
  answer()
  await settle()
  expect(scriptPlayback()).not.toBeNull()
})

it('does not start in the middle of a match when its setting is turned on there', async () => {
  const { rerender } = renderHook((d: MapIntroDeps) => useMapIntro(d), { initialProps: deps({ enabled: false }) })
  rerender(deps({ enabled: true }))
  await settle()
  expect(fetched).not.toHaveBeenCalled()
  expect(scriptPlayback()).toBeNull()
})

it('does not start after a skip that came while its cameras were being fetched', async () => {
  const { result } = renderHook((d: MapIntroDeps) => useMapIntro(d), { initialProps: deps({}) })
  expect(fetched).toHaveBeenCalledTimes(1)
  act(() => result.current.skipForTool())
  answer()
  await settle()
  expect(scriptPlayback()).toBeNull()
})
