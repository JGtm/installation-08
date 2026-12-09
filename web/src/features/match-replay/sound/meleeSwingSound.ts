// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * meleeSwingSound.ts — the Energy Sword's and the Gravity Hammer's swing, from the weapon's own
 * first-person rig clip (`melee_strike_1`/`melee_strike_2`, `reloadManifest.ts`'s `melee` field,
 * `internal/reloadsounds`'s `ClipRank` through the graph's mode tree): never the shipped
 * per-weapon file, removed 2026-12-07 (`NO_SHIPPED_FALLBACK_SHOT_STEMS`, `gameShotSound.ts`).
 *
 * THE TRIGGER IS THE SAME SHOT the film already logs for these two weapons
 * (`WEAPON_SOUND_STEMS['hinf_energy_sword'/'hinf_gravity_hammer']`, `shotSoundStem`): a swing is a
 * "shot" like any other weapon's, just of a melee one. Each one is expanded here into the rig
 * clip's own sound events, at their frame offsets from the swing (the generic hit `8042fd3c` and
 * the shared armor foley `42c713a2` are excluded at the extraction, never here: both are sourced
 * elsewhere). `melee_strike_1` and `melee_strike_2` are the rig's two takes of the same swing:
 * one is drawn per event, seeded from the event's own time so a seek replays the same pick.
 */
import { hash32 } from './grenadeGruntSound'
import type { MeleeLibrary } from './reloadManifest'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** The weapon tag (`reloadManifest.ts`'s key) each melee weapon's own shot stem resolves to. */
export const MELEE_WEAPON_TAG: Readonly<Record<string, string>> = {
  hinf_energy_sword: '4ff3937e',
  hinf_gravity_hammer: '841ac5e5',
}

/**
 * withMeleeSwings — every shot of a weapon `MELEE_WEAPON_TAG` names, that the library has a swing
 * for, replaced by its clip's layered sound events (one event per `Sound`, each at the clip's
 * frame offset, its own gain added to the shot's). A weapon the library has nothing for yet is
 * left as the raw shot event, for `withGameShots`/`NO_SHIPPED_FALLBACK_SHOT_STEMS` to drop rather
 * than fall back to a shipped file that no longer exists.
 */
export function withMeleeSwings(track: readonly ReplaySoundEvent[], library: MeleeLibrary | undefined): ReplaySoundEvent[] {
  if (!library || library.size === 0) return [...track]
  const out: ReplaySoundEvent[] = []
  for (const e of track) {
    const tag = MELEE_WEAPON_TAG[e.stem]
    const swing = tag ? library.get(tag) : undefined
    if (!swing) {
      out.push(e)
      continue
    }
    const clip = swing.strike2 && hash32(`${e.ms}:${e.stem}`) % 2 === 1 ? swing.strike2 : swing.strike1
    for (const s of clip.sounds) {
      if (s.stems.length === 0) continue
      const ev: ReplaySoundEvent = { ...e, ms: e.ms + s.atMs, stem: s.stems[0], gainDb: (e.gainDb ?? 0) + s.gainDb, ...(s.bus ? { bus: s.bus } : {}) }
      if (s.stems.length > 1) ev.variants = s.stems
      else delete ev.variants
      out.push(ev)
    }
  }
  return out
}
