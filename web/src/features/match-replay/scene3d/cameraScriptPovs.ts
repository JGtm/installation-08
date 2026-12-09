// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * cameraScriptPovs.ts — pure editing operations over a script's player segments (`povs`,
 * docs/design/camera-scripts.md, "Format version 2: player segments"). Mirrors the key-list
 * operations in `../camera-script/cameraScriptModel.ts`: every edit builds a candidate script
 * and revalidates it through `parseCameraScript`, so an edit that would break the format (an
 * unsorted or overlapping segment, one shorter than `CAMERA_SCRIPT_POV_MIN_MS`, a key left
 * inside) is returned as an error and the input script is left unchanged.
 */
import {
  CAMERA_SCRIPT_MIN_KEY_GAP_MS,
  CAMERA_SCRIPT_POV_MIN_MS,
  parseCameraScript,
  type CameraPov,
  type CameraScript,
  type PovMode,
} from './cameraScript3d'

/** The result of a pov-list operation: the new script (and the segment's index, where it
 * moves), or a validation error that leaves the input untouched. */
export type PovOpResult = { ok: true; script: CameraScript; index?: number } | { ok: false; error: string }

/** The span a new segment gets when nothing else bounds it (ms). */
const ADD_DEFAULT_SPAN_MS = 5000

function validatePovs(script: CameraScript, povs: CameraPov[]): PovOpResult {
  const candidate: CameraScript = { ...script, version: 2, povs }
  const result = parseCameraScript(candidate, script.matchId)
  if (!result.ok) return { ok: false, error: result.error }
  return { ok: true, script: result.script }
}

/** keysInside: the number of keys with `t` strictly inside the open interval `(from, to)`. */
export function keysInside(script: CameraScript, from: number, to: number): number {
  return script.keys.filter((k) => k.t > from && k.t < to).length
}

export interface AddPovOptions {
  /** How to handle keys the new segment covers: 'move' pushes them just outside the segment
   * (before `from` for the ones closer to it, after `to` for the rest), keeping their relative
   * order; 'drop' removes them. Default 'move'. */
  keysInside?: 'move' | 'drop'
  /** The film's end (script ms), to cap the default 5 s span added when nothing else bounds it. */
  filmEndMs?: number
}

/**
 * addPov adds a segment from `at` to the next segment's start, else `at + 5000` ms, capped at
 * `options.filmEndMs` when given. Refuses a span shorter than `CAMERA_SCRIPT_POV_MIN_MS` (the
 * format's own rule) rather than add a segment too short to be valid. A key the new segment
 * would cover is moved just outside it (closer keys before `from`, farther ones after `to`,
 * keeping their relative order) or dropped, per `options.keysInside` (default move): the span
 * is never shortened just to dodge a key, so the caller's choice decides what happens to it
 * instead. A segment added to a version 1 script makes it version 2.
 */
export function addPov(script: CameraScript, at: number, xuid: string, mode: PovMode, options: AddPovOptions = {}): PovOpResult {
  const from = at
  const existingPovs = script.povs ?? []
  const nextPovStart = existingPovs.find((p) => p.from >= from)?.from
  // Bounded by the next segment's start, the default span, and the film's end; a key that
  // would otherwise fall inside is handled below (moved out or dropped), not used to shorten
  // the span, so the ordinary "no key nearby" case needs no choice and a nearby one still gets
  // the asked-for span.
  let to = Math.min(nextPovStart ?? Infinity, from + ADD_DEFAULT_SPAN_MS)
  if (options.filmEndMs !== undefined) to = Math.min(to, options.filmEndMs)
  if (to - from < CAMERA_SCRIPT_POV_MIN_MS) {
    return {
      ok: false,
      error: `the span to the next segment or key is only ${to - from} ms; a player segment must be at least ${CAMERA_SCRIPT_POV_MIN_MS} ms`,
    }
  }

  const keysMode = options.keysInside ?? 'move'
  const inside = script.keys.filter((k) => k.t > from && k.t < to)
  const outside = script.keys.filter((k) => !(k.t > from && k.t < to))
  let keys = outside
  if (keysMode === 'move' && inside.length > 0) {
    const mid = (from + to) / 2
    const left = inside.filter((k) => k.t < mid)
    const right = inside.filter((k) => k.t >= mid)
    const movedLeft = left.map((k, i) => ({ ...k, t: Math.max(0, from - CAMERA_SCRIPT_MIN_KEY_GAP_MS * (left.length - i)) }))
    const movedRight = right.map((k, i) => ({ ...k, t: to + CAMERA_SCRIPT_MIN_KEY_GAP_MS * (i + 1) }))
    keys = [...outside, ...movedLeft, ...movedRight]
  }
  keys = [...keys].sort((a, b) => a.t - b.t)

  const newPovs = [...existingPovs, { from, to, xuid, mode }].sort((a, b) => a.from - b.from)
  const candidate: CameraScript = { ...script, version: 2, keys, povs: newPovs }
  const result = parseCameraScript(candidate, script.matchId)
  if (!result.ok) return { ok: false, error: result.error }
  return { ok: true, script: result.script, index: newPovs.findIndex((p) => p.from === from && p.xuid === xuid && p.mode === mode) }
}

/** retimePov moves one edge (`from` or `to`) of the segment at `index` to `at`, re-sorts the
 * segments by `from` (stable for equal `from`), and revalidates. */
export function retimePov(script: CameraScript, index: number, edge: 'from' | 'to', at: number): PovOpResult {
  const povs = script.povs ?? []
  if (index < 0 || index >= povs.length) return { ok: false, error: `index ${index} out of range` }
  const updated: CameraPov = { ...povs[index], [edge]: at }
  const order = povs.map((_, i) => i)
  order.sort((a, b) => {
    const pa = a === index ? updated : povs[a]
    const pb = b === index ? updated : povs[b]
    return pa.from !== pb.from ? pa.from - pb.from : a - b
  })
  const newIndex = order.indexOf(index)
  const newPovs = order.map((i) => (i === index ? updated : povs[i]))
  const result = validatePovs(script, newPovs)
  if (!result.ok) return result
  return { ok: true, script: result.script, index: newIndex }
}

/** setPovMode changes the mode ('fp'/'tp') of the segment at `index` and revalidates. */
export function setPovMode(script: CameraScript, index: number, mode: PovMode): PovOpResult {
  const povs = script.povs ?? []
  if (index < 0 || index >= povs.length) return { ok: false, error: `index ${index} out of range` }
  return validatePovs(script, povs.map((p, i) => (i === index ? { ...p, mode } : p)))
}

/** setPovPlayer re-points the segment at `index` at another player and revalidates. */
export function setPovPlayer(script: CameraScript, index: number, xuid: string): PovOpResult {
  const povs = script.povs ?? []
  if (index < 0 || index >= povs.length) return { ok: false, error: `index ${index} out of range` }
  return validatePovs(script, povs.map((p, i) => (i === index ? { ...p, xuid } : p)))
}

/** removePov removes the segment at `index` and revalidates. */
export function removePov(script: CameraScript, index: number): PovOpResult {
  const povs = script.povs ?? []
  if (index < 0 || index >= povs.length) return { ok: false, error: `index ${index} out of range` }
  return validatePovs(script, povs.filter((_, i) => i !== index))
}
