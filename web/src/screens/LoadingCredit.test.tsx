// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LoadingCredit } from './LoadingCredit'
import { FULL_CREDITS_URL } from './HomeCredits'

afterEach(cleanup)

describe('LoadingCredit', () => {
  it('shows the labeled gamertag and links the repository to open outside the app', () => {
    render(<LoadingCredit />)
    expect(screen.getByText('XBL: TasteThePainbow')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'github.com/llampwall/hindsight' })
    expect(link.getAttribute('href')).toBe('https://github.com/llampwall/hindsight')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })
  it('keeps the full-credits link on the same repository', () => {
    expect(FULL_CREDITS_URL).toBe('https://github.com/llampwall/hindsight#credits')
  })
})
