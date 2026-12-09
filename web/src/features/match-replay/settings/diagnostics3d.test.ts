// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, expect, it, vi } from 'vitest'

import { diagnostics, resetDiagnosticsForTests, setDiagnostics, whileDiagnostics } from './diagnostics3d'

afterEach(() => {
  vi.unstubAllGlobals()
  resetDiagnosticsForTests()
})

const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response)

it('is off when the server cannot answer (an older server, a browser without one)', async () => {
  vi.stubGlobal('fetch', answer({}, false))
  expect((await diagnostics()).enabled).toBe(false)
})

it('runs the watched thing only while the switch is on, and stops it when it goes off', async () => {
  const fetch = answer({ enabled: false, source: 'default', env: 'IT3D_DIAGNOSTICS' })
  vi.stubGlobal('fetch', fetch)
  const stop = vi.fn()
  const start = vi.fn(() => stop)
  const unwatch = whileDiagnostics(start)
  await diagnostics()
  expect(start).not.toHaveBeenCalled()
  fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ enabled: true, source: 'setting', env: 'IT3D_DIAGNOSTICS' }) }) as Response)
  await setDiagnostics(true)
  expect(start).toHaveBeenCalledTimes(1)
  fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ enabled: false, source: 'setting', env: 'IT3D_DIAGNOSTICS' }) }) as Response)
  await setDiagnostics(false)
  expect(stop).toHaveBeenCalledTimes(1)
  unwatch()
  expect(stop).toHaveBeenCalledTimes(1)
})
