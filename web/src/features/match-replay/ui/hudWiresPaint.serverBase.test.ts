// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * A host page serves the scene under its own server base (`setServerBase`): the visor wires' file is
 * asked under that base, never at the page's own root.
 */
import { afterEach, expect, it, vi } from 'vitest'

import { setServerBase } from '@/lib/api/client'
import { ensureHudWireMeshes } from './hudWiresPaint'

afterEach(() => {
  setServerBase('')
  vi.unstubAllGlobals()
})

it('asks the visor wires under the server base', async () => {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 404 }))
  vi.stubGlobal('fetch', fetchMock)
  setServerBase('/api/v1/scene3d')
  await ensureHudWireMeshes()
  expect(fetchMock.mock.calls.map((call) => String((call as unknown[])[0]))).toEqual([
    '/api/v1/scene3d/static/weapons-assets/halo_infinite/hud/hud-wires.json',
  ])
})
