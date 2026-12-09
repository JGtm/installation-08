// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'

import { matchStageOf, publishAppState } from './appState'

const base = { doc: 'ready' as const, qualityChoice: false, scene: null, live: false }

describe('matchStageOf', () => {
  it('walks document, map check, build, choice, scene, countdown, ready', () => {
    expect(matchStageOf({ ...base, doc: 'document' })).toEqual({ stage: 'document' })
    expect(matchStageOf({ ...base, doc: 'mesh' })).toEqual({ stage: 'map-check' })
    expect(matchStageOf({ ...base, doc: 'build', build: { phase: 'building', progress: 0.4 } })).toEqual({ stage: 'map-build', build: 'building', progress: 0.4 })
    expect(matchStageOf({ ...base, doc: 'build', build: { phase: 'absent' }, qualityChoice: true })).toEqual({ stage: 'quality-choice' })
    expect(matchStageOf({ ...base, scene: { kind: 'loading', fraction: 0.5, phase: 'textures' } })).toEqual({ stage: 'scene', fraction: 0.5, phase: 'textures' })
    expect(matchStageOf({ ...base, scene: { kind: 'ready' } })).toEqual({ stage: 'countdown' })
    expect(matchStageOf({ ...base, scene: { kind: 'ready' }, live: true })).toEqual({ stage: 'ready' })
  })
  it('names what stopped it', () => {
    expect(matchStageOf({ ...base, doc: 'missing' })).toEqual({ stage: 'error', message: 'match not stored' })
    expect(matchStageOf({ ...base, doc: 'build', build: { phase: 'failed', error: 'no game root' } })).toEqual({ stage: 'error', message: 'no game root' })
    expect(matchStageOf({ ...base, scene: { kind: 'error' } })).toEqual({ stage: 'error', message: 'scene load failed' })
  })
})

describe('publishAppState', () => {
  afterEach(() => {
    delete window.__it3dState
  })
  it('merges, stamps, and drops the match when the route leaves it', () => {
    publishAppState({ route: 'match', matchId: 'abc', match: { stage: 'document' } })
    publishAppState({ setup: 'ready' })
    expect(window.__it3dState).toMatchObject({ route: 'match', matchId: 'abc', setup: 'ready', match: { stage: 'document' } })
    expect(window.__it3dState!.at).toBeGreaterThan(0)
    publishAppState({ route: 'list' })
    expect(window.__it3dState).toMatchObject({ route: 'list', setup: 'ready' })
    expect(window.__it3dState!.matchId).toBeUndefined()
    expect(window.__it3dState!.match).toBeUndefined()
  })
})
