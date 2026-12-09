// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * TopBar.test.tsx — the account sits alone at the right with a small exit icon that still reads
 * "Sign out" to a screen reader and a tooltip, and a page's left setting sits after the mark,
 * before the spacer, away from the account.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./BuildActivity', () => ({ BuildActivity: () => null }))

import { TopBar } from './TopBar'

describe('TopBar', () => {
  it('signs out from a small exit icon named Sign out', () => {
    const onSignOut = vi.fn()
    render(<TopBar gamertag="TasteThePainbow" onSignOut={onSignOut} />)
    const out = screen.getByRole('button', { name: 'Sign out' })
    expect(out.getAttribute('title')).toBe('Sign out')
    expect(out.textContent).toBe('')
    expect(out.querySelector('svg')).not.toBeNull()
    fireEvent.click(out)
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it('puts the left setting after the mark and the right notice after the spacer', () => {
    const { container } = render(
      <TopBar gamertag="TasteThePainbow" onSignOut={() => {}} leftControl={<span data-testid="left" />} topBarControl={<span data-testid="right" />} />,
    )
    const order = [...container.querySelector('.bc-topbar')!.children].map((c) => c.getAttribute('data-testid') ?? c.className)
    expect(order.indexOf('left')).toBeLessThan(order.indexOf('bc-spacer'))
    expect(order.indexOf('right')).toBeGreaterThan(order.indexOf('bc-spacer'))
    expect(order.indexOf('bc-who')).toBeGreaterThan(order.indexOf('right'))
  })
})
