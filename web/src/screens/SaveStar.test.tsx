// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SaveStar, saveStarTip } from './SaveStar'

afterEach(cleanup)

describe('SaveStar', () => {
  it('toggles without selecting or opening the row it sits in', () => {
    const onToggle = vi.fn()
    const rowClick = vi.fn()
    const rowOpen = vi.fn()
    render(
      <div onClick={rowClick} onDoubleClick={rowOpen}>
        <SaveStar saved={false} stored={false} onToggle={onToggle} />
      </div>,
    )
    const star = screen.getByRole('button', { name: 'Add to favorites' })
    expect(star.getAttribute('aria-pressed')).toBe('false')
    expect(star.getAttribute('data-tip')).toBe(saveStarTip(false, false))
    fireEvent.click(star)
    fireEvent.doubleClick(star)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(rowClick).not.toHaveBeenCalled()
    expect(rowOpen).not.toHaveBeenCalled()
  })

  it('reads as pressed, and says how to unsave, when saved', () => {
    render(<SaveStar saved stored onToggle={() => {}} />)
    const star = screen.getByRole('button', { name: 'Remove from favorites' })
    expect(star.getAttribute('aria-pressed')).toBe('true')
    expect(star.className).toContain(' on')
    expect(saveStarTip(false, false)).toMatch(/downloads its film/)
    expect(saveStarTip(false, true)).not.toMatch(/downloads/)
  })
})
