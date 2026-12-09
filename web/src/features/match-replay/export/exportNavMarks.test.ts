// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { fontWithSize, NavMarkPainter, resolveInk, tintPixels } from './exportNavMarks'
import type { ExportNavMark3d } from './replay3dExportStore'

/** A recording context: the texts and images drawn, with the alpha and font in effect. */
function recorder() {
  const state: Record<string, unknown> = { globalAlpha: 1 }
  const texts: { text: string; font: unknown; alpha: unknown }[] = []
  const images: { w: number; h: number; alpha: unknown }[] = []
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop === 'fillText') return (text: string) => { texts.push({ text, font: target.font, alpha: target.globalAlpha }) }
      if (prop === 'drawImage') return (_i: unknown, _x: number, _y: number, w: number, h: number) => { images.push({ w, h, alpha: target.globalAlpha }) }
      if (typeof prop === 'string' && prop in target) return target[prop]
      return () => {}
    },
    set(target, prop, value) { target[prop as string] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, texts, images }
}

describe('NavMarkPainter (the navpoint labels of the 3D view, from the layers\' own parts)', () => {
  it('paints each part of a shown marker at its group alpha times the marker opacity, a sprite contained in its box', () => {
    const { ctx, texts, images } = recorder()
    const sprite = { width: 64, height: 32 } as unknown as HTMLImageElement
    const painter = new NavMarkPainter(new Map([['/hex.png', sprite]]))
    const mark: ExportNavMark3d = {
      x: 100, y: 200, scale: 0.8, opacity: 0.5,
      parts: [
        { kind: 'image', url: '/hex.png', width: 100, height: 100, dx: 0, dy: 0, alpha: 1 },
        { kind: 'text', text: 'SHOCK RIFLE', font: "600 Industry, sans-serif", em: 50, color: '#fff', dx: 0, dy: -60, alpha: 0.5 },
        { kind: 'image', url: '/missing.png', width: 10, height: 10, dx: 0, dy: 0, alpha: 1 },
      ],
    }
    expect(painter.paint(ctx, [mark], 1, 1080)).toBe(2)
    expect(images).toEqual([{ w: 100, h: 50, alpha: 0.5 }])
    expect(texts).toEqual([{ text: 'SHOCK RIFLE', font: '600 50px Industry, sans-serif', alpha: 0.25 }])
  })

  it('paints nothing for a marker faded out', () => {
    const { ctx, texts } = recorder()
    const mark: ExportNavMark3d = { x: 0, y: 0, scale: 1, opacity: 0, parts: [{ kind: 'text', text: '1.0m', font: 'italic 700 X', em: 10, color: '#fff', dx: 0, dy: 0, alpha: 1 }] }
    expect(new NavMarkPainter(new Map()).paint(ctx, [mark], 1, 1080)).toBe(0)
    expect(texts).toHaveLength(0)
  })
})

describe('navpoint paint helpers', () => {
  it('resolves a CSS variable with its fallback, as the DOM would', () => {
    const vars: Record<string, string> = { '--team-enemy': '#e0407a' }
    const read = (n: string) => vars[n] ?? ''
    expect(resolveInk('var(--team-enemy)', read)).toBe('#e0407a')
    expect(resolveInk('var(--replay-hud-weapon,#c7ebfa)', read)).toBe('#c7ebfa')
    expect(resolveInk('#F2DF9A', read)).toBe('#F2DF9A')
  })

  it('puts the size before the family', () => {
    expect(fontWithSize("italic 700 'Normative Pro', sans", 12)).toBe("italic 700 12px 'Normative Pro', sans")
    expect(fontWithSize('600 Industry, sans', 9)).toBe('600 9px Industry, sans')
  })

  it('tints in linear light, alpha by the tint alpha (the DOM feColorMatrix in linearRGB)', () => {
    const px = new Uint8ClampedArray([255, 128, 0, 200])
    tintPixels(px, [1, 0.5, 1, 0.5])
    expect(px[0]).toBe(255)
    // sRGB 128 is linear 0.216; half is 0.108, sRGB 92.
    expect(px[1]).toBe(92)
    expect(px[2]).toBe(0)
    expect(px[3]).toBe(100)
  })
})
