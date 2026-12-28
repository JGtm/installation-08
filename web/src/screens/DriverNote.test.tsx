// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { resetHostDriverForTests } from '../lib/hostSystem'
import { DRIVER_NOTE, DriverNote, DriverNoteLine, weakGraphicsText } from './DriverNote'

describe('DriverNote', () => {
  afterEach(() => resetHostDriverForTests())

  it('shows the line only for an old driver', () => {
    const { rerender } = render(<DriverNoteLine old={true} version="610.88" />)
    expect(screen.getByTestId('driver-note').textContent).toBe(DRIVER_NOTE)
    rerender(<DriverNoteLine old={false} version="621.47" />)
    expect(screen.queryByTestId('driver-note')).toBeNull()
    rerender(<DriverNoteLine old={null} />)
    expect(screen.queryByTestId('driver-note')).toBeNull()
  })

  it('reads the host answer', () => {
    resetHostDriverForTests({ nvidiaDriver: '610.88', nvidiaDriverOld: true })
    render(<DriverNote />)
    expect(screen.getByTestId('driver-note')).toBeTruthy()
  })

  it('names a PC without a graphics card of its own, and only that', () => {
    expect(weakGraphicsText(0)).toBe('No graphics card in this PC: 3D will be slow')
    expect(weakGraphicsText(0.1)).not.toBeNull()
    expect(weakGraphicsText(6)).toBeNull()
    expect(weakGraphicsText(null)).toBeNull()
    expect(weakGraphicsText(undefined)).toBeNull()
  })

  it('stays quiet on a current driver', () => {
    resetHostDriverForTests({ nvidiaDriver: '621.47', nvidiaDriverOld: false })
    render(<DriverNote />)
    expect(screen.queryByTestId('driver-note')).toBeNull()
  })
})
