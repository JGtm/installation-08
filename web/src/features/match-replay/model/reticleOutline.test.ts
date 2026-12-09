// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { isReticleOutlineOpacity, isReticleOutlineThickness, reticleOutlineValues } from './reticleOutline'

describe('reticleOutlineValues', () => {
  it('reads the settings in hundredths', () => {
    expect(reticleOutlineValues(100, 100)).toEqual({ thickness: 1, opacity: 1 })
    expect(reticleOutlineValues(150, 100)).toEqual({ thickness: 1.5, opacity: 1 })
    expect(reticleOutlineValues(0, 40)).toEqual({ thickness: 0, opacity: 0.4 })
  })
  it('falls back on the defaults outside the game ranges', () => {
    // The game's defaults: thickness 100, opacity 60 (registrar 0x1410ca584).
    expect(reticleOutlineValues(250, 120)).toEqual({ thickness: 1, opacity: 0.6 })
    expect(isReticleOutlineThickness(200)).toBe(true)
    expect(isReticleOutlineThickness(201)).toBe(false)
    expect(isReticleOutlineOpacity(100)).toBe(true)
    expect(isReticleOutlineOpacity(101)).toBe(false)
  })
})
