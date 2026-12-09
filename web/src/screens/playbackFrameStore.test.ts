// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * playbackFrameStore.test.ts — the playback frame's external store: `set` notifies only on a
 * change, `subscribe`'s unsubscribe stops the notifications, and `get` returns the last value.
 */
import { describe, expect, it, vi } from 'vitest'

import { createFrameStore } from './playbackFrameStore'

describe('createFrameStore', () => {
  it('get returns the initial value, then the last value set', () => {
    const store = createFrameStore(0)
    expect(store.get()).toBe(0)
    store.set(42)
    expect(store.get()).toBe(42)
    store.set(7)
    expect(store.get()).toBe(7)
  })

  it('set notifies subscribers only when the value changes', () => {
    const store = createFrameStore(0)
    const cb = vi.fn()
    store.subscribe(cb)
    store.set(1)
    expect(cb).toHaveBeenCalledTimes(1)
    // Setting the same value again does not notify.
    store.set(1)
    expect(cb).toHaveBeenCalledTimes(1)
    store.set(2)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('unsubscribe stops the notifications', () => {
    const store = createFrameStore(0)
    const cb = vi.fn()
    const unsubscribe = store.subscribe(cb)
    store.set(1)
    expect(cb).toHaveBeenCalledTimes(1)
    unsubscribe()
    store.set(2)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('a subscriber unsubscribed is not called when the store is reused', () => {
    const store = createFrameStore(0)
    const cb = vi.fn()
    const unsubscribe = store.subscribe(cb)
    unsubscribe()
    const cb2 = vi.fn()
    store.subscribe(cb2)
    store.set(3)
    expect(cb).not.toHaveBeenCalled()
    expect(cb2).toHaveBeenCalledTimes(1)
  })
})
