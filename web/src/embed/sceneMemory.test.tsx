// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * sceneMemory.test.tsx — WHAT A CLOSED SCENE LEAVES BEHIND IN THE HOST PAGE. The whole scene is
 * mounted through `mountScene` (the real view, a real renderer on a fake WebGL context, the map
 * replaced by a small one), loaded to `ready`, then unmounted, twice on the same map:
 *  - nothing keeps the closed scene's match (document, players, layers) alive: the scene empties itself
 *    two seconds after the close, what the console hooks left on `window` may keep is that husk;
 *  - the second opening reuses the one cached map, and the map waiting in the cache keeps neither
 *    the closed scene's batch nor its probe copies;
 *  - the frame loop stops, the page-wide listeners and the load signal leave with the scene;
 *  - the session libraries keep no match's load gate;
 *  - a host page caps the session cache at `HOST_PAGE_CACHE_CAP_BYTES`.
 *
 * "Kept alive" is read on the garbage collector itself (`--expose-gc` turned on at run time, a weak
 * reference to the match), with a control object that must be collected in the same turns.
 */
import v8 from 'node:v8'
import vm from 'node:vm'

import { act } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { replay3DExportEntry } from '@/features/match-replay/export/replay3dExportStore'
import { GlowAnimator } from '@/features/match-replay/scene3d/glowAnimation3d'
import type { MapModel } from '@/features/match-replay/scene3d/mapModel'
import { cachedWeaponModels, sessionAssetCache } from '@/features/match-replay/scene3d/sessionAssetCache3d'
import { getSessionKtx2Loader, getSessionRenderer } from '@/features/match-replay/scene3d/sessionRenderer3d'
import { HOST_PAGE_CACHE_CAP_BYTES } from '@/features/match-replay/scene3d/sessionCache3d'
import { serverUrl } from '@/lib/api/client'
import { installFakeWebgl } from '@/test/fakeWebgl'

import { mountScene, releaseSceneSession, type PageAction3dInputs, type ServedReplayDocument } from './index'

v8.setFlagsFromString('--expose_gc')
const gc = vm.runInNewContext('gc') as () => void

/** The maps the mocked loader made, each with what the tests read of it. */
const maps = vi.hoisted(() => ({ made: [] as { unbatched: number; disposed: number; glow: { size: number } }[] }))

/** A small map: four boxes, a glow animator with no entry of its own (its baseline is empty). */
function smallMap(): MapModel {
  const root = new THREE.Group()
  const surfaces: THREE.Mesh[] = []
  for (let i = 0; i < 4; i++) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 1, 10), new THREE.MeshStandardMaterial())
    mesh.position.set(i * 10, 0, 0)
    root.add(mesh)
    surfaces.push(mesh)
  }
  const glowAnimation = new GlowAnimator()
  glowAnimation.markBaseline()
  const record = { unbatched: 0, disposed: 0, glow: glowAnimation }
  maps.made.push(record)
  return {
    root, pickables: surfaces, seeThrough: [], glass: [], decor: [], surfaces, animations: [], glowAnimation, bvhUpload: null,
    ciel: null, sunIntensity: null, bakedSun: null, sunColor: null, forgeSkyColor: null, exposureStops: null, adaptation: null,
    sun: null, baked: null, reflections: [], reflectionPlaces: [], reflectionVolumes: [], forgeReflectionVolumes: [],
    globalCube: null, globalCubeReferenced: false, forgeProbeBake: false, deferredReflections: null, dwsGrade: null,
    bloom: null, lightShafts: null, fog: null, placedLights: [],
    batchDraws: () => {},
    unbatchDraws: () => { record.unbatched++ },
    dispose: () => { record.disposed++ },
  }
}

vi.mock('@/features/match-replay/scene3d/mapModel', async (original) => ({
  ...(await original<typeof import('@/features/match-replay/scene3d/mapModel')>()),
  loadMapModel: async () => smallMap(),
}))
vi.mock('@/features/match-replay/scene3d/meshFetch', async (original) => ({
  ...(await original<typeof import('@/features/match-replay/scene3d/meshFetch')>()),
  fetchMesh: async () => new ArrayBuffer(8),
}))

