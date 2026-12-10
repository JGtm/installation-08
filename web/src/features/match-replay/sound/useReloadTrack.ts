// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReloadTrack.ts — the extracted weapon sounds the track plays: the reloads and the heat
 * weapons' vents.
 *
 * The manifest is read ONCE per page (`loadReloadManifestOnce`); each take plays at the level the
 * game's mix hierarchy sets for it, read by the extraction (manifest v6, `reloadManifest.clipOf`).
 * Nothing is read before the sound is on, the rule of the whole sound chain, and nothing extracted
 * (a 404) leaves the reloads and the vents silent.
 */
import { useEffect, useMemo, useState } from 'react'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import {
  firstPersonReloadLibrary,
  hitLibrary,
  loadReloadManifest,
  meleeLibrary,
  reloadLibrary,
  stagedLibrary,
  ventLibrary,
  weaponTagOf,
  type FirstPersonReloadLibrary,
  type HitLibrary,
  type MeleeLibrary,
  type ReloadLibrary,
  type ReloadManifest,
  type StagedLibrary,
  type VentLibrary,
} from './reloadManifest'
import { zoomLibrary, type ZoomLibrary } from './zoomSound'

/** The match's extracted weapon sounds, ready to play: the reloads and the vents. */
export interface ReloadTrack {
  reloads: ReloadLibrary
  /** The first-person rig's reload clips (the followed player's, manifest v12), by weapon tag. */
  firstPersonReloads?: FirstPersonReloadLibrary
  vents: VentLibrary
  /** The staged reloads' first-person sounds (the followed player's). */
  staged: StagedLibrary
  /** The shooter's hit and kill sounds (the followed player's), by weapon tag. */
  hits: HitLibrary
  /** The Energy Sword's and the Gravity Hammer's swing, by weapon tag. */
  melee: MeleeLibrary
  /** The sights' scope-in and scope-out sounds (the followed player's), by weapon tag (manifest v10). */
  zoom?: ZoomLibrary
}

/** What the hook reads: the manifest. Injectable for the tests. */
export interface ReloadSources {
  load: () => Promise<ReloadManifest | null>
}

let manifestOnce: Promise<ReloadManifest | null> | null = null

/** The extracted reloads' manifest, loaded once per page; `null` = nothing extracted. */
export function loadReloadManifestOnce(): Promise<ReloadManifest | null> {
  manifestOnce ??= loadReloadManifest()
  return manifestOnce
}

const DEFAULT_SOURCES: ReloadSources = { load: loadReloadManifestOnce }

/** The weapon tags a match holds, from its weapon labels. */
function weaponTagsOf(weaponLabels: ReplayDocumentReady['weaponLabels']): string[] {
  const tags = new Set<string>()
  for (const id of Object.keys(weaponLabels ?? {})) {
    const tag = weaponTagOf(id)
    if (tag) tags.add(tag)
  }
  return [...tags]
}

/** useReloadTrack — the match's reloads and vents with their gains, or `undefined` until ready (or none exist). */
export function useReloadTrack(doc: ReplayDocumentReady, enabled: boolean, sources: ReloadSources = DEFAULT_SOURCES): ReloadTrack | undefined {
  // Keyed on the weapon labels alone, never on `doc`: a live update that names no new weapon keeps
  // the tags, so the manifest is not re-read and the track (and the sound timeline after it) holds.
  const weaponLabels = doc.weaponLabels
  const tags = useMemo(() => weaponTagsOf(weaponLabels), [weaponLabels])
  const [track, setTrack] = useState<ReloadTrack | undefined>(undefined)
  useEffect(() => {
    // A match that names no weapon has no reload or vent to sound: nothing to read.
    if (!enabled || tags.length === 0) return
    let live = true
    void (async () => {
      const manifest = await sources.load()
      if (!manifest) return
      if (live) {
        setTrack({
          reloads: reloadLibrary(manifest, tags), firstPersonReloads: firstPersonReloadLibrary(manifest, tags), vents: ventLibrary(manifest, tags),
          staged: stagedLibrary(manifest, tags), hits: hitLibrary(manifest, tags), melee: meleeLibrary(manifest, tags),
          zoom: zoomLibrary(manifest, tags),
        })
      }
    })()
    return () => {
      live = false
    }
  }, [enabled, tags, sources])
  return track
}
