// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'

import { linkThenShow, warmDrawn } from './compileReady3d'
import { installLateLinkWatch, keyDiff, labelOf, noteLateObject } from './lateLinks3d'

const LINK_STATUS = 0x8b82
const COMPLETION_STATUS_KHR = 0x91b1

/** A renderer stand-in: `compile` and a draw each build one program through the context. */
function fakeRenderer(programKey: (m: THREE.Material) => string) {
  const programs: { program: object; cacheKey: string }[] = []
  const byMaterial = new Map<THREE.Material, { programs: Map<string, unknown> }>()
  let clock = 0
  const gl = {
    linkProgram(_p: object) {},
    getProgramParameter(_p: object, pname: number) {
      if (pname !== COMPLETION_STATUS_KHR) clock += 40 // the blocking wait on a link
      return true
    },
  }
  const build = (material: THREE.Material) => {
    const program = {}
    const key = programKey(material)
    programs.push({ program, cacheKey: key })
    const props = byMaterial.get(material) ?? { programs: new Map() }
    props.programs.set(key, program)
    byMaterial.set(material, props)
    gl.linkProgram(program)
    return program
  }
  const renderer = {
    info: { programs },
    properties: { get: (m: THREE.Material) => byMaterial.get(m) ?? {} },
    getContext: () => gl,
    getRenderTarget: () => null,
    compile(_scene: THREE.Object3D, _camera: THREE.Camera, material?: THREE.Material) {
      if (material) build(material)
      return new Set()
    },
    renderBufferDirect(_c: unknown, _s: unknown, _g: unknown, material: THREE.Material, _o: THREE.Object3D) {
      const program = build(material)
      gl.getProgramParameter(program, LINK_STATUS)
    },
  }
  return { renderer: renderer as unknown as THREE.WebGLRenderer, gl, now: () => clock }
}

const setStage = (stage: string) => { window.__it3dState = { route: 'match', matchId: 'm1', match: { stage } as never, at: 0 } }

afterEach(() => {
  delete window.__it3dLateLinks
  delete window.__it3dState
})

describe('installLateLinkWatch', () => {
  it('records a program a draw links, not one a compile links', () => {
    const { renderer, gl, now } = fakeRenderer((m) => `${m.type},0`)
    const log = installLateLinkWatch(renderer, now)
    const compiled = new THREE.MeshBasicMaterial()
    const drawn = new THREE.MeshStandardMaterial({ name: 'mat_late' })
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), drawn)
    mesh.name = 'pool'
    const group = new THREE.Group()
    group.name = 'effects'
    group.add(mesh)
    setStage('ready')
    ;(renderer.compile as unknown as (s: unknown, c: unknown, m: THREE.Material) => void)(null, null, compiled)
    // A compiled program's query at its first draw is not recorded either.
    gl.getProgramParameter({}, LINK_STATUS)
    renderer.renderBufferDirect(null as never, null as never, null as never, drawn, mesh, null)
    expect(log.list).toHaveLength(1)
    expect(log.list[0]).toMatchObject({ material: 'mat_late MeshStandardMaterial', path: 'pool < effects', target: 'screen', stage: 'ready', shown: true, matchId: 'm1', ms: 40, otherPrograms: 0 })
    expect(window.__it3dLateLinks).toBe(log)
  })

  it('splits links while loading from links the viewer sees, and names a variant key', () => {
    let lights = 0
    const { renderer, now } = fakeRenderer((m) => `${m.type},${lights}`)
    const log = installLateLinkWatch(renderer, now)
    const material = new THREE.MeshStandardMaterial()
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
    setStage('scene')
    renderer.renderBufferDirect(null as never, null as never, null as never, material, mesh, null)
    setStage('countdown')
    lights = 2
    renderer.renderBufferDirect(null as never, null as never, null as never, material, mesh, null)
    expect(log.list.map((l) => l.shown)).toEqual([false, true])
    expect(log.list[1]).toMatchObject({ otherPrograms: 1, keyDiff: '#1:0->2' })
    expect(log.summary()).toEqual({ shown: 1, shownMs: 40, loading: 1, loadingMs: 40 })
    log.reset()
    expect(log.list).toHaveLength(0)
  })

  it('ignores the parallel-compile poll', () => {
    const { renderer, gl, now } = fakeRenderer((m) => m.type)
    const log = installLateLinkWatch(renderer, now)
    const material = new THREE.MeshBasicMaterial()
    const program = {}
    gl.linkProgram(program)
    gl.getProgramParameter(program, COMPLETION_STATUS_KHR)
    expect(log.list).toHaveLength(0)
    gl.getProgramParameter(program, LINK_STATUS)
    expect(log.list).toHaveLength(1)
    void material
  })
})

describe('noteLateObject', () => {
  it('records an object made while the match shows, flags an effect pool, and ignores the load\'s own', () => {
    const { renderer, now } = fakeRenderer((m) => m.type)
    const log = installLateLinkWatch(renderer, now)
    const pool = new THREE.Mesh()
    pool.name = 'game-grenade-effect:cloud'
    const corpse = new THREE.Group()
    corpse.name = 'corpse'
    setStage('warmup')
    noteLateObject(pool, true, now)
    expect(log.objects).toHaveLength(0)
    setStage('ready')
    noteLateObject(pool, true, now)
    noteLateObject(corpse, false, now)
    expect(log.objects.map((o) => [o.path, o.pool, o.stage, o.matchId])).toEqual([['game-grenade-effect:cloud', true, 'ready', 'm1'], ['corpse', false, 'ready', 'm1']])
    log.reset()
    expect(log.objects).toHaveLength(0)
  })

  it('linkThenShow records a pool made after the load as one (warmDrawn)', () => {
    const { renderer, now } = fakeRenderer((m) => m.type)
    const log = installLateLinkWatch(renderer, now)
    const pool = new THREE.Mesh()
    warmDrawn.add(pool)
    setStage('countdown')
    expect(linkThenShow(pool, () => {})).toBe(true) // no compiler registered: shown at once
    expect(log.objects.map((o) => o.pool)).toEqual([true])
  })
})

describe('keyDiff', () => {
  it('lists the differing positions', () => {
    expect(keyDiff('a,b,c', 'a,x,c,d')).toBe('#1:b->x #3:undefined->d')
  })
})

describe('labelOf', () => {
  it('names an unnamed shader material by its first uniforms', () => {
    expect(labelOf(new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, uStrength: { value: 1 } } }))).toBe('(tDiffuse,uStrength) ShaderMaterial')
    expect(labelOf(new THREE.MeshStandardMaterial({ name: 'mat_1' }))).toBe('mat_1 MeshStandardMaterial')
    expect(labelOf(new THREE.MeshBasicMaterial())).toBe('(unnamed) MeshBasicMaterial')
    expect(labelOf(null)).toBe('(no material)')
  })
})