/** Two players and a little action, so the action layers have something to build. */
function servedDocument(): ServedReplayDocument {
  return {
    matchId: 'm1',
    titleSlug: 'halo_infinite',
    schemaVersion: 130,
    frameCount: 40,
    frameIntervalMs: 100,
    bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    roster: [{ filmIndex: 3, name: 'Alpha', xuid: 'xuid-1', seat: 0 }, { filmIndex: 4, name: 'Bravo', xuid: 'xuid-2', seat: 1 }],
    tracks: [
      { slot: 7, team: 0, xuid: 'xuid-1', startFrame: 2, points: [{ t: 2, x: 10, y: 20 }, { t: 30, x: 12, y: 22 }] },
      { slot: 8, team: 1, xuid: 'xuid-2', startFrame: 2, points: [{ t: 2, x: 30, y: 20 }, { t: 30, x: 32, y: 22 }] },
    ],
    grenades: [{ i: 0, rank: 1, s: 'frag', slot: 7, t: 5, x: 1, y: 2, deto: { t: 12, x: 3, y: 4, z: 1.5 } }],
    shots: [{ slot: 7, t: 3, x: 1, y: 2, o: 4 }, { slot: 8, t: 4, x: 1, y: 2 }],
    damage: [{ t: 5, slot: 7, by: 8, effect: 'shield', shield: 10, body: 0 }],
    drawnWeapons: [{ slot: 7, t: 3, d: 1 }],
    killCauses: [{ feedMs: 1200, killer: 'xuid-1', class: 'weapon' }],
  } as ServedReplayDocument
}

/** Every ink reads as one color: the tests read what is kept, not what is drawn. */
const anyInk: unknown = new Proxy(() => '#fff', {
  get: (_target, key) => (key === 'teamOf' ? () => ({ fx: [1, 1, 1], outline: [1, 1, 1] }) : anyInk),
})
const ACTION = {
  shotFx: [],
  kills: [],
  mapObjectives: [],
  allegiance: { ofTeam: () => 'ally', ofXuid: () => 'ally' },
  pageAllegiance: { ofXuid: () => 'ally' },
  inks: anyInk,
  show: {
    shots: true, kills: true, weaponPads: true, groundWeapons: true, groundWeaponsSpecialOnly: false, groundWeaponsStarting: true,
    placements: true, vehicles: true, objectives: true, flags: true, vipCrown: true, bombCarrier: true,
  },
  shotHoldFrames: 3,
  framesPerSecond: 10,
  deathHoldFrames: 10,
  colorOfSlot: () => '#fff',
  colorOfXuid: () => '#fff',
  nameOfSlot: () => null,
  nameOfXuid: () => 'A',
  seatedOfXuid: () => true,
  locale: 'en',
} as unknown as PageAction3dInputs

function json(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

/** The server: the map is built, the variant layer failed (no layer), everything else is absent. */
async function serve(url: string): Promise<Response> {
  if (url.includes('/mesh/')) return json({ state: 'ready', moduleKey: 'mod' })
  if (url.includes('/variant/')) return json({ state: 'failed' })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' } as unknown as Response
}

/** Lets the scene load, in act, until it says `ready` (bounded). */
async function untilReady(): Promise<string | undefined> {
  const end = Date.now() + 10_000
  while (Date.now() < end && document.documentElement.dataset.it3dSceneLoad !== 'ready') {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
  return document.documentElement.dataset.it3dSceneLoad
}

/** Whether `ref`'s object has been collected after a few collections, each in its own turn. */
async function collected(ref: WeakRef<object>, afterHusk = false): Promise<boolean> {
  // A closed scene's own timer empties it two seconds after the close (`ReplayScene3d.dispose`): collected after that.
  if (afterHusk) await new Promise((resolve) => setTimeout(resolve, 2100))
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    gc()
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (ref.deref() === undefined) return true
  }
  return false
}

/** Frames asked of the browser and not yet run or cancelled. */
const frames = new Set<number>()
/** Listeners on the window and the document, by target and type (added minus removed). */
const listeners = new Map<string, number>()
const restores: (() => void)[] = []

function watchFramesAndListeners(): void {
  const request = window.requestAnimationFrame
  const cancel = window.cancelAnimationFrame
  window.requestAnimationFrame = (callback) => {
    const id = request.call(window, (time) => {
      frames.delete(id)
      callback(time)
    })
    if (!new Error().stack?.includes('gpuHeartbeat3d')) frames.add(id) // the heartbeat is the page's, installed once with the session renderer
    return id
  }
  window.cancelAnimationFrame = (id) => {
    frames.delete(id)
    cancel.call(window, id)
  }
  const add = EventTarget.prototype.addEventListener
  const remove = EventTarget.prototype.removeEventListener
  const count = (target: EventTarget, type: string, delta: number) => {
    const name = target === window ? 'window' : target === document ? 'document' : null
    if (name) listeners.set(`${name}:${type}`, (listeners.get(`${name}:${type}`) ?? 0) + delta)
  }
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
    count(this, type, 1)
    return (add as (...args: unknown[]) => void).call(this, type, ...rest)
  } as typeof add
  EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
    count(this, type, -1)
    return (remove as (...args: unknown[]) => void).call(this, type, ...rest)
  } as typeof remove
  restores.push(() => {
    window.requestAnimationFrame = request
    window.cancelAnimationFrame = cancel
    EventTarget.prototype.addEventListener = add
    EventTarget.prototype.removeEventListener = remove
  })
}

