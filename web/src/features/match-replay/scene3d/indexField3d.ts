// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * indexField3d.ts — ONE FIELD OF THE WEAPON LIBRARY INDEX (`GET /api/weapons`), read on first use.
 *
 * The index is read once per field. While it cannot be read (library not built yet, or built
 * before the field existed and being rebuilt) the field answers null and the read is retried after
 * `RETRY_MS`. The red-reticle ranges (`reticleRanges3d`) and the team banners (`flagBanner3d`)
 * are fields of it.
 */
import * as THREE from 'three'

import { api } from '@/lib/api/client'
import { isNotFound } from '@/lib/replay/queries'

import { LoadGate } from './loadGate3d'
import { sharedLoad } from './sharedLoads3d'

/** Delay before reading the index again after a failed read (ms). */
const RETRY_MS = 15_000

/**
 * Every field read in flight, across the page: an export frame that asked for a field waits for
 * it and renders again (`exportPendingLoads`), as it does for a weapon model. Without it, a frame
 * painted right after the page loads draws what the field's absence draws (the Shock Rifle's
 * pull without its rounds, `shots3d.burstOf`).
 */
export const indexReads = new LoadGate()

/**
 * libraryTexture: a texture of the weapon library (shield noise, particle sprites, banners), its
 * load counted with the index reads so an export frame that asked for it waits for its texels
 * instead of drawing the effect blank. `onError` is told of a failed load.
 */
export function libraryTexture(url: string, onError: (err: unknown) => void): THREE.Texture {
  let done!: () => void
  const loaded = new Promise<void>((resolve) => { done = resolve })
  indexReads.track(loaded)
  // Decoded off the main thread (`createImageBitmap`): an <img> decodes at its first upload, on the
  // frame that first draws it, and the effect sprite strips (512x7680, 360x10240) cost 15-45 ms
  // each on the frames after a seek (Streets, 2026-11-29). The texture's flipY, premultiplied alpha
  // and color space, as its owner set them by the time the file arrives, go into the decode (an
  // ImageBitmap upload ignores the pixel store flags), so the texels match the <img> path's.
  // The file is fetched once per URL and decoded once per URL and decode options for every caller
  // (`sharedLoad`): two layers asking for the same effect image used to fetch and decode it twice
  // (Solitude, load report mx9t8jud). Each caller keeps its own texture; the bitmap is shared, so
  // nothing may close it (three never does on dispose).
  const texture = new THREE.Texture()
  // Settles once the texels are in (or the load failed): a load that must have them waits on it
  // (`libraryTextureLoaded`).
  texture.userData.loaded = loaded
  libraryFile(url)
    .then((blob) => libraryBitmap(url, blob, {
      imageOrientation: texture.flipY ? 'flipY' : 'from-image',
      premultiplyAlpha: texture.premultiplyAlpha ? 'premultiply' : 'none',
      colorSpaceConversion: texture.colorSpace === THREE.NoColorSpace ? 'none' : 'default',
    }))
    .then((bitmap) => {
      texture.image = bitmap
      texture.flipY = false
      texture.premultiplyAlpha = false
      texture.needsUpdate = true
      done()
    })
    .catch((err: unknown) => {
      onError(err)
      done()
    })
  return texture
}

/** libraryTextureLoaded: settles once `texture` (a `libraryTexture`) has its texels or failed; at once for any other texture. Never rejects. */
export function libraryTextureLoaded(texture: THREE.Texture): Promise<void> {
  return (texture.userData.loaded as Promise<void> | undefined) ?? Promise.resolve()
}

/** The library files fetched (by URL) and decoded (by URL and options) for `libraryTexture`. */
const libraryFiles = new Map<string, Promise<Blob>>()
const libraryBitmaps = new Map<string, Promise<ImageBitmap>>()

