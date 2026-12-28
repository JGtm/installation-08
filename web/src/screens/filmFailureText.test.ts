// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { filmFailureText } from './filmFailureText'

describe('filmFailureText', () => {
  it('names each way the decoder ends, as the server words it', () => {
    for (const [error, part] of [
      ['disk full', 'disk'],
      ['the film decoder ran out of memory (4.05 GB used, the limit is 4.03 GB)', 'memory'],
      ['replay build failed: the film decoder took too long and was stopped', 'too long'],
      ['film chunk missing: chunk 12 of 42', 'missing'],
      ['the film decoder crashed: panic: assignment to entry in nil map', 'report it'],
      ['the film decoder stopped unexpectedly (exit code 0xC0000005)', 'report it'],
    ]) expect(filmFailureText(error!)).toContain(part)
  })
  it('leaves the rest to the caller', () => {
    expect(filmFailureText('')).toBeNull()
    expect(filmFailureText('Halo service returned HTTP 503')).toBeNull()
  })
})
