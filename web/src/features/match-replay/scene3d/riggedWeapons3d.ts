// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * riggedWeapons3d.ts — THE MODEL KEYS OF THE FIRST-PERSON RIGS A MATCH USES.
 *
 * A rig loads on its weapon's first request: for the loading screen to cover it, the scene
 * requests it ahead of time for EVERY weapon carried by a player of the match (the viewer
 * switches the followed player). A carried weapon is carried either in a loadout (`loadouts`) or
 * through a weapon change (`weaponChanges`, whose `from` names the weapon given up): this is the
 * full union of what is carried. Weapons fired or dropped were carried first; map pads are
 * spawns, never carried weapons, and so do not enter here.
 */
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

import { weaponModelKey } from './weaponModels3d'

/**
 * clesRigsRejeu: the model keys (`weaponModelKey`) of weapons carried by a player of the match,
 * with no duplicate; ids with no key (grenades and others) are dropped.
 */
/** playerRigKeys: the model keys of the weapons player `xuid` carries in the film (its lives' loadouts and weapon changes). */
export function playerRigKeys(doc: ReplayDocumentReady, xuid: string): readonly string[] {
  const slots = new Set(doc.tracks.filter((t) => t.xuid === xuid).map((t) => t.slot))
  const keys = new Set<string>()
  const add = (id?: string | null) => { const key = id && weaponModelKey(id); if (key) keys.add(key) }
  for (const loadout of doc.loadouts) if (slots.has(loadout.slot)) for (const id of loadout.w) add(id)
  for (const change of doc.weaponChanges) if (slots.has(change.slot)) { add(change.w); add(change.from) }
  return [...keys]
}

export function clesRigsRejeu(doc: ReplayDocumentReady): readonly string[] {
  const keys = new Set<string>()
  const add = (id?: string) => { const key = id && weaponModelKey(id); if (key) keys.add(key) }
  for (const loadout of doc.loadouts) for (const id of loadout.w) add(id)
  for (const change of doc.weaponChanges) { add(change.w); add(change.from) }
  return [...keys]
}
