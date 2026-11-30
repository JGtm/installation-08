// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Contract test of the embed entry point (`embed/index.ts`): the shape of `SceneHost` and
 * `SceneHandle`, `mountScene` then `unmount` in jsdom with the scene replaced by a stub, the
 * server base reaching every address, the build gate, and the entry point's own limits (it
 * mounts neither the app nor its hash-router hooks).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerReplay3DExport, type Replay3DExportSource } from '@/features/match-replay/export/replay3dExportStore'
import type { Replay3DViewProps } from '@/features/match-replay/ui/Replay3DView'
import { NO_PLAYER_FILTER, xuidHighlighted, xuidShown } from '@/features/match-replay/scene3d/playerVisibility3d'
import { getServerBase, serverUrl, setServerBase } from '@/lib/api/client'

import { mountScene, type SceneHandle, type SceneHost } from './index'

const view = vi.hoisted(() => ({ props: [] as unknown[] }))
vi.mock('@/features/match-replay/ui/Replay3DView', () => ({
  Replay3DView: (props: unknown) => {
    view.props.push(props)
    return <div data-testid="scene-stub" />
  },
}))

const lastProps = (): Replay3DViewProps => view.props[view.props.length - 1] as Replay3DViewProps

const FRAME = { current: 0 }
const DOC = { matchId: 'm1' } as unknown as SceneHost['doc']
const ACTION = { colorOfXuid: () => '#fff' } as unknown as SceneHost['action']

function host(over: Partial<SceneHost> = {}): SceneHost {
  return {
    serverBase: '/s',
    matchId: 'm1',
    doc: DOC,
    frameRef: FRAME,
    followedXuid: null,
    cameraMode: 'fp',
    view: '3d',
    quality: 'standard',
    locale: 'en',
    action: ACTION,
    ...over,
  }
}

function json(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

/** A server that answers the build gate with `meshState` and the variant check with `variantState`. */
function serve(meshState: string, variantState = 'ready') {
  const calls: { url: string; method: string }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes('/mesh/')) return json({ state: meshState, moduleKey: 'mod' })
    if (url.includes('/variant/')) return json({ state: variantState })
    return { ok: false, status: 404, json: async () => ({}) } as Response
  }))
  return calls
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}

let el: HTMLElement
let handle: SceneHandle | null

beforeEach(() => {
  view.props.length = 0
  el = document.createElement('div')
  document.body.appendChild(el)
  handle = null
})

afterEach(() => {
  act(() => handle?.unmount())
  el.remove()
  setServerBase('')
  vi.unstubAllGlobals()
})

