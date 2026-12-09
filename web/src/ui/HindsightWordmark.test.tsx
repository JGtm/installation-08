// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HindsightWordmark.test.tsx — the home title mark: the stacked logo image carries the name as
 * its alt text, and the tagline is real text.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HindsightWordmark, WORDMARK_IMAGE } from './HindsightWordmark'

describe('HindsightWordmark', () => {
  it('renders the stacked logo named Hindsight over the tagline text', () => {
    const { container } = render(<HindsightWordmark className="bc-home-logo" />)
    const img = screen.getByAltText('Hindsight')
    expect(img.getAttribute('src')).toBe(WORDMARK_IMAGE)
    expect(WORDMARK_IMAGE).toBe('/hindsight-logo-stacked.svg')
    const tagline = container.querySelector('.bc-wordmark-tagline')
    expect(tagline?.textContent).toBe('REPLAY · ANALYSIS · SIMULATION')
    expect(container.firstElementChild?.className).toBe('bc-wordmark bc-home-logo')
  })
})
