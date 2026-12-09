// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dLook.test.ts — the persisted Bloom setting: on by default, persisted when toggled,
 * read back on mount, and followed by a second reader of the same key (the 3D view).
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { LOOK3D_DEFAULT } from '../scene3d/look3d'
import { BLOOM_KEY, LEVEL_EFFECTS_KEY, useReplay3dLook } from './useReplay3dLook'

beforeEach(() => {
  localStorage.clear()
})

describe('the Bloom setting', () => {
  it('is on by default', () => {
    expect(LOOK3D_DEFAULT.bloom).toBe(true)
    const { result } = renderHook(() => useReplay3dLook())
    expect(result.current.look.bloom).toBe(true)
  })

  it('persists a toggle and reads it back on mount', () => {
    const { result, unmount } = renderHook(() => useReplay3dLook())
    act(() => result.current.toggleBloom())
    expect(result.current.look.bloom).toBe(false)
    expect(localStorage.getItem(BLOOM_KEY)).toBe('false')
    unmount()
    const again = renderHook(() => useReplay3dLook())
    expect(again.result.current.look.bloom).toBe(false)
    // The other settings are untouched.
    expect(again.result.current.look).toEqual({ ...LOOK3D_DEFAULT, bloom: false })
  })

  it('lets a second reader (the 3D view) follow the drawer', () => {
    const drawer = renderHook(() => useReplay3dLook())
    const view = renderHook(() => useReplay3dLook())
    act(() => drawer.result.current.toggleBloom())
    expect(view.result.current.look.bloom).toBe(false)
    act(() => drawer.result.current.toggleBloom())
    expect(view.result.current.look.bloom).toBe(true)
    expect(localStorage.getItem(BLOOM_KEY)).toBe('true')
  })
})

describe('the Map effects setting', () => {
  // Off by default since 2026-12-04: Jordan's frame-rate exception to the on-by-default rule.
  it('is off by default', () => {
    expect(LOOK3D_DEFAULT.levelEffects).toBe(false)
    const { result } = renderHook(() => useReplay3dLook())
    expect(result.current.look.levelEffects).toBe(false)
  })

  it('ignores a value stored under the old on-by-default key', () => {
    localStorage.setItem('replay-3d-level-effects', 'true')
    const { result } = renderHook(() => useReplay3dLook())
    expect(result.current.look.levelEffects).toBe(false)
  })

  it('persists a toggle and reads it back on mount', () => {
    const { result, unmount } = renderHook(() => useReplay3dLook())
    act(() => result.current.toggleLevelEffects())
    expect(result.current.look.levelEffects).toBe(true)
    expect(localStorage.getItem(LEVEL_EFFECTS_KEY)).toBe('true')
    unmount()
    const again = renderHook(() => useReplay3dLook())
    expect(again.result.current.look.levelEffects).toBe(true)
    // The other settings are untouched.
    expect(again.result.current.look).toEqual({ ...LOOK3D_DEFAULT, levelEffects: true })
  })

  it('lets a second reader (the 3D view) follow the drawer', () => {
    const drawer = renderHook(() => useReplay3dLook())
    const view = renderHook(() => useReplay3dLook())
    act(() => drawer.result.current.toggleLevelEffects())
    expect(view.result.current.look.levelEffects).toBe(true)
    act(() => drawer.result.current.toggleLevelEffects())
    expect(view.result.current.look.levelEffects).toBe(false)
    expect(localStorage.getItem(LEVEL_EFFECTS_KEY)).toBe('false')
  })
})
