// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * riftPoseSound.ts — THE PLACEMENT OF THE TRANSPORTER'S RIFT, heard so that its HIT lands at the placement.
 *
 * THE SOURCE is the document (schema 95): `riftPoses`, one entry per placement, dated by the
 * film — the energy of the carried transporter falls to zero — with the activation that
 * precedes it (`a`, ~1.63 s earlier across the whole corpus).
 *
 * SILENT: `translocator_deploy` was the gesture as the game plays it, reassembled from five
 * native layers of the device's bank (`sb_007_abl_quantum`). The deploy gesture's layer
 * timing is in no stored data found yet, see `docs/TODO.md` "0.2.0 GATE".
 */
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import type { ReplaySoundEvent } from './replaySoundVariants'

/** Position of the placement HIT in the file, in milliseconds (measured on the in-game recording). */
export const RIFT_POSE_HIT_OFFSET_MS = 1045

/**
 * riftPoseSoundEvents — SILENT (see header): no replacement sound is scheduled for a
 * rift placement until the game's own deploy gesture is found in the stored data.
 */
export function riftPoseSoundEvents(
  doc: ReplayDocumentReady,
  followed: string | null = null,
): ReplaySoundEvent[] {
  void doc
  void followed
  return []
}