/** The page-wide listeners still on, as `target:type=count`, sorted. */
function liveListeners(): string[] {
  return [...listeners].filter(([, n]) => n > 0).map(([key, n]) => `${key}=${n}`).sort()
}

/**
 * forgetDevRoot lets React's development build forget the last root that updated state in a passive
 * effect: it keeps that root (and what it last rendered) in a module variable until another root does
 * the same. The production build the host ships has no such variable, so the test clears it.
 */
function forgetDevRoot(): void {
  function Nudge() {
    const [n, set] = useState(0)
    useEffect(() => { if (n < 1) set(1) }, [n])
    return null
  }
  const scratch = createRoot(document.createElement('div'))
  act(() => scratch.render(<Nudge />))
  act(() => scratch.unmount())
}

/** A page container, as the host would give: a new one per opening, removed from the page and let go at the close. */
function newContainer(): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: 640 })
  Object.defineProperty(el, 'clientHeight', { value: 360 })
  document.body.appendChild(el)
  return el
}

/**
 * openAndClose mounts the scene on `served`, waits for it to load, and unmounts it. Its own
 * function, so that nothing of the scene stays on the test's stack: only the weak reference leaves.
 */
async function openAndClose(served: ServedReplayDocument = servedDocument()): Promise<{ load: string | undefined; scene: WeakRef<object> | null; match: WeakRef<object>; control: WeakRef<object> }> {
  const el = newContainer()
  const handle = mountScene(el, {
    serverBase: '/s', matchId: 'm1', document: served, frameRef: { current: 3 }, followedXuid: 'xuid-1',
    cameraMode: 'fp', view: '3d', quality: 'standard', locale: 'en', action: ACTION,
  })
  const load = await untilReady()
  const source = replay3DExportEntry()?.source
  const scene = source ? new WeakRef<object>(source) : null
  act(() => handle.unmount())
  forgetDevRoot()
  el.remove()
  return { load, scene, match: new WeakRef<object>(served), control: new WeakRef<object>({ control: true }) }
}

beforeAll(() => {
  restores.push(installFakeWebgl())
  watchFramesAndListeners()
})

afterAll(() => {
  for (const restore of restores.splice(0).reverse()) restore()
})

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', serve)
  maps.made.length = 0
  sessionAssetCache.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a closed scene in a host page', () => {
  it('is kept by nothing once unmounted, its match with it', async () => {
    const first = await openAndClose()
    expect(first.load).toBe('ready')
    expect(first.scene).not.toBeNull()
    expect(await collected(first.control)).toBe(true)
    // The match goes, whatever still holds the scene's husk: the scene empties itself two seconds after the close
    // (`ReplayScene3d.dispose`), and the console hooks that may keep the husk reach no match data.
    expect(await collected(first.match, true)).toBe(true)
    // A second opening on the cached map and libraries: the first match's view built them, the second keeps nothing either.
    const second = await openAndClose()
    expect(second.load).toBe('ready')
    expect(await collected(second.match, true)).toBe(true)
  }, 30_000)

  it('reopens on the one cached map, which keeps nothing of the closed scene', async () => {
    await openAndClose()
    await openAndClose()
    // One map loaded, one map entry: the second opening is a cache hit, no copy.
    expect(maps.made).toHaveLength(1)
    const mapEntries = sessionAssetCache.debugEntries().filter((e) => e.key.startsWith('map:'))
    expect(mapEntries).toEqual([{ key: `map:${serverUrl('/s/api/matches/m1/mesh.glb')}`, bytes: expect.any(Number), refCount: 0 }])
    // Each closing let go of that scene's batch and of the glow entries of its probe copies.
    expect(maps.made[0].unbatched).toBe(2)
    expect(maps.made[0].glow.size).toBe(0)
  }, 30_000)

  it('stops its frame loop and takes its page-wide listeners and load signal with it', async () => {
    await openAndClose()
    await new Promise((resolve) => setTimeout(resolve, 50))
    const afterFirst = liveListeners()
    expect(frames.size).toBe(0)
    expect(document.documentElement.dataset.it3dSceneLoad).toBeUndefined()
    expect(afterFirst.filter((l) => l.startsWith('document:keydown') || l.startsWith('window:'))).toEqual([])
    await openAndClose()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(frames.size).toBe(0)
    expect(liveListeners()).toEqual(afterFirst)
  }, 30_000)

  it('leaves the cached libraries without the match load gate', async () => {
    await openAndClose()
    const weapons = cachedWeaponModels(serverUrl('/s/api/weapons'))
    expect(weapons).toBeDefined()
    expect(weapons!.gate).toBeUndefined()
  }, 30_000)

  it('caps the session cache at the host page cap', async () => {
    await openAndClose()
    expect(sessionAssetCache.cap).toBe(HOST_PAGE_CACHE_CAP_BYTES)
  }, 30_000)
})