describe('mountScene', () => {
  it('takes the server base of the host for every address', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    expect(getServerBase()).toBe('/s')
    expect(serverUrl('/api/a')).toBe('/s/api/a')
    expect(lastProps().meshPath).toBe('/s/api/matches/m1/mesh.glb')
    expect(lastProps().weaponsPath).toBe('/s/api/weapons')
    expect(lastProps().armor).toEqual({ matchId: 'm1', piecesPath: '/s/api/spartan-pieces' })
  })

  it("composes the view with the host's document, clock, followed player and colors", async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host({ followedXuid: 'x1', cameraMode: 'tp', view: 'top', timeLimitMs: 600000 })) })
    await settle()
    const p = lastProps()
    expect(p.doc).toBe(DOC)
    expect(p.frameRef).toBe(FRAME)
    expect(p.viewpoint).toBe('x1')
    expect(p.cameraMode).toBe('tp')
    expect(p.view).toBe('top')
    expect(p.colorOfXuid).toBe(ACTION.colorOfXuid)
    expect(p.action).toBe(ACTION)
    expect(p.timeLimitMs).toBe(600000)
    expect(p.playWindow).toBeNull()
    expect(p.locale).toBe('en')
    expect(el.querySelector('[data-testid="scene-stub"]')).not.toBeNull()
  })

  it('shows the variant layer the server serves', async () => {
    serve('ready', 'ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    expect(lastProps().variantPath).toBe('/s/api/matches/m1/variant.glb')
  })

  it("applies a later change of the host and keeps the one mounted view", async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    await act(async () => handle!.update({ followedXuid: 'x2', cameraMode: 'free' }))
    expect(lastProps().viewpoint).toBe('x2')
    expect(lastProps().cameraMode).toBe('free')
    expect(el.querySelectorAll('[data-testid="scene-stub"]')).toHaveLength(1)
  })

  it('mounts nothing until the map is built, and reports the build state', async () => {
    const calls = serve('absent')
    const states: unknown[] = []
    await act(async () => { handle = mountScene(el, host({ onBuildState: (s) => states.push(s) })) })
    await settle()
    expect(el.querySelector('[data-testid="scene-stub"]')).toBeNull()
    expect(states).toContainEqual({ phase: 'absent' })
    // It asks, it does not build: starting a build is the host's choice (`autoBuild`).
    expect(calls.some((c) => c.url.includes('/mesh/build'))).toBe(false)
  })

  it('starts the build of an absent map when the host asks for it', async () => {
    const calls = serve('absent')
    await act(async () => { handle = mountScene(el, host({ autoBuild: true })) })
    await settle()
    expect(calls.some((c) => c.url === '/s/api/matches/m1/mesh/build' && c.method === 'POST')).toBe(true)
  })

  it('gives the standalone defaults when the host sets no list, no minimap choice and no carriers', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    expect(lastProps().players).toBe(NO_PLAYER_FILTER)
    expect(lastProps().minimap).toBe(true)
    expect(lastProps().carriers).toBe(false)
  })

  it('passes the solo, hide and highlight lists, the minimap and the carriers, and applies a later change', async () => {
    serve('ready')
    await act(async () => {
      handle = mountScene(el, host({ solo: ['x1', 'x2'], hidden: ['x2'], highlighted: ['x1'], minimap: false, carriers: true }))
    })
    await settle()
    let p = lastProps()
    expect(xuidShown(p.players, 'x1')).toBe(true)
    expect(xuidShown(p.players, 'x2')).toBe(false) // in both lists: hidden
    expect(xuidShown(p.players, 'x3')).toBe(false) // outside the solo
    expect(xuidHighlighted(p.players, 'x1')).toBe(true)
    expect(xuidHighlighted(p.players, 'x2')).toBe(false)
    expect(p.minimap).toBe(false)
    expect(p.carriers).toBe(true)
    const before = p.players
    // The same lists in new arrays keep the same filter: no needless rebuild of what depends on it.
    await act(async () => handle!.update({ solo: ['x1', 'x2'], hidden: ['x2'], highlighted: ['x1'] }))
    expect(lastProps().players).toBe(before)
    await act(async () => handle!.update({ solo: [], hidden: ['x1'], minimap: true, carriers: false }))
    p = lastProps()
    expect(xuidShown(p.players, 'x1')).toBe(false)
    expect(xuidShown(p.players, 'x3')).toBe(true)
    expect(xuidHighlighted(p.players, 'x1')).toBe(true)
    expect(p.minimap).toBe(true)
    expect(p.carriers).toBe(false)
  })

  it('names a bot by its bot:<name> key in the solo, hide and highlight lists', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host({ hidden: ['bot:Rex'], highlighted: ['bot:Ada'] })) })
    await settle()
    let p = lastProps()
    expect(xuidShown(p.players, 'bot:Rex')).toBe(false)
    expect(xuidShown(p.players, 'bot:Ada')).toBe(true)
    expect(xuidShown(p.players, 'x1')).toBe(true)
    expect(xuidHighlighted(p.players, 'bot:Ada')).toBe(true)
    await act(async () => handle!.update({ hidden: [], solo: ['bot:Rex'] }))
    p = lastProps()
    expect(xuidShown(p.players, 'bot:Rex')).toBe(true)
    expect(xuidShown(p.players, 'bot:Ada')).toBe(false) // another bot: out of the solo
    expect(xuidShown(p.players, 'x1')).toBe(false)
  })

  it('passes the load state of the view to the host', async () => {
    serve('ready')
    const onLoadState = vi.fn()
    await act(async () => { handle = mountScene(el, host({ onLoadState })) })
    await settle()
    expect(lastProps().onLoadState).toBe(onLoadState)
  })

  it('lends the loaded scene to the host frame by frame, and nothing before it is registered', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    expect(handle!.exportSource()).toBeNull()
    const source = {} as Replay3DExportSource
    let unregister = () => {}
    act(() => { unregister = registerReplay3DExport({ source, live: true, camera: 'fp', pov: null }) })
    expect(handle!.exportSource()).toBe(source)
    act(() => unregister())
    expect(handle!.exportSource()).toBeNull()
  })

  it('removes its view on unmount and lets a scene be mounted again', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    act(() => handle!.unmount())
    expect(el.childElementCount).toBe(0)
    handle = null
    await act(async () => { handle = mountScene(el, host()) })
    await settle()
    expect(el.querySelector('[data-testid="scene-stub"]')).not.toBeNull()
  })

  it('refuses a second scene while one is mounted (one scene per page)', async () => {
    serve('ready')
    await act(async () => { handle = mountScene(el, host()) })
    const other = document.createElement('div')
    expect(() => mountScene(other, host())).toThrow(/one scene per page/i)
  })
})

describe('the entry point', () => {
  it('mounts neither the app nor the hash-router hooks', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const sources = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
    expect(sources).toContain('index.ts')
    for (const f of sources) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8')
      const specifiers = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1])
      for (const spec of specifiers) expect(spec, f).not.toMatch(/(^|\/)(App|main|useDefaultViewpoint|useAutoExport)$/)
      const code = text.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n')
      expect(code, f).not.toContain('location.hash')
    }
  })
})
