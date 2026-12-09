// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { CameraKey, CameraScript } from './cameraScript3d'
import { addPov, keysInside, removePov, retimePov, setPovMode, setPovPlayer } from './cameraScriptPovs'

function script(overrides: Partial<CameraScript> = {}): CameraScript {
  return { version: 1, matchId: 'm1', name: 'test', keys: [], ...overrides }
}

function key(t: number): CameraKey {
  return { t, pos: { at: 'world', point: [0, 0, 0] }, look: { at: 'world', point: [1, 0, 0] } }
}

describe('keysInside', () => {
  it('counts keys strictly inside the open interval', () => {
    const s = script({ keys: [key(1000), key(2000), key(3000), key(4000)] })
    expect(keysInside(s, 1500, 3500)).toBe(2)
    expect(keysInside(s, 1000, 4000)).toBe(2) // the edges themselves do not count
  })
})

describe('addPov', () => {
  it('adds a segment up to the default span and promotes to version 2', () => {
    const res = addPov(script(), 1000, 'xuid-1', 'fp')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.version).toBe(2)
    expect(res.script.povs).toEqual([{ from: 1000, to: 6000, xuid: 'xuid-1', mode: 'fp' }])
  })

  it('moves a key the default span would otherwise cover', () => {
    const s = script({ keys: [key(2500)] })
    const res = addPov(s, 1000, 'xuid-1', 'tp')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0]).toEqual({ from: 1000, to: 6000, xuid: 'xuid-1', mode: 'tp' })
    expect(res.script.keys.map((k) => k.t)).not.toContain(2500)
  })

  it('stops at the next segment', () => {
    const s = script({ version: 2, povs: [{ from: 3000, to: 5000, xuid: 'xuid-2', mode: 'fp' }] })
    const res = addPov(s, 1000, 'xuid-1', 'fp')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0]).toEqual({ from: 1000, to: 3000, xuid: 'xuid-1', mode: 'fp' })
  })

  it('caps the default span at filmEndMs', () => {
    const res = addPov(script(), 1000, 'xuid-1', 'fp', { filmEndMs: 3000 })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0].to).toBe(3000)
  })

  it('refuses a span shorter than the format minimum', () => {
    const s = script({ version: 2, povs: [{ from: 1500, to: 3000, xuid: 'xuid-2', mode: 'fp' }] })
    const res = addPov(s, 1000, 'xuid-1', 'fp')
    expect(res.ok).toBe(false)
  })

  it('drops keys inside when asked', () => {
    const s = script({ keys: [key(1500), key(2000), key(2500), key(8000)] })
    const res = addPov(s, 1000, 'xuid-1', 'fp', { keysInside: 'drop' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.keys.map((k) => k.t)).toEqual([8000])
  })

  it('moves keys inside just outside the segment, keeping order', () => {
    const s = script({ keys: [key(1500), key(2000), key(3000), key(3500), key(8000)] })
    const res = addPov(s, 1000, 'xuid-1', 'fp', { keysInside: 'move' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const times = res.script.keys.map((k) => k.t)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    // Every moved key landed outside [1000, 6000).
    for (const t of times) expect(t <= 1000 || t >= 6000).toBe(true)
    expect(times).toContain(8000)
  })
})

describe('retimePov', () => {
  const base = script({ version: 2, povs: [{ from: 1000, to: 3000, xuid: 'xuid-1', mode: 'fp' }] })

  it('moves the from edge', () => {
    const res = retimePov(base, 0, 'from', 1500)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0].from).toBe(1500)
  })

  it('moves the to edge', () => {
    const res = retimePov(base, 0, 'to', 4000)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0].to).toBe(4000)
  })

  it('refuses an edit that would make the segment too short', () => {
    const res = retimePov(base, 0, 'to', 1500)
    expect(res.ok).toBe(false)
  })

  it('refuses an edit that would overlap another segment', () => {
    const s = script({
      version: 2,
      povs: [
        { from: 1000, to: 3000, xuid: 'xuid-1', mode: 'fp' },
        { from: 5000, to: 7000, xuid: 'xuid-2', mode: 'tp' },
      ],
    })
    const res = retimePov(s, 0, 'to', 6000)
    expect(res.ok).toBe(false)
  })
})

describe('setPovMode / setPovPlayer / removePov', () => {
  const base = script({ version: 2, povs: [{ from: 1000, to: 3000, xuid: 'xuid-1', mode: 'fp' }] })

  it('setPovMode switches fp/tp', () => {
    const res = setPovMode(base, 0, 'tp')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0].mode).toBe('tp')
  })

  it('setPovPlayer re-points at another player', () => {
    const res = setPovPlayer(base, 0, 'xuid-9')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs?.[0].xuid).toBe('xuid-9')
  })

  it('removePov removes the segment', () => {
    const res = removePov(base, 0)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.script.povs).toEqual([])
  })

  it('refuses an out-of-range index', () => {
    expect(setPovMode(base, 5, 'tp').ok).toBe(false)
    expect(removePov(base, -1).ok).toBe(false)
  })
})
