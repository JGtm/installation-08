// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// The "Map effects" switch (`Look3d.levelEffects`, off by default since 2026-12-04): off at match
// open, the level effects layer builds and updates only the noticed effects (`NOTICED_LEVEL_EFFECTS`);
// on, it does what it did before.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActionContext } from './actionScene3d'
import { LevelEffects3dLayer, NOTICED_LEVEL_EFFECTS, noticedLevelEffects, parseLevelEffects } from './levelEffects3d'
import { GeneratorPools } from './particleGenerators3d'
import { LOOK3D_DEFAULT } from './look3d'

function contextOf(enabled: boolean | undefined) {
  const root = new THREE.Group()
  const ctx = {
    root,
    levelEffectsUrl: '/maps/aquarius/mesh.glb?v=1',
    levelEffectsEnabled: enabled,
    inputs: () => ({ framesPerSecond: 30 }),
  } as unknown as ActionContext
  const worldMatrix = vi.spyOn(root, 'updateWorldMatrix')
  return { root, ctx, worldMatrix }
}

describe('LevelEffects3dLayer map effects switch', () => {
  let fetchSpy: ReturnType<typeof vi.fn>
  beforeEach(() => {
    // Never resolves: the test only asks whether the layer asked for its index.
    fetchSpy = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetchSpy)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is off by default', () => {
    expect(LOOK3D_DEFAULT.levelEffects).toBe(false)
  })

  it('off at match open: only the index fetch (for the noticed effects), nothing in the scene, no per-frame work without one', () => {
    const { root, ctx, worldMatrix } = contextOf(false)
    const layer = new LevelEffects3dLayer(ctx)
    expect(layer.isBuilt()).toBe(false)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/maps/aquarius/mesh/fx/level_effects.json?v=1')
    // No lens flares: they are no noticed effect's.
    expect(root.children).toHaveLength(0)
    layer.update(10)
    // Turning it on mid-match applies at the next open only: still no work.
    layer.setEnabled(true)
    layer.update(11)
    expect(worldMatrix).not.toHaveBeenCalled()
    expect(root.children).toHaveLength(0)
    expect(layer.stats.placements).toBe(0)
    expect(layer.stats.particles).toBe(0)
    layer.dispose()
  })

  it('on at match open: fetches its index, builds its lens flares and updates each frame', () => {
    const { root, ctx, worldMatrix } = contextOf(true)
    const layer = new LevelEffects3dLayer(ctx)
    expect(layer.isBuilt()).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/maps/aquarius/mesh/fx/level_effects.json?v=1')
    expect(root.children.map((c) => c.name)).toContain('level-lens-flares')
    layer.update(10)
    expect(worldMatrix).toHaveBeenCalled()
    layer.dispose()
  })

  it('absent flag keeps the layer built (its behavior before the switch)', () => {
    const { ctx } = contextOf(undefined)
    const layer = new LevelEffects3dLayer(ctx)
    expect(layer.isBuilt()).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    layer.dispose()
  })

  it('turned off mid-match on a built layer: hidden once, then no per-frame work', () => {
    const { ctx, worldMatrix } = contextOf(true)
    const layer = new LevelEffects3dLayer(ctx)
    layer.setEnabled(false)
    layer.update(10)
    layer.update(11)
    expect(worldMatrix).not.toHaveBeenCalled()
    layer.setEnabled(true)
    layer.update(12)
    expect(worldMatrix).toHaveBeenCalledTimes(1)
    layer.dispose()
  })

  describe('noticed effects (NOTICED_LEVEL_EFFECTS)', () => {
    // An index holding the Grad Board 45fbed43 and one other effect, each a particle generator.
    const gen = (tag: string) => ({ kind: 'particles', tag })
    const fx = (tag: string) => ({ systems: [], cameraRange: [0, 0], generators: [gen(tag)] })
    const doc = {
      effects: { '45fbed43': fx('board'), 'aaaaaaaa': fx('other') },
      placements: [
        { effect: 'aaaaaaaa', position: [1, 2, 3], orientation: [0, 0, 0] },
        { effect: '45fbed43', position: [15.57, 42.2, 0.57], orientation: [0, 0, 0] },
      ],
    }
    type Spy = { mock: { calls: unknown[][] }; mockClear(): void }
    let prepare: Spy
    let play: Spy
    beforeEach(() => {
      fetchSpy.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve(doc) }))
      prepare = vi.spyOn(GeneratorPools.prototype, 'prepare').mockImplementation(() => undefined as never)
      play = vi.spyOn(GeneratorPools.prototype, 'play').mockImplementation(() => undefined as never)
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })
    const tags = (spy: Spy, arg: number) => spy.mock.calls.map((c: unknown[]) => (c[arg] as { tag: string }).tag)

    it('switch off: only 45fbed43 is built at load and drawn', async () => {
      const { root, ctx } = contextOf(false)
      const layer = new LevelEffects3dLayer(ctx)
      await layer.prepareEffects()
      expect(tags(prepare, 0)).toEqual(['board'])
      expect(root.children.map((c) => c.name)).not.toContain('level-lens-flares')
      layer.update(10)
      expect(tags(play, 1)).toEqual(['board'])
      // Turning the switch on mid-match builds nothing more.
      layer.setEnabled(true)
      layer.update(11)
      expect(tags(play, 1)).toEqual(['board', 'board'])
      layer.dispose()
    })

    it('switch on: every effect is built and drawn, as before', async () => {
      const { ctx } = contextOf(true)
      const layer = new LevelEffects3dLayer(ctx)
      await layer.prepareEffects()
      expect(tags(prepare, 0).sort()).toEqual(['board', 'other'])
      layer.update(10)
      expect(tags(play, 1).sort()).toEqual(['board', 'other'])
      // Turned off mid-match: the noticed effect keeps drawing.
      play.mockClear()
      layer.setEnabled(false)
      layer.update(11)
      expect(tags(play, 1)).toEqual(['board'])
      layer.dispose()
    })

    it('noticedLevelEffects keeps only the noticed placements and effects', () => {
      const cut = noticedLevelEffects(parseLevelEffects(doc))
      expect(cut?.placements.map((p) => p.effect)).toEqual(['45fbed43'])
      expect(Object.keys(cut?.effects ?? {})).toEqual(['45fbed43'])
      expect(NOTICED_LEVEL_EFFECTS.has('45fbed43')).toBe(true)
      expect(noticedLevelEffects(parseLevelEffects({ effects: { aaaaaaaa: fx('other') }, placements: [doc.placements[0]] }))).toBeNull()
    })
  })

  it('the Forge object effects ignore the switch: built and fetched with it off, never hidden by it', () => {
    const { root, ctx, worldMatrix } = contextOf(false)
    const layer = new LevelEffects3dLayer(ctx, 'forge-objects')
    expect(layer.isBuilt()).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/maps/aquarius/mesh/fx/forge_object_effects.json?v=1')
    // No lens flares of its own.
    expect(root.children.map((c) => c.name)).not.toContain('level-lens-flares')
    layer.setEnabled(false)
    layer.update(10)
    expect(worldMatrix).toHaveBeenCalledTimes(1)
    layer.dispose()
  })
})
