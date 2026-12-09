// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setReticleScreens, type ReticleScreens } from '../model/reticleScreens'
import { reticleImage, reticleImagesGen } from './reticleImages'

// Images that "load" at once: each records its url.
const requested: string[] = []
class FakeImage {
  complete = false
  naturalWidth = 0
  private url = ''
  private onLoad: (() => void)[] = []
  addEventListener(type: string, cb: () => void) { if (type === 'load') this.onLoad.push(cb) }
  get src() { return this.url }
  set src(v: string) { this.url = v; requested.push(v); this.complete = true; this.naturalWidth = 8; for (const cb of this.onLoad) cb() }
  decode() { return Promise.resolve() }
}

const empty = { nodes: [], binds: [], exprs: [], anims: [], states: [] }
const file = (bitmaps: Record<string, string>): ReticleScreens => ({ template: empty, weapons: {}, bitmaps })

describe('reticleImages', () => {
  beforeAll(() => { vi.stubGlobal('Image', FakeImage) })
  afterAll(() => { vi.unstubAllGlobals(); setReticleScreens(null) })

  it('loads the bitmaps a replacing file adds (the rebuilt HUD set after a stale one)', () => {
    // The stale file the viewer gets first, then the rebuilt one with the shield screen's glow.
    setReticleScreens(file({ eb1ce02e: 'reticle-eb1ce02e.png' }))
    const gen = reticleImagesGen()
    setReticleScreens(file({ eb1ce02e: 'reticle-eb1ce02e.png', f47d743f: 'reticle-f47d743f.png' }))
    // Its arrival changes the generation, so the canvases that skip unchanged paints draw it.
    expect(reticleImagesGen()).toBeGreaterThan(gen)
    expect(requested.some((u) => u.endsWith('/reticle-f47d743f.png'))).toBe(true)
    expect(reticleImage('f47d743f')).not.toBeNull()
  })
})
