// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * lateLinks3d.ts — every shader program linked inside a draw, recorded as `window.__it3dLateLinks`.
 *
 * A program built by `renderer.compile` (the load's warm-up, `compileReady`, `compileLate`) links
 * off the main thread (KHR_parallel_shader_compile) and its first draw finds it ready. A program
 * built by a draw (a material or object the warm-up never saw, or a variant of one: another light
 * count, clip-plane count, shadow depth pass) links synchronously: the draw's first query of the
 * program (`getProgramParameter`, LINK_STATUS or ACTIVE_UNIFORMS) waits for the whole compile, and
 * the page freezes for that long. After the load says ready, every one of those is a stall the
 * viewer sees (Empyrean and Breaker, 2026-11-30: 1:45 and 29 s of them).
 *
 * The watch is structural, not a timer: a program counts as late when `linkProgram` ran outside
 * `renderer.compile`, however fast it then linked (a warm GPU program cache links a late program
 * in a few ms on this machine and in seconds on a cold one). Each record says what was drawn
 * (material, object path, render target), when (the match stage: `shown` is countdown or ready,
 * what the viewer sees), how long the first query blocked, and, for a variant of a material that
 * already had a program, which program-key positions differ (the flag that changed).
 *
 * Installed once on the session renderer (`sessionRenderer3d`), in every build. Its cost is one
 * wrapper call per draw and per compile; nothing is recorded for a program compiled ahead.
 * `node tools/theater.mjs readycheck <matchId>` opens a match fresh, plays it, and fails on any
 * shown record (docs/TODO.md, "Loaded means loaded").
 */
import type * as THREE from 'three'

/** One program linked by a draw instead of a compile. */
export interface LateLink {
  /** performance.now() at the blocking query. */
  at: number
  /** How long the first query of the program blocked the main thread. */
  ms: number
  /** The match stage when it linked (`window.__it3dState.match.stage`), null off a match. */
  stage: string | null
  /** Linked while the viewer sees the scene (countdown or ready): a visible stall. */
  shown: boolean
  matchId: string | null
  /** `name type` of the drawn material (an unnamed shader material: its first uniforms, `labelOf`). */
  material: string
  /** The drawn object and up to five ancestors, by name or type, innermost first. */
  path: string
  /** The render target's texture name, `rt WxH`, or `screen`. */
  target: string
  /** How many other programs the material already had: 0 is a material the warm-up never saw. */
  otherPrograms: number
  /** For a variant: program-key positions that differ from the material's first other program. */
  keyDiff: string
}

/**
 * One object made after the load's warm-up (`linkThenShow`) while the match was shown. Its program
 * links off the main thread, but its first real draw can still freeze the view while ANGLE builds
 * the D3D executable for that draw (6.4 s for a grenade detonation's pool on Vacancy, 2026-11-30):
 * an effect pool (`pool`) must be made at load (`prepareEffects`, `warmDrawn`), so one recorded here
 * is a miss. The others (a corpse copy, a glow) are listed for the same hunt.
 */
export interface LateObject {
  at: number
  stage: string | null
  matchId: string | null
  /** The object and up to five ancestors, by name or type, innermost first. */
  path: string
  /** An effect pool (`warmDrawn`): made after the load instead of at it. */
  pool: boolean
}

export interface LateLinkLog {
  list: LateLink[]
  /** Objects made after the warm-up while the match was shown (`noteLateObject`). */
  objects: LateObject[]
  /** Clears the lists (a check opening a match fresh). */
  reset(): void
  /** Totals: shown (countdown or ready) and loading (before that). */
  summary(): { shown: number; shownMs: number; loading: number; loadingMs: number }
}

declare global {
  interface Window {
    __it3dLateLinks?: LateLinkLog
  }
}

const MAX_RECORDS = 300
const COMPLETION_STATUS_KHR = 0x91b1
const INSTALLED = Symbol('lateLinkWatch')

type Pending = { object: THREE.Object3D | null; material: THREE.Material | null; target: string; stage: string | null; matchId: string | null }
type RendererInternals = THREE.WebGLRenderer & {
  [INSTALLED]?: boolean
  info: THREE.WebGLInfo & { programs?: { program: WebGLProgram; cacheKey: string }[] | null }
}

/** The stages in which the scene is on screen (appState.ts MatchStage). */
const SHOWN_STAGES = new Set(['countdown', 'ready'])

function pathOf(object: THREE.Object3D | null): string {
  const parts: string[] = []
  for (let o = object, i = 0; o && i < 6; o = o.parent, i++) parts.push(o.name || o.type)
  return parts.join(' < ')
}

/**
 * labelOf: `name type`; an unnamed shader material (a post pass, a generator's quad) is named by
 * its first uniforms instead, which is what finds its pass in the code.
 */
export function labelOf(material: THREE.Material | null): string {
  if (!material) return '(no material)'
  const uniforms = (material as THREE.ShaderMaterial).uniforms
  if (!material.name && uniforms) {
    const names = Object.keys(uniforms).slice(0, 4)
    if (names.length) return `(${names.join(',')}) ${material.type}`
  }
  return `${material.name || '(unnamed)'} ${material.type}`
}

function targetOf(renderer: THREE.WebGLRenderer): string {
  const t = renderer.getRenderTarget()
  if (!t) return 'screen'
  return t.texture?.name || `rt ${t.width}x${t.height}`
}

/** The positions where two program cache keys differ, each as `#i:old->new` (at most six). */
export function keyDiff(other: string, mine: string): string {
  const a = other.split(',')
  const b = mine.split(',')
  const out: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < 6; i++) {
    if (a[i] !== b[i]) out.push(`#${i}:${String(a[i]).slice(0, 24)}->${String(b[i]).slice(0, 24)}`)
  }
  return out.join(' ')
}

