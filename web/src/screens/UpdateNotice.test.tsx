// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * UpdateNotice.test.tsx — the top bar's update line opens the update dialog (never installs on
 * its own); the dialog offers Update now with the in-place channel and the download page without
 * it, shows the progress and the failure, and Not now or Escape closes it.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UpdateNotice } from './UpdateNotice'
import type { SelfUpdateState } from './useSelfUpdate'
import type { ReleaseState, Updates } from './useUpdates'

const release: ReleaseState = {
  current: '0.2.2',
  latest: '0.2.3',
  url: 'https://github.com/llampwall/hindsight/releases/tag/v0.2.3',
  newer: true,
  checked: true,
  notes: '### Fixes\n- **Faster** loads',
}
const self: SelfUpdateState = {
  enabled: true,
  checked: true,
  available: true,
  current: '0.2.2',
  version: '0.2.3',
  notes: 'Faster loads',
  phase: 'idle',
  done: 0,
  total: 0,
  download: 'https://github.com/llampwall/hindsight/releases/download/v0.2.3/hindsight.exe',
}

function updates(over: Partial<Updates> = {}): Updates {
  return { release, self: null, recheck: vi.fn(), apply: vi.fn(), ...over }
}

afterEach(() => cleanup())

describe('UpdateNotice', () => {
  it('shows nothing without an update', () => {
    const { container } = render(<UpdateNotice updates={updates({ release: { ...release, newer: false } })} />)
    expect(container.textContent).toBe('')
  })

  it('opens the dialog on click instead of installing, with Update now when the channel has it', () => {
    const u = updates({ self })
    render(<UpdateNotice updates={u} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update available' }))
    expect(u.apply).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Update Hindsight' })
    expect(dialog.textContent).toContain('Hindsight 0.2.3')
    expect(dialog.textContent).toContain('You have 0.2.2.')
    expect(screen.getByRole('heading', { name: 'Fixes' })).toBeTruthy()
    expect(dialog.textContent).toContain('hindsight.exe~')
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }))
    expect(u.apply).toHaveBeenCalledTimes(1)
  })

  it('offers the download page without the channel, and Not now closes', () => {
    render(<UpdateNotice updates={updates()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update available' }))
    const link = screen.getByRole('link', { name: 'Open download page' })
    expect(link.getAttribute('href')).toBe(release.url)
    expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes on Escape', () => {
    render(<UpdateNotice updates={updates({ self })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update available' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the progress in the line and the dialog, and the failure with Try again and the download link', () => {
    const { rerender } = render(<UpdateNotice updates={updates({ self: { ...self, phase: 'downloading', done: 50, total: 200 } })} />)
    expect(screen.getByText('Downloading update 0.2.3: 25%')).toBeTruthy()
    const failed = updates({ self: { ...self, phase: 'failed', error: 'disk full' } })
    rerender(<UpdateNotice updates={failed} />)
    expect(screen.getByText('Update failed: disk full')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(failed.apply).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Update failed: disk full')
    expect(screen.getAllByRole('link', { name: 'Download it by hand' }).length).toBe(2)
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[1])
    expect(failed.apply).toHaveBeenCalledTimes(1)
  })
})
