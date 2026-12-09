// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { defaultSettings, type GameAudioSettings } from '../sound/gameAudioSettings'
import { GameAudioSection } from './ReplaySettingsGameAudio'

function Harness({ spy }: { spy: (s: GameAudioSettings) => void }) {
  const [s, setS] = useState(defaultSettings())
  return (
    <GameAudioSection
      settings={s}
      onChange={(n) => {
        spy(n)
        setS(n)
      }}
    />
  )
}

it('renders Dynamic range and the six sliders at the defaults, and changes the settings', () => {
  const spy = vi.fn()
  render(<Harness spy={spy} />)
  const dynamic = screen.getByRole('radio', { name: 'Dynamic' })
  const compressed = screen.getByRole('radio', { name: 'Compressed' })
  expect(dynamic.getAttribute('aria-checked')).toBe('true')
  expect(screen.getAllByText(/Compressed: all sounds are mixed evenly/).length).toBeGreaterThan(0)
  for (const name of ['Master', 'Music', 'Dialog', 'Sound effects', 'Hit detection', 'Ambience']) {
    expect((screen.getByRole('slider', { name }) as HTMLInputElement).value).toBe('10')
  }
  fireEvent.click(compressed)
  expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ dynamicRange: 1 }))
  expect(compressed.getAttribute('aria-checked')).toBe('true')
  fireEvent.change(screen.getByRole('slider', { name: 'Ambience' }), { target: { value: '3' } })
  expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ ambience: 3, dynamicRange: 1, sfx: 10 }))
  expect((screen.getByRole('slider', { name: 'Ambience' }) as HTMLInputElement).value).toBe('3')
})

const NOTICE = 'The compressor could not load; the mix is playing uncompressed.'

function stubSound(own: 'loading' | 'worklet' | 'passthrough', world: 'loading' | 'worklet' | 'passthrough') {
  ;(window as unknown as { __it3dSound?: unknown }).__it3dSound = {
    own: { compressor: own, bypassed: false, reductionDb: 0, maxReductionDb: 0 },
    world: { compressor: world, bypassed: false, reductionDb: 0, maxReductionDb: 0 },
    settings: null,
  }
}

it('shows the passthrough notice only in Compressed Mode when a compressor could not load', async () => {
  stubSound('passthrough', 'worklet')
  const s = { ...defaultSettings(), dynamicRange: 1 as const }
  render(<GameAudioSection settings={s} onChange={() => {}} />)
  expect(await screen.findByText(NOTICE)).toBeTruthy()

  delete (window as unknown as { __it3dSound?: unknown }).__it3dSound
})

it('shows nothing when both compressors loaded, or Dynamic Mode is selected', async () => {
  stubSound('worklet', 'worklet')
  const compressed = { ...defaultSettings(), dynamicRange: 1 as const }
  const { rerender } = render(<GameAudioSection settings={compressed} onChange={() => {}} />)
  await new Promise((r) => setTimeout(r, 0))
  expect(screen.queryByText(NOTICE)).toBeNull()

  stubSound('passthrough', 'worklet')
  rerender(<GameAudioSection settings={defaultSettings()} onChange={() => {}} />)
  await new Promise((r) => setTimeout(r, 0))
  expect(screen.queryByText(NOTICE)).toBeNull()

  delete (window as unknown as { __it3dSound?: unknown }).__it3dSound
})
