// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * equipmentWorldTwin.ts — WHO HEARS WHICH EVENT of an equipment gesture.
 *
 * A Halo sound has two events: the world's and the user's own player's. The equipment stems the
 * viewer plays are the `play_007_abl_*_player` events (the camo, the shroud, the grapple, the
 * repulsor, the thruster, the translocator), which the game posts only for the user's own player;
 * every other player's gesture posts the `_nonplayer` twin in the same bank (`internal/eventsounds`
 * ManifestVersion 30, each twin's id the Wwise hash of its name, CONFIRMED defined in its bank).
 * The followed player keeps the `_player` stem; everyone else plays its `_world` stem.
 *
 * WHO IS "EVERYONE ELSE": an event that carries a place (`at`). `soundPositionOfSlot` leaves only
 * the followed player's own gestures without one, so a placed event is another player's.
 */
import { SOUND_VARIANTS, type ReplaySoundEvent } from './replaySoundVariants'

/** The `_player` stem -> its `_nonplayer` world stem. */
export const EQUIPMENT_WORLD_TWINS: Readonly<Record<string, string>> = {
  camo_activate: 'camo_activate_world',
  camo_deactivate: 'camo_deactivate_world',
  shroud_deploy: 'shroud_deploy_world',
  grapple_fire: 'grapple_fire_world',
  repulsor_kill: 'repulsor_kill_world',
  thruster_activate: 'thruster_activate_world',
  translocator_teleport: 'translocator_teleport_world',
}

/** worldTwinOf — the event as another player's gesture sounds: its world twin stem when it has one. */
export function worldTwinOf(e: ReplaySoundEvent): ReplaySoundEvent {
  const twin = EQUIPMENT_WORLD_TWINS[e.stem]
  if (!twin) return e
  const ev: ReplaySoundEvent = { ...e, stem: twin }
  delete ev.variants
  const variants = SOUND_VARIANTS[twin]
  if (variants) ev.variants = variants
  return ev
}

/** withWorldTwins — every PLACED event (another player's) of a twinned stem takes its world twin. */
export function withWorldTwins(events: readonly ReplaySoundEvent[]): ReplaySoundEvent[] {
  return events.map((e) => (e.at ? worldTwinOf(e) : e))
}
