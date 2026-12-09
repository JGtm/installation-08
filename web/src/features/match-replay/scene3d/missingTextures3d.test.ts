// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadTextureOrSkip, missingTexturesSince, resetMissingTexturesForTests } from './missingTextures3d'

const parserGiving = (result: () => Promise<unknown>) => ({ getDependency: vi.fn(() => result()) }) as unknown as GLTFParser

describe('loadTextureOrSkip', () => {
  afterEach(() => {
    resetMissingTexturesForTests()
    vi.restoreAllMocks()
  })

  it('hands back a texture that loaded and records nothing', async () => {
    const t = new THREE.Texture()
    expect(await loadTextureOrSkip(parserGiving(() => Promise.resolve(t)), 3, 'layered material mat_a')).toBe(t)
    expect(missingTexturesSince(0)).toEqual([])
  })

  it('skips a texture GLTFParser resolved null (a failed image), records it and warns once per place', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parser = parserGiving(() => Promise.resolve(null))
    expect(await loadTextureOrSkip(parser, 7, 'layered material mat_b')).toBeNull()
    expect(await loadTextureOrSkip(parser, 8, 'layered material mat_b')).toBeNull()
    const notes = missingTexturesSince(0)
    expect(notes.map((n) => [n.where, n.index, n.reason])).toEqual([
      ['layered material mat_b', 7, 'null'],
      ['layered material mat_b', 8, 'null'],
    ])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('skips a rejected load with its reason', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parser = parserGiving(() => Promise.reject(new RangeError('Array buffer allocation failed')))
    expect(await loadTextureOrSkip(parser, 2, 'light cone')).toBeNull()
    expect(missingTexturesSince(0)[0]).toMatchObject({ where: 'light cone', index: 2, reason: 'Array buffer allocation failed' })
  })

  it('lists only the notes taken since a load began', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parser = parserGiving(() => Promise.resolve(null))
    await loadTextureOrSkip(parser, 1, 'sky object')
    const t0 = performance.now() + 1
    expect(missingTexturesSince(t0)).toEqual([])
  })
})
