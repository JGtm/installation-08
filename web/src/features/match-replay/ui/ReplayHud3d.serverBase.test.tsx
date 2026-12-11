// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * A host page imports the scene, then sets the server base when it mounts it (`mountScene`). The
 * HUD set (inks, reticle screens) must be asked under that base, not at import: a load started at
 * import asks the page's own root, fails, and is never asked again.
 */
import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { setServerBase } from '@/lib/api/client'
import { testReplayDoc } from '../test/testDoc'

afterEach(() => {
  setServerBase('')
  vi.unstubAllGlobals()
})

it('asks the HUD set under the server base set after import', async () => {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 404 }))
  vi.stubGlobal('fetch', fetchMock)
  const { ReplayHud3d } = await import('./ReplayHud3d')
  expect(fetchMock).not.toHaveBeenCalled()

  setServerBase('/api/v1/scene3d')
  const doc = testReplayDoc({ frameIntervalMs: 100, tracks: [], roster: [] })
  render(<ReplayHud3d doc={doc} xuid="A" frameRef={{ current: 0 }} locale="en" kills={[]} playWindow={null} timeLimitMs={null} hud="score" />)
  const asked = fetchMock.mock.calls.map((call) => String((call as unknown[])[0]))
  expect(asked).toContain('/api/v1/scene3d/static/weapons-assets/halo_infinite/hud/hud-colors.json')
  expect(asked).toContain('/api/v1/scene3d/static/weapons-assets/halo_infinite/hud/reticle-screens.json')
  expect(asked.filter((url) => url.startsWith('/static/'))).toEqual([])
})