/**
 * noteLateObject records `object`, made after the warm-up (`linkThenShow`), when the match is
 * shown (`LateObject`); nothing before (the load's own objects) or without the watch.
 */
export function noteLateObject(object: THREE.Object3D, pool: boolean, now: () => number = () => performance.now(), origin = ''): void {
  if (typeof window === 'undefined') return
  const log = window.__it3dLateLinks
  const state = window.__it3dState
  const stage = state?.match?.stage ?? null
  if (!log?.objects || stage === null || !SHOWN_STAGES.has(stage) || log.objects.length >= MAX_RECORDS) return
  // `origin`: the code that made it (`linkThenShow`'s caller), so a record names its maker; the
  // path alone did not (8 `Group < Group < Scene` at the countdown, 2026-12-02).
  log.objects.push({ at: Math.round(now()), stage, matchId: state?.matchId ?? null, path: origin ? `[${origin}] ${pathOf(object)}` : pathOf(object), pool })
  if (pool) console.warn(`[late-pool] effect pool made after the load: ${pathOf(object)} (make it at load: prepareEffects)`)
}

/**
 * installLateLinkWatch wraps the renderer's `compile` and `renderBufferDirect` and its context's
 * `linkProgram` and `getProgramParameter`, and publishes the records as `window.__it3dLateLinks`.
 * Idempotent per renderer.
 */
export function installLateLinkWatch(renderer: THREE.WebGLRenderer, now: () => number = () => performance.now()): LateLinkLog {
  const r = renderer as RendererInternals
  const list: LateLink[] = []
  const objects: LateObject[] = []
  const log: LateLinkLog = {
    list,
    objects,
    reset: () => { list.length = 0; objects.length = 0 },
    summary: () => {
      const s = { shown: 0, shownMs: 0, loading: 0, loadingMs: 0 }
      for (const l of list) {
        if (l.shown) { s.shown++; s.shownMs += l.ms } else { s.loading++; s.loadingMs += l.ms }
      }
      s.shownMs = Math.round(s.shownMs)
      s.loadingMs = Math.round(s.loadingMs)
      return s
    },
  }
  if (r[INSTALLED]) return (typeof window !== 'undefined' && window.__it3dLateLinks) || log
  r[INSTALLED] = true
  if (typeof window !== 'undefined') window.__it3dLateLinks = log

  let compiling = 0
  let drawObject: THREE.Object3D | null = null
  let drawMaterial: THREE.Material | null = null
  // Programs a draw linked, waiting for their first blocking query.
  const late = new WeakMap<WebGLProgram, Pending>()

  const compile = r.compile
  r.compile = function (this: THREE.WebGLRenderer, ...args: Parameters<typeof compile>) {
    compiling++
    try { return compile.apply(this, args) } finally { compiling-- }
  } as typeof compile

  const draw = r.renderBufferDirect
  r.renderBufferDirect = function (this: THREE.WebGLRenderer, ...args: Parameters<typeof draw>) {
    const object = drawObject
    const material = drawMaterial
    drawMaterial = args[3] as THREE.Material
    drawObject = args[4] as THREE.Object3D
    try { return draw.apply(this, args) } finally { drawObject = object; drawMaterial = material }
  } as typeof draw

  const gl = r.getContext()
  const link = gl.linkProgram
  gl.linkProgram = function (this: WebGLRenderingContext, program: WebGLProgram) {
    if (compiling === 0) {
      const state = typeof window !== 'undefined' ? window.__it3dState : undefined
      late.set(program, { object: drawObject, material: drawMaterial, target: targetOf(r), stage: state?.match?.stage ?? null, matchId: state?.matchId ?? null })
    }
    return link.call(this, program)
  } as typeof link

  const query = gl.getProgramParameter
  gl.getProgramParameter = function (this: WebGLRenderingContext, program: WebGLProgram, pname: GLenum) {
    const pending = pname !== COMPLETION_STATUS_KHR ? late.get(program) : undefined
    if (!pending) return query.call(this, program, pname)
    late.delete(program)
    const t = now()
    const out = query.call(this, program, pname)
    const ms = now() - t
    const material = pending.material
    let otherPrograms = 0
    let diff = ''
    if (material) {
      const programs = (r.properties.get(material) as { programs?: Map<string, unknown> }).programs
      const mine = r.info.programs?.find((p) => p.program === program)?.cacheKey
      const others = programs ? [...programs.keys()].filter((k) => k !== mine) : []
      otherPrograms = others.length
      if (mine && others.length) diff = keyDiff(others[0], mine)
    }
    const record: LateLink = {
      at: Math.round(t),
      ms: Math.round(ms * 10) / 10,
      stage: pending.stage,
      shown: pending.stage !== null && SHOWN_STAGES.has(pending.stage),
      matchId: pending.matchId,
      material: labelOf(material),
      path: pathOf(pending.object),
      target: pending.target,
      otherPrograms,
      keyDiff: diff,
    }
    if (list.length < MAX_RECORDS) list.push(record)
    if (record.shown && record.ms >= 16) {
      console.warn(`[late-link] ${record.ms} ms ${record.material} at ${record.path} into ${record.target}${record.keyDiff ? ` (variant: ${record.keyDiff})` : ''}`)
    }
    return out
  } as typeof query

  return log
}
