// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SHARED_INDEX_MS, holdIndexReads, indexReads, sharedIndexReadCount, libraryTexture, resetSharedIndexReads, resetSharedLibraryTextures, sharedIndexRead } from './indexField3d'

describe('sharedIndexRead', () => {
  beforeEach(() => resetSharedIndexReads())

  it('reads the index once for every field that asks within the window', async () => {
    let t = 0
    const read = vi.fn(async () => ({ schema: 1 }))
    const signal = new AbortController().signal
    const docs = await Promise.all(Array.from({ length: 11 }, () => sharedIndexRead('/api/weapons', signal, read, () => t)))
    // A field first asked late in a slow load (Solitude: 11.5 s after the first read) shares it.
    t = 16_000
    docs.push(await sharedIndexRead('/api/weapons', signal, read, () => t))
    expect(read).toHaveBeenCalledTimes(1)
    expect(new Set(docs).size).toBe(1)
    // Past the window (a retry that must see a library rebuilt meanwhile): it reads again.
    t = SHARED_INDEX_MS + 1
    await sharedIndexRead('/api/weapons', signal, read, () => t)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failed read', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce({ ok: true })
    const signal = new AbortController().signal
    await expect(sharedIndexRead('/api/weapons', signal, read, () => 0)).rejects.toThrow('404')
    await expect(sharedIndexRead('/api/weapons', signal, read, () => 0)).resolves.toEqual({ ok: true })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("aborts only the caller's wait, never the shared read", async () => {
    let finish!: (doc: unknown) => void
    const read = vi.fn(() => new Promise<unknown>((resolve) => { finish = resolve }))
    const gone = new AbortController()
    const first = sharedIndexRead('/api/weapons', gone.signal, read, () => 0)
    const second = sharedIndexRead('/api/weapons', new AbortController().signal, read, () => 0)
    gone.abort()
    await expect(first).rejects.toThrow('aborted')
    finish({ schema: 1 })
    await expect(second).resolves.toEqual({ schema: 1 })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps the read for a whole held load, then for the window after its release', async () => {
    let t = 0
    const read = vi.fn(async () => ({ schema: 1 }))
    const signal = new AbortController().signal
    const release = holdIndexReads(() => t)
    await sharedIndexRead('/api/weapons', signal, read, () => t)
    // A first open that rebuilds the variant: the last field asks 175 s after the first read.
    t = 175_000
    await sharedIndexRead('/api/weapons', signal, read, () => t)
    expect(read).toHaveBeenCalledTimes(1)
    t = 210_000
    release()
    release()
    t = 210_000 + SHARED_INDEX_MS - 1
    await sharedIndexRead('/api/weapons', signal, read, () => t)
    expect(read).toHaveBeenCalledTimes(1)
    t = 210_000 + SHARED_INDEX_MS + 1
    await sharedIndexRead('/api/weapons', signal, read, () => t)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('drops an expired read by timer, not only at the next read', async () => {
    vi.useFakeTimers()
    try {
      let t = 0
      const read = vi.fn(async () => ({ schema: 1 }))
      const signal = new AbortController().signal
      await sharedIndexRead('/api/weapons', signal, read, () => t)
      t = SHARED_INDEX_MS + 2_000
      vi.advanceTimersByTime(SHARED_INDEX_MS + 1_000)
      expect(sharedIndexReadCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('libraryTexture', () => {
  const realFetch = globalThis.fetch
  const realDecode = (globalThis as { createImageBitmap?: unknown }).createImageBitmap
  beforeEach(() => resetSharedLibraryTextures())
  afterEach(() => {
    globalThis.fetch = realFetch
    ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = realDecode
  })

  /** Stubs fetch (`ok` answers) and createImageBitmap; returns both spies. */
  function stub(ok: () => boolean = () => true) {
    const fetchSpy = vi.fn(async () => ({ ok: ok(), status: ok() ? 200 : 503, blob: async () => new Blob(['png']) }) as unknown as Response)
    const decode = vi.fn(async (_blob: Blob, options: ImageBitmapOptions) => ({ width: 2, height: 2, options }) as unknown as ImageBitmap)
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = decode
    return { fetchSpy, decode }
  }

  it('fetches and decodes a file once per URL and decode options, each caller its own texture', async () => {
    const { fetchSpy, decode } = stub()
    const url = '/api/weapons/fx-2178e580.png'
    const a = libraryTexture(url, () => {})
    const b = libraryTexture(url, () => {})
    const srgb = libraryTexture(url, () => {})
    srgb.colorSpace = THREE.SRGBColorSpace
    await indexReads.idle(5_000)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    // Two decode options: the default (linear, no conversion) and the sRGB one.
    expect(decode).toHaveBeenCalledTimes(2)
    expect(a).not.toBe(b)
    expect(a.image).toBe(b.image)
    expect(srgb.image).not.toBe(a.image)
    expect((srgb.image as { options: ImageBitmapOptions }).options.colorSpaceConversion).toBe('default')
    // A later caller within the window shares them too.
    const c = libraryTexture(url, () => {})
    await indexReads.idle(5_000)
    expect(c.image).toBe(a.image)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('does not keep a failed fetch: the next caller fetches again', async () => {
    let up = false
    const { fetchSpy } = stub(() => up)
    const url = '/api/weapons/fx-missing.png'
    const errors: unknown[] = []
    libraryTexture(url, (err) => errors.push(err))
    await indexReads.idle(5_000)
    expect(errors.length).toBe(1)
    up = true
    const t = libraryTexture(url, () => {})
    await indexReads.idle(5_000)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(t.image).toMatchObject({ width: 2 })
  })
})
