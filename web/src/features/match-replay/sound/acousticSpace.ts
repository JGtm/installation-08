// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * acousticSpace.ts — THE ACOUSTIC SPACE A SOUND PLAYS IN, for the sounds whose takes the game
 * picks by it.
 *
 * WHAT THE GAME DOES (decoded by the Library, 2026-12-07): every weapon's first-person shot tail
 * (and the grenades' blast bodies) is a Wwise switch container on the switch group
 * `acoustic_space_type`, one branch of takes per kind of space (a 1.3 s tail in a narrow room, a
 * 5 s one in the open). The game sets the value from the level's acoustic zone the sound plays in:
 * the zone's sound environment (`snde`, the same tag the zone reverb plays, `zoneReverb.ts`)
 * names the space. The extraction keeps each switch layer's branches with the values that select
 * them (`FootstepEntry.spaces`, `internal/footstepsounds` manifest version 17); this module picks
 * the branch.
 *
 * THE LOOKUP is the zone reverb's own (`ambienceZones.ts` `prepareSpaceZones`), over every zone
 * that names a sound environment: the HIGHEST-PRIORITY containing zone (the level record's local
 * priority, +0xf8; ties to the smallest), else the catch-all (the lowest-priority zone, -300 on
 * Recharge, Aquarius and Drydock). The Library decoded the record (2026-12-07): there is NO parent
 * link field, and "Use Parent Zone" is set on no zone of those maps; zones naming no `snde` are
 * small type 3/4 volumes at priorities 200 to 532 that set no reverb, so they are skipped. INFERRED
 * (the Library's, from the priorities' spread, not confirmed against the game): higher priority
 * wins, and a position outside every environment zone takes the catch-all. A layout extracted
 * before ambience manifest version 6 carries no priorities and keeps the old rule (smallest
 * containing zone, `fallbackReverb` elsewhere). With no zone and no catch-all, the switch
 * container's own default value plays (what Wwise plays when nothing sets the switch).
 */
import { ambienceLoopAt, prepareSpaceZones, type AmbienceLayout } from './ambienceZones'
import type { FootstepEntry } from './footstepManifest'

/**
 * SNDE_SPACE_VALUE — a zone's sound environment (`snde` tag id) to its `acoustic_space_type`
 * switch value (Wwise FNV-1 of the value's lowercase name). The five `snde` tags the install
 * holds, mapped by the Library (2026-12-07):
 *  - a519ed76 Exterior Open       -> d44dad57 exterioropen
 *  - 9c9aa2e8 Exterior Reflective -> 41340480 (unnamed; INFERRED "exterior reflective")
 *  - 71d2752f Interior Large      -> 43c34786 interiorlarge
 *  - 88f39f4a Interior Medium     -> 4a695f35 interiormed
 *  - 0f717847 Interior Narrow     -> 09c1d050 interiornarrow
 * The other four values (interiorsmall dcfff122, exteriorsmall 1542dac0, exteriormed 89c28a2f,
 * exteriorlarge 75c5a7a8) are named by no environment of the install.
 */
export const SNDE_SPACE_VALUE: Readonly<Record<string, string>> = {
  a519ed76: 'd44dad57',
  '9c9aa2e8': '41340480',
  '71d2752f': '43c34786',
  '88f39f4a': '4a695f35',
  '0f717847': '09c1d050',
}

/** A position's acoustic space value (8 hex digits), or null when nothing names one. */
export type SpaceLookup = (pos: { x: number; y: number; z?: number } | null | undefined) => string | null

/** spaceLookupOf — the space lookup of a match's ambience layout (already loaded with the beds). */
export function spaceLookupOf(layout: AmbienceLayout): SpaceLookup {
  const prepared = prepareSpaceZones(layout)
  return (pos) => {
    const env = ambienceLoopAt(prepared, pos ?? null)
    return (env && SNDE_SPACE_VALUE[env]) || null
  }
}

/**
 * withSpace — the entry as it plays in one acoustic space: each switch layer (`spaces[i]`) keeps
 * only the takes of the branch the value selects; null (nothing sets the switch) or a value no
 * branch lists takes the branch of the switch's own default value. A switch whose default has no
 * branch either keeps its whole layer. The answer is cached per entry and value; an entry without
 * spaces is returned as is.
 */
export function withSpace(entry: FootstepEntry, value: string | null): FootstepEntry {
  const spaces = entry.spaces
  if (!spaces || !entry.layers) return entry
  let byValue = spacedCache.get(entry)
  if (!byValue) {
    byValue = new Map()
    spacedCache.set(entry, byValue)
  }
  const key = value ?? ''
  const known = byValue.get(key)
  if (known) return known
  const layers = entry.layers.map((layer, i) => {
    const sp = spaces[i]
    if (!sp) return layer
    const branch = (value !== null && sp.branches.find((b) => b.values.includes(value))) || sp.branches.find((b) => b.values.includes(sp.default))
    return branch ? branch.takes : layer
  })
  const out: FootstepEntry = { ...entry, layers }
  delete (out as { spaces?: unknown }).spaces
  byValue.set(key, out)
  return out
}

const spacedCache = new WeakMap<FootstepEntry, Map<string, FootstepEntry>>()
