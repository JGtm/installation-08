// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { listenerAtOfTrack } from './soundListenerOf'

describe('listenerAtOfTrack', () => {
  const a = { x: 0, y: 0, z: 1, heading: 0 }
  const b = { x: 1, y: 0, z: 1, heading: 90 }
  const at = listenerAtOfTrack([{ ms: 100, listener: b }, { ms: 0, listener: a }])

  it('takes the exported frame nearest the film time', () => {
    expect(at(40)).toBe(a)
    expect(at(60)).toBe(b)
    expect(at(50)).toBe(a)
  })

  it('holds the first and last frames outside the track, and is null without one', () => {
    expect(at(-30)).toBe(a)
    expect(at(500)).toBe(b)
    expect(listenerAtOfTrack([])(0)).toBeNull()
  })
})
