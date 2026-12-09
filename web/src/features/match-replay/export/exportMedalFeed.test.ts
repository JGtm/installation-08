// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { KillPopup } from '../model/hud3d_logic'
import { paintMedalFeed } from './exportMedalFeed'

/** A recording context: every fillText kept with the fillStyle in effect. */
function recorder() {
  const state: Record<string, unknown> = {}
  const texts: { text: string; x: number; y: number; ink: unknown }[] = []
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 })
      if (prop === 'fillText') return (text: string, x: number, y: number) => { texts.push({ text, x, y, ink: target.fillStyle }) }
      if (prop === 'getTransform') return () => ({ a: 1 })
      if (typeof prop === 'string' && prop in target) return target[prop]
      return () => {}
    },
    set(target, prop, value) { target[prop as string] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, texts }
}

const popup = (over: Partial<KillPopup['kill']> = {}): KillPopup => ({
  kill: { medals: [{ name: 'double_kill', label: 'Double Kill', imageUrl: null }], victimGamertag: 'Bravo', victimXuid: 'B', replayMs: 0, ...over } as unknown as KillPopup['kill'],
  opacity: 1, ageMs: 100, victimAlly: false,
})

describe('paintMedalFeed (the live ReplayKillPopup3d, from the same reads and layout)', () => {
  it('paints the running score, then the medal row, then the Killed line, all right of nothing past the list edge', () => {
    const { ctx, texts } = recorder()
    const rows = paintMedalFeed(ctx, { width: 1920, height: 1080 }, [popup()], { total: 100, opacity: 1 }, 'en', new Map())
    expect(rows).toBe(3)
    expect(texts[0].text).toBe('100')
    expect(texts[1].text).toBe('Double Kill')
    expect(texts.some((t) => t.text === 'Bravo')).toBe(true)
    // Top to bottom, every row left of the list's right edge (400 canvas rows left of center).
    expect(texts[0].y).toBeLessThan(texts[1].y)
    const edge = 960 - 400 * (1080 / 2160)
    for (const t of texts) expect(t.x).toBeLessThan(edge)
  })

  it('paints nothing without a popup or a score', () => {
    const { ctx, texts } = recorder()
    expect(paintMedalFeed(ctx, { width: 1920, height: 1080 }, [], null, 'en', new Map())).toBe(0)
    expect(texts).toHaveLength(0)
  })
})
