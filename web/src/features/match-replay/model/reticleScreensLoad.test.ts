// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureReticleScreens, RETICLE_SCREENS_VERSION, reticleScreenOf, setReticleScreens } from './reticleScreens'

const file = (version: number, key: string) => ({
  version,
  template: { nodes: [], binds: [], exprs: [], anims: [], states: [] },
  weapons: { [key]: { spec: { nodes: [], binds: [], exprs: [], anims: [], states: [] } } },
})

describe('ensureReticleScreens', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    setReticleScreens(null)
  })

  it('draws an older file meanwhile and fetches again until the rebuilt one arrives', async () => {
    vi.useFakeTimers()
    const answers = [file(RETICLE_SCREENS_VERSION - 1, 'old'), file(RETICLE_SCREENS_VERSION - 1, 'old'), file(RETICLE_SCREENS_VERSION, 'new')]
    const fetch = vi.fn(async () => ({ ok: true, json: async () => answers.shift() }))
    vi.stubGlobal('fetch', fetch)
    await ensureReticleScreens()
    expect(reticleScreenOf('old')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(reticleScreenOf('new')).toBeNull()
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(reticleScreenOf('new')).not.toBeNull()
    // Current: no more fetches.
    await vi.advanceTimersByTimeAsync(20000)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
