// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useScoreboardHold } from './useScoreboardHold'

/** One Tab key event at `target`; whether the page kept the browser's focus move from happening. */
function tab(type: 'keydown' | 'keyup', init: KeyboardEventInit = {}, target: EventTarget = document.body): boolean {
  const e = new KeyboardEvent(type, { key: 'Tab', bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(e) })
  return e.defaultPrevented
}

afterEach(() => { document.body.replaceChildren() })

describe('useScoreboardHold', () => {
  it('opens while Tab is held and closes on release', () => {
    const { result } = renderHook(() => useScoreboardHold())
    expect(result.current[0]).toBe(false)
    expect(tab('keydown')).toBe(true)
    expect(result.current[0]).toBe(true)
    tab('keyup')
    expect(result.current[0]).toBe(false)
  })

  it('keeps every repeat of a held Tab from moving the focus', () => {
    const { result } = renderHook(() => useScoreboardHold())
    tab('keydown')
    expect([tab('keydown', { repeat: true }), tab('keydown', { repeat: true })]).toEqual([true, true])
    expect(result.current[0]).toBe(true)
    // A repeat alone opens nothing: the hold began elsewhere, or the window lost it.
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(tab('keydown', { repeat: true })).toBe(true)
    expect(result.current[0]).toBe(false)
  })

  it('leaves Tab alone in a text field and with a modifier', () => {
    const { result } = renderHook(() => useScoreboardHold())
    const input = document.body.appendChild(document.createElement('input'))
    expect(tab('keydown', {}, input)).toBe(false)
    expect(tab('keydown', { repeat: true }, input)).toBe(false)
    expect(tab('keydown', { ctrlKey: true })).toBe(false)
    expect(result.current[0]).toBe(false)
  })
})
