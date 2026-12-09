// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * translocationSound.ts — THE TELEPORTATION OF THE TRANSPORTER, heard at its departure.
 *
 * THE SOURCE is the document (schema 38): `translocations`, one entry per jump, dated by the
 * film event `EquipmentTranslocatorTeleportEffects` (type 117), which precedes the jump by 5 to
 * 80 ms. Event 117 is the END of the warmup, the teleport itself (exe 5da518ec: its apply calls the
 * completion player; infinite-library docs/research/translocator.md section 4); the gesture starts
 * at the initiate, the warmup (eqip a1344fc2 translocator +0x20, 0.2 s) before it. The sound goes
 * out at the initiate: it is the DEPARTURE of the gesture.
 *
 * THE SOUND (`translocator_teleport`) is the gesture as the game plays it, reassembled from the
 * device's bank (`sb_007_abl_quantum`): the departure event of the carrier `10f62776`
 * (`play_007_abl_quantum_teleport_player_start`, `.wem` 123675313) then, 0.20 s later, the
 * effect `efe84c70` (`.wem` 596614165), delays and gains measured on a game capture; 48 kHz
 * stereo, crest capped at -1 dBTP. Category Equipment.
 */
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { frameToMs } from '../../../lib/replay/replayLogic'
import { buildLivesBySlot, lifeOfSlotAt } from '../model/livesPosition'
import { soundEvent, type ReplaySoundEvent } from './replaySoundVariants'

/** The stem of the teleportation. */
export const TRANSLOCATION_SOUND_STEM = 'translocator_teleport'

/**
 * The translocator's teleport warmup, in ms: from the initiate (the start sound) to the teleport (the
 * film's event 117). The tag's value (eqip a1344fc2 translocator +0x20, 0.2 s), the same for both
 * carried objects (a1344fc2, 10bea582).
 */
export const TRANSLOCATION_WARMUP_MS = 200

/**
 * translocationSoundEvents — one sound per published teleportation, at its initiate (its frame less
 * the warmup), at the DEPARTURE point the jump already carries (`fx`/`fy`): the followed player's
 * own jump stays without a place.
 */
export function translocationSoundEvents(
  doc: ReplayDocumentReady,
  followed: string | null = null,
): ReplaySoundEvent[] {
  const lives = buildLivesBySlot(doc.tracks)
  return doc.translocations.map((t) => {
    const own = followed !== null && lifeOfSlotAt(lives, t.slot, t.t)?.xuid === followed
    const at = own || t.fx === undefined || t.fy === undefined ? undefined : { x: t.fx, y: t.fy }
    return soundEvent(Math.max(0, frameToMs(t.t, doc) - TRANSLOCATION_WARMUP_MS), TRANSLOCATION_SOUND_STEM, at)
  })
}
