// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { lookKeys } from './footage-compare-look.mjs'

describe('footage comparison look keys', () => {
  it('clears all eleven settings for the default look', () => {
    const keys = lookKeys('default')
    expect(Object.keys(keys)).toHaveLength(11)
    expect(Object.values(keys)).toEqual(Array(11).fill(null))
  })

  it('enables the seven level settings and leaves the four common settings at defaults', () => {
    expect(lookKeys('all')).toEqual({
      'replay-3d-level-exposure': 'true',
      'replay-3d-level-grade': 'true',
      'replay-3d-level-bloom': 'true',
      'replay-3d-level-haze': 'true',
      'replay-3d-level-sky-light': 'true',
      'replay-3d-volumetric-light': 'true',
      'replay-3d-map-effects': 'true',
      'replay-3d-reflections': null,
      'replay-3d-shadows': null,
      'replay-3d-occlusion': null,
      'replay-3d-bloom': null,
    })
  })
})
