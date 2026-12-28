// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearFreshRetry, freshRetryOf, notePageLoad, resetPageLoadsForTests, retryOnFreshPage } from './freshPageRetry3d'

describe('retryOnFreshPage', () => {
  beforeEach(() => {
    resetPageLoadsForTests()
    sessionStorage.clear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('never reloads the page\'s first load (it is already fresh)', () => {
    notePageLoad()
    const reload = vi.fn()
    expect(retryOnFreshPage('/api/matches/a/mesh.glb', 'failed', reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads a later load once per map, then lets it fail (no reload loop)', () => {
    notePageLoad()
    notePageLoad()
    const reload = vi.fn()
    expect(retryOnFreshPage('/api/matches/a/mesh.glb?quality=high', 'failed', reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    // The fresh page's own counter starts again, but a later load there must not loop.
    notePageLoad()
    expect(retryOnFreshPage('/api/matches/a/mesh.glb?quality=high', 'failed', reload)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('may retry a map again once it has loaded whole', () => {
    notePageLoad()
    notePageLoad()
    const reload = vi.fn()
    expect(retryOnFreshPage('m', 'failed', reload)).toBe(true)
    clearFreshRetry('m')
    expect(retryOnFreshPage('m', 'failed', reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('freshRetryOf gives the retry back after a whole load, not after one with textures missing', () => {
    notePageLoad()
    notePageLoad()
    const reload = vi.fn()
    expect(freshRetryOf('m', reload).failed('failed')).toBe(true)
    const partial = freshRetryOf('m', reload)
    expect(partial.failed('2 textures')).toBe(false)
    partial.ready()
    expect(freshRetryOf('m', reload).failed('failed')).toBe(false)
    freshRetryOf('m', reload).ready()
    expect(freshRetryOf('m', reload).failed('failed')).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