describe('releaseSceneSession', () => {
  /** Fake decoding workers put in the session KTX2 loader's pool (jsdom starts none). */
  function fakeWorkers(count: number): { terminate: ReturnType<typeof vi.fn> }[] {
    const pool = (getSessionKtx2Loader() as unknown as { workerPool: { workers: unknown[] } }).workerPool
    const workers = Array.from({ length: count }, () => ({ terminate: vi.fn(), postMessage: vi.fn(), addEventListener: vi.fn() }))
    pool.workers.push(...workers)
    return workers
  }

  it('frees the cache, the renderer and its context, and the decoding workers', async () => {
    await openAndClose()
    const weapons = cachedWeaponModels(serverUrl('/s/api/weapons'))!
    const weaponsDispose = vi.spyOn(weapons, 'dispose')
    const renderer = getSessionRenderer()
    const rendererDispose = vi.spyOn(renderer, 'dispose')
    const contextLoss = vi.spyOn(renderer, 'forceContextLoss')
    const workers = fakeWorkers(3)
    expect(sessionAssetCache.size).toBeGreaterThan(0)
    releaseSceneSession()
    expect(sessionAssetCache.size).toBe(0)
    expect(sessionAssetCache.totalBytes).toBe(0)
    expect(maps.made[0].disposed).toBe(1)
    expect(weaponsDispose).toHaveBeenCalledTimes(1)
    expect(rendererDispose).toHaveBeenCalledTimes(1)
    expect(contextLoss).toHaveBeenCalledTimes(1)
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(renderer.domElement.isConnected).toBe(false)
  }, 30_000)

  it('lets the next opening work, loading everything again on a new renderer', async () => {
    await openAndClose()
    const before = getSessionRenderer()
    releaseSceneSession()
    const again = await openAndClose()
    expect(again.load).toBe('ready')
    expect(maps.made).toHaveLength(2)
    expect(getSessionRenderer()).not.toBe(before)
    expect(await collected(again.match, true)).toBe(true)
  }, 30_000)

  it('waits for the mounted scene to unmount (a host page cleans up before its scene does)', async () => {
    const el = newContainer()
    const handle = mountScene(el, {
      serverBase: '/s', matchId: 'm1', document: servedDocument(), frameRef: { current: 3 }, followedXuid: 'xuid-1',
      cameraMode: 'fp', view: '3d', quality: 'standard', locale: 'en', action: ACTION,
    })
    expect(await untilReady()).toBe('ready')
    const renderer = getSessionRenderer()
    const rendererDispose = vi.spyOn(renderer, 'dispose')
    releaseSceneSession()
    // Still mounted: nothing is pulled from under the live scene.
    expect(rendererDispose).not.toHaveBeenCalled()
    expect(maps.made[0].disposed).toBe(0)
    act(() => handle.unmount())
    el.remove()
    expect(rendererDispose).toHaveBeenCalledTimes(1)
    expect(maps.made[0].disposed).toBe(1)
    expect(sessionAssetCache.size).toBe(0)
  }, 30_000)
})