function libraryFile(url: string): Promise<Blob> {
  return sharedLoad(libraryFiles, url, () => fetch(url).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`)
    return r.blob()
  }))
}

type BitmapOptions = Required<Pick<ImageBitmapOptions, 'imageOrientation' | 'premultiplyAlpha' | 'colorSpaceConversion'>>

function libraryBitmap(url: string, blob: Blob, options: BitmapOptions): Promise<ImageBitmap> {
  const key = `${url}\n${options.imageOrientation}\n${options.premultiplyAlpha}\n${options.colorSpaceConversion}`
  return sharedLoad(libraryBitmaps, key, () => createImageBitmap(blob, options))
}

/** Test hook: forget every shared library file and decode. */
export function resetSharedLibraryTextures(): void {
  libraryFiles.clear()
  libraryBitmaps.clear()
}

export type FetchJson = (url: string, signal: AbortSignal) => Promise<unknown>

/**
 * How long a read index stays shared after it arrives: a whole load. At 10 s a field first asked later
 * in a slow load read the 19.7 MB index again (Solitude, every repeat open of the pkg95 soak: 4.6 s and
 * 16.2 s, load report mx9ub1on), and a field whose part is absent read it again on each retry
 * (`RETRY_MS`). A library rebuilt meanwhile is still seen, by the first retry after the window.
 */
export const SHARED_INDEX_MS = 120_000

type SharedRead = { promise: Promise<unknown>; settledAt: number | null }

/** The index reads shared across every field, by URL (`sharedIndexRead`). */
const sharedReads = new Map<string, SharedRead>()

/**
 * Loads in progress (`holdIndexReads`). While any runs, a settled read never expires: a first open
 * that rebuilds the variant takes over 120 s, and its last field read the 19.7 MB weapon index a
 * second time 175 s after the first (Batch C, Solitude, load report mxa2hag3-uar038, 2026-12-05).
 * The window restarts when the last hold ends.
 */
let holds = 0
let releasedAt = Number.NEGATIVE_INFINITY
let sweepTimer: ReturnType<typeof setTimeout> | null = null

function expired(entry: SharedRead, at: number): boolean {
  return holds === 0 && entry.settledAt != null && at - Math.max(entry.settledAt, releasedAt) > SHARED_INDEX_MS
}

/** Drops every expired read, so the parsed index is freed after its window and not kept until the next read. */
function sweepSharedReads(at: number): void {
  for (const [url, entry] of sharedReads) if (expired(entry, at)) sharedReads.delete(url)
}

function scheduleSweep(now: () => number): void {
  if (sweepTimer != null) clearTimeout(sweepTimer)
  sweepTimer = setTimeout(() => {
    sweepTimer = null
    sweepSharedReads(now())
    if (holds === 0 && [...sharedReads.values()].some((e) => e.settledAt != null)) scheduleSweep(now)
  }, SHARED_INDEX_MS + 1_000)
}

/**
 * holdIndexReads: keeps every shared index read for the length of a load (call when it starts,
 * call the returned release once it is ready or abandoned); the reads then stay shared for
 * `SHARED_INDEX_MS` more. Release is idempotent.
 */
export function holdIndexReads(now: () => number = () => performance.now()): () => void {
  holds++
  let released = false
  return () => {
    if (released) return
    released = true
    holds--
    if (holds === 0) {
      releasedAt = now()
      scheduleSweep(now)
    }
  }
}

/**
 * sharedIndexRead: one read of the index at `url` for every field that asks while it is in flight
 * or for `SHARED_INDEX_MS` after it arrived. Each field used to fetch and parse the whole index
 * (19.7 MB) for itself: 11 times in one Recharge open (load report mx9qsby4-mc89zc, 2026-12-04).
 * A failed read is not kept. `signal` aborts only this caller's wait, never the shared read. The
 * parsed document is shared: a field's `parse` reads it and never writes into it.
 */
export function sharedIndexRead(url: string, signal: AbortSignal, read: (url: string) => Promise<unknown> = (u) => api.get<unknown>(u), now: () => number = () => performance.now()): Promise<unknown> {
  let entry = sharedReads.get(url)
  if (entry && expired(entry, now())) {
    sharedReads.delete(url)
    entry = undefined
  }
  if (!entry) {
    const fresh: SharedRead = { promise: Promise.resolve(), settledAt: null }
    fresh.promise = read(url).then(
      (doc) => {
        fresh.settledAt = now()
        if (holds === 0) scheduleSweep(now)
        return doc
      },
      (err: unknown) => {
        if (sharedReads.get(url) === fresh) sharedReads.delete(url)
        throw err
      },
    )
    sharedReads.set(url, fresh)
    entry = fresh
  }
  if (signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'))
  const shared = entry.promise
  return new Promise<unknown>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    shared.then(
      (doc) => { signal.removeEventListener('abort', onAbort); resolve(doc) },
      (err: unknown) => { signal.removeEventListener('abort', onAbort); reject(err) },
    )
  })
}

/** Test hook: how many shared reads are kept. */
export function sharedIndexReadCount(): number {
  return sharedReads.size
}

/** Test hook: forget every shared read. */
export function resetSharedIndexReads(): void {
  sharedReads.clear()
  holds = 0
  releasedAt = Number.NEGATIVE_INFINITY
  if (sweepTimer != null) clearTimeout(sweepTimer)
  sweepTimer = null
}

export const defaultFetchJson: FetchJson = (url, signal) => sharedIndexRead(url, signal)

/** IndexField — the field `parse` reads out of the index served at `indexUrl` (null: absent). */
export class IndexField<T> {
  private value: T | null = null
  private loading = false
  /** The last read started (settles, never rejects). */
  private reading: Promise<void> | null = null
  private retryAt = 0
  private readonly abort = new AbortController()
  private readonly indexUrl: string
  private readonly parse: (doc: unknown) => T | null
  private readonly fetchJson: FetchJson

  constructor(indexUrl: string, parse: (doc: unknown) => T | null, fetchJson: FetchJson = defaultFetchJson) {
    this.indexUrl = indexUrl
    this.parse = parse
    this.fetchJson = fetchJson
  }

  /** get is the field once read, null before (the first call starts the read). */
  get(): T | null {
    if (!this.value) this.load()
    return this.value
  }

  /** read is the field once its read settles (starts it); null when absent or unreadable. Never rejects. */
  async read(): Promise<T | null> {
    if (this.get()) return this.value
    await this.reading
    return this.value
  }

  dispose(): void {
    this.abort.abort()
  }

  private load(): void {
    if (this.loading || performance.now() < this.retryAt) return
    this.loading = true
    const read = this.fetchJson(this.indexUrl, this.abort.signal).then(
      (doc) => {
        this.value = this.parse(doc)
        if (!this.value) this.retryAt = performance.now() + RETRY_MS
      },
      (err: unknown) => {
        if (this.abort.signal.aborted) return
        if (!isNotFound(err)) console.warn('replay 3D: weapon index unreadable', this.indexUrl, err)
        this.retryAt = performance.now() + RETRY_MS
      },
    ).finally(() => { this.loading = false })
    this.reading = read
    indexReads.track(read)
  }
}
