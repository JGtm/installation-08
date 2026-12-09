// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { exportTracks } from './useReplayExport'

const buffer = () => ({ duration: 1 }) as AudioBuffer

describe('exportTracks', () => {
  it('one family heard: the mix alone, never its identical stem as a second track', () => {
    const full = buffer()
    const tracks = exportTracks({ full, families: [{ family: 'sfx', buffer: buffer() }] }, 'en')
    expect(tracks).toHaveLength(1)
    expect(tracks[0].buffer).toBe(full)
  })

  it('two families or more: the mix first, then each stem', () => {
    const tracks = exportTracks({ full: buffer(), families: [{ family: 'sfx', buffer: buffer() }, { family: 'music', buffer: buffer() }] }, 'en')
    expect(tracks).toHaveLength(3)
  })
})
