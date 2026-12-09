// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * reticleRanges3d.ts — THE RED-RETICLE RANGE OF EACH WEAPON, read from the weapon library index
 * (`reticle_ranges`, written by the server from each weapon's `weap` tag: its autoaim range, and
 * per zoom level that range scaled by the level's magnification, which comes from the weapon's
 * sight `west`, with the sight's zoom timing). World units.
 *
 * A weapon absent from the table has no range: its reticle never turns red. There is no shared
 * value for "any weapon". While the index cannot be read (`indexField3d`) every weapon has no
 * range.
 */
import { IndexField, type FetchJson } from './indexField3d'
import type { ScopeTiming } from '../model/scopeLogic'

/**
 * One weapon's entry in the index: `zoomed[level - 1]` is the range at that zoom level, and
 * `magnifications[level - 1]` is the magnification the tag gives that level (the zoom the
 * first-person view applies). A weapon without a zoom level has an empty list for both.
 */
export interface ReticleRangeEntry {
  unscoped: number
  zoomed: number[]
  magnifications: number[]
  /** The scope timing its sight (`west`) declares; absent for a weapon whose frame grants no sight. */
  timing?: ScopeTiming
  /** The objects its sight puts on it (`sightParts`); absent when none. */
  parts?: SightPart[]
}

/**
 * One object a weapon's sight puts on the weapon (Go `weapons.SightAttach`): its model key in the
 * weapon library (`attach-<object>`), the weapon marker it sits at (StringID, 8 hex digits), and that
 * marker's frame on the third-person model, in model space (GLB axes; `q` x, y, z, w). The Bandit
 * Evo's Holopoint and the BR75's scope.
 */
export interface SightPart {
  model: string
  marker: string
  p: [number, number, number]
  q: [number, number, number, number]
}

/** parseParts reads an entry's `sight.attachments`; malformed records are dropped. */
function parseParts(raw: unknown): SightPart[] {
  const list = (raw as { attachments?: unknown } | null)?.attachments
  if (!Array.isArray(list)) return []
  const nums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x))
  const out: SightPart[] = []
  for (const a of list as Array<Record<string, unknown>>) {
    if (typeof a?.model !== 'string' || !/^attach-[0-9a-f]{8}$/.test(a.model) || typeof a.marker !== 'string' || !nums(a.p, 3) || !nums(a.q, 4)) continue
    out.push({ model: a.model, marker: a.marker, p: [a.p[0], a.p[1], a.p[2]], q: [a.q[0], a.q[1], a.q[2], a.q[3]] })
  }
  return out
}

/** parseTiming reads an entry's `sight` (seconds in the index) as milliseconds; undefined when absent or malformed. */
function parseTiming(raw: unknown): ScopeTiming | undefined {
  const s = raw as { adsIn?: unknown; adsOut?: unknown; levelSeconds?: unknown; hideWeapon?: unknown; fovScale?: unknown } | null
  if (!s || typeof s.adsIn !== 'number' || typeof s.adsOut !== 'number' || s.adsIn < 0 || s.adsOut < 0) return undefined
  const levels = Array.isArray(s.levelSeconds) ? s.levelSeconds.map((v) => (typeof v === 'number' && v >= 0 ? v * 1000 : 0)) : []
  const timing: ScopeTiming = { inMs: s.adsIn * 1000, outMs: s.adsOut * 1000, levelMs: levels }
  if (s.hideWeapon === true) timing.hideWeapon = true
  if (typeof s.fovScale === 'number' && s.fovScale > 0) timing.fovScale = s.fovScale
  return timing
}

export type ReticleRangeTable = Readonly<Record<string, ReticleRangeEntry>>

/**
 * reticleRangeAt is the range of the weapon `entry` at the zoom level `zoomLevel` (0 = at the
 * hip): the unscoped range at the hip and for a weapon whose tag declares no zoom level, else the
 * range of that level (a level past the declared ones reads the last one). Null without an entry.
 */
export function reticleRangeAt(entry: ReticleRangeEntry | undefined, zoomLevel: number): number | null {
  if (!entry) return null
  if (zoomLevel <= 0 || entry.zoomed.length === 0) return entry.unscoped
  return entry.zoomed[Math.min(zoomLevel, entry.zoomed.length) - 1]
}

/** parseReticleRanges reads the table out of an index document; null when the field is absent. */
export function parseReticleRanges(doc: unknown): ReticleRangeTable | null {
  const raw = (doc as { reticle_ranges?: unknown } | null)?.reticle_ranges
  if (!raw || typeof raw !== 'object') return null
  const out: Record<string, ReticleRangeEntry> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const e = value as Partial<ReticleRangeEntry> | null
    if (typeof e?.unscoped !== 'number' || e.unscoped <= 0) continue
    const zoomed = Array.isArray(e.zoomed) ? e.zoomed.filter((z): z is number => typeof z === 'number' && z > 0) : []
    // An entry whose magnifications are missing (an index built before the field) is dropped:
    // the weapon then does not zoom, and a retry after the index rebuilds recovers it.
    const mags = Array.isArray(e.magnifications) ? e.magnifications.filter((m): m is number => typeof m === 'number' && m > 1) : null
    if (mags === null) continue
    const sight = (value as { sight?: unknown }).sight
    const timing = parseTiming(sight)
    const entry: ReticleRangeEntry = timing ? { unscoped: e.unscoped, zoomed, magnifications: mags, timing } : { unscoped: e.unscoped, zoomed, magnifications: mags }
    const parts = parseParts(sight)
    if (parts.length > 0) entry.parts = parts
    out[key] = entry
  }
  return out
}

/** ReticleRanges — the table of the library served at `indexUrl`, read on first use. */
export class ReticleRanges {
  private readonly table: IndexField<ReticleRangeTable>

  constructor(indexUrl: string, fetchJson?: FetchJson) {
    this.table = new IndexField(indexUrl, parseReticleRanges, fetchJson)
  }

  /** range is the range of the weapon of model key `key` at `zoomLevel`, null when it has none (yet). */
  range(key: string, zoomLevel: number): number | null {
    const table = this.table.get()
    return table ? reticleRangeAt(table[key], zoomLevel) : null
  }

  /**
   * magnifications is the zoom magnifications of the weapon of model key `key` (index = level - 1),
   * or null when the index has none for it (yet, or at all): a weapon the tags give no zoom to.
   */
  magnifications(key: string): number[] | null {
    const entry = this.table.get()?.[key]
    return entry && entry.magnifications.length > 0 ? entry.magnifications : null
  }

  /** timing is the scope timing of the weapon of model key `key` from its sight, null when the index has none. */
  timing(key: string): ScopeTiming | null {
    return this.table.get()?.[key]?.timing ?? null
  }

  /**
   * sightParts is what the sight of the weapon of model key `key` puts on it, once the index is read
   * (empty without one, or for a weapon whose sight puts nothing). Never rejects.
   */
  async sightParts(key: string): Promise<SightPart[]> {
    return (await this.table.read())?.[key]?.parts ?? []
  }

  dispose(): void {
    this.table.dispose()
  }
}
