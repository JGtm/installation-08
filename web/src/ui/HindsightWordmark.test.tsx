// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HindsightWordmark.test.tsx — the placeholder mark: the name and tagline are real text, and
 * the cropped ring image is decorative (empty alt).
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HindsightWordmark, WORDMARK_IMAGE } from './HindsightWordmark'

describe('HindsightWordmark', () => {
  it('renders the name and tagline as text over a decorative ring image', () => {
    const { container } = render(<HindsightWordmark className="bc-home-logo" />)
    expect(screen.getByText('HINDSIGHT')).toBeTruthy()
    const tagline = container.querySelector('.bc-wordmark-tagline')
    expect(tagline?.textContent).toBe('REPLAY · ANALYSIS · SIMULATION')
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toBe(WORDMARK_IMAGE)
    expect(img?.getAttribute('alt')).toBe('')
    expect(container.firstElementChild?.className).toBe('bc-wordmark bc-home-logo')
  })
})
