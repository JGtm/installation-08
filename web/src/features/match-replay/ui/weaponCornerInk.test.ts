// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { weaponCornerInks, weaponCornerTokens } from './weaponCornerInk'

describe('weaponCornerInks (cui 869eb7e0 chain)', () => {
  it('gives the decoded inks at HUD Opacity 100 (Library cui-colors-linear.md)', () => {
    // Icon line art (0.598, 0.806, 1) at 1.1 x 1.2; magazine (0.754, 0.881, 1) at 1.1 with its 0.11
    // glow; reserve hud_wires at 1.1 with its glow.
    expect(weaponCornerInks(100)).toEqual({ icon: '#ace8ff', mag: '#cdf2ff', reserve: '#9adaff' })
  })

  it('saturates the magazine to white at HUD Opacity 200', () => {
    const k = weaponCornerInks(200)
    expect(k.mag).toBe('#ffffff')
    expect(k.icon).toBe('#ebffff')
    expect(k.reserve).toBe('#d2ffff')
  })

  it('leaves the part below 100 to the HUD group\'s CSS opacity', () => {
    expect(weaponCornerInks(50)).toEqual(weaponCornerInks(100))
  })

  it('feeds the corner tokens', () => {
    expect(weaponCornerTokens(100)['--replay-hud-weapon']).toBe('#ace8ff')
    expect(weaponCornerTokens(100)['--replay-hud-weapon-mag']).toBe('#cdf2ff')
  })
})
