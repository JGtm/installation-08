// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { KillPopup } from '../model/hud3d_logic'
import type { ReplayKill } from '../model/killFeedLogic'
import { ReplayKillPopup3d } from './ReplayKillPopup3d'

const kill = { replayMs: 1000, xuid: 'A', victimGamertag: 'Sandwolf', victimXuid: 'B', medals: [{ tMs: 1000, xuid: 'A', gamertag: 'a', name: 'Stick', label: 'Stick', description: '', imageUrl: '/m.png' }] } as unknown as ReplayKill
const popup = (ageMs: number, opacity = 1): KillPopup => ({ kill, opacity, ageMs, victimAlly: false })

describe('ReplayKillPopup3d (cusc c3e4d873)', () => {
  it('draws the Killed line without a box, the name in the enemy team color', () => {
    const { container } = render(<ReplayKillPopup3d popups={[popup(3000)]} locale="en" />)
    const killed = container.querySelector('[data-hud-medal-item="killed"]')!
    expect(killed.textContent).toBe('Killed Sandwolf')
    expect(container.innerHTML).not.toContain('--replay-hud-shadow')
    const name = [...killed.querySelectorAll('span')].find((s) => s.textContent === 'Sandwolf')!
    expect(name.style.color).toContain('team-enemy')
    // Past the first quarter of the item's life the band is gone.
    expect(container.querySelector('[data-hud-kill-band]')).toBeNull()
  })

  it('sweeps the additive band in at the start of the item', () => {
    const { container } = render(<ReplayKillPopup3d popups={[popup(266)]} locale="en" hudAlpha={0.5} />)
    const band = container.querySelector<HTMLElement>('[data-hud-kill-band]')!
    expect(band.style.mixBlendMode).toBe('plus-lighter')
    // 266 ms of a 4 s life is 66.5 of the animation's 1000: half way in, opacity 0.45, HUD Opacity 0.5.
    expect(Number(band.style.opacity)).toBeCloseTo(0.225)
  })

  it('anchors the feed on the canvas center (right edge 400 left of it, top 210 above it)', () => {
    const { container } = render(<ReplayKillPopup3d popups={[popup(3000)]} locale="en" />)
    const feed = container.querySelector<HTMLElement>('[data-hud-medal-feed]')!
    expect(feed.style.right).toBe('calc(50% + 18.5185cqh)')
    expect(feed.style.top).toBe('calc(50% - 9.7222cqh)')
  })
})
