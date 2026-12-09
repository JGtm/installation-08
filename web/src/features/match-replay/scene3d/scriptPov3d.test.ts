// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { povStep } from './scriptPov3d'

describe('povStep', () => {
  const a = { from: 1000, to: 3000, xuid: 'a', mode: 'fp' as const }
  it('does nothing outside a segment or when the same player and mode remain', () => {
    expect(povStep(null, null)).toEqual({ kind: 'none' })
    expect(povStep({ xuid: 'a', mode: 'fp' }, a)).toEqual({ kind: 'none' })
  })
  it('enters, switches player or mode, and leaves', () => {
    expect(povStep(null, a)).toEqual({ kind: 'enter', to: { xuid: 'a', mode: 'fp' } })
    expect(povStep({ xuid: 'b', mode: 'fp' }, a)).toEqual({ kind: 'switch', to: { xuid: 'a', mode: 'fp' } })
    expect(povStep({ xuid: 'a', mode: 'tp' }, a)).toEqual({ kind: 'switch', to: { xuid: 'a', mode: 'fp' } })
    expect(povStep({ xuid: 'a', mode: 'fp' }, null)).toEqual({ kind: 'leave' })
  })
})
