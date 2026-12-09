// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * padGrappleTake.ts — A PAD EMPTIED BY THE GRAPPLE, AT THE ATTACH.
 *
 * A player can take a pad's weapon from a distance: the grapple's hook holds it and pulls it to his
 * hand. The film says when the object leaves (`grappleLines[].item.ta`, the attach, schema 136) and
 * when the hand has it (`t1`, the native pickup). The pad's occupation is dated by the pickup
 * (`padPickupDating`), so the weapon stayed on the pad until it was in the hand while the hook had
 * already taken it: on 2b58d3c0 (Recharge) the Shock Rifle leaves its pad at frame 1515 and reaches
 * TasteThePainbow's hand at 1535. This module moves the occupation's end to the attach; the object's
 * flight from the pad to the hand is drawn by the pickups layer (`pickups3d.ts`).
 *
 * Same collapse as `padPickupDating`: `tLow` takes the attach and `tHigh` follows it by
 * PAD_BETWEEN_FRAMES, so `padStateAt` goes from full to empty at the attach. An occupation's end is
 * moved only EARLIER, never later, and only on the one that holds the pickup (dated or not) or the
 * attach; an undated window that holds the attach is dated by it, as a native pickup dates one.
 *
 * Pure: no React dependency, no canvas.
 */
import { familyKey } from '../../../lib/replay/changeRefine'
import type { ReplayDocumentReady, ReplayWeaponPadReady } from '../../../lib/replay/replayNormalize'
import { itemPadOf } from '../scene3d/grapple3d_logic'
import { PAD_BETWEEN_FRAMES } from './padPresenceRefine'

/**
 * sameWeapon — two spellings of one weapon id (`0x1A22FEE6` on a pad, `1a22fee6` on a pickup), on
 * the key `weaponLabelKeyOf` reads.
 */
export function sameWeapon(a: string, b: string): boolean {
  return familyKey(a) === familyKey(b)
}

/**
 * applyGrapplePadTakes — the same pads, with each occupation an item pull takes ending at its attach.
 * REFERENCE PRESERVED WHEN NOTHING CHANGES, as `applyPadPickupDating`.
 */
export function applyGrapplePadTakes(
  pads: readonly ReplayWeaponPadReady[],
  grappleLines: ReplayDocumentReady['grappleLines'] | undefined,
): readonly ReplayWeaponPadReady[] {
  let out: ReplayWeaponPadReady[] | null = null
  for (const line of grappleLines ?? []) {
    const ta = line.item?.ta
    if (ta === undefined) continue
    const i = itemPadOf(line, pads, sameWeapon)
    if (i < 0) continue
    const pad = (out ?? pads)[i]
    const k = pad.presence.findIndex((occ) => (occ.tLow <= line.t1 && line.t1 <= occ.tHigh) || (occ.tLow <= ta && ta <= occ.tHigh))
    if (k < 0 || ta + PAD_BETWEEN_FRAMES >= pad.presence[k].tHigh) continue
    out ??= [...pads]
    const presence = [...pad.presence]
    presence[k] = { ...presence[k], tLow: ta, tHigh: ta + PAD_BETWEEN_FRAMES }
    out[i] = { ...pad, presence }
  }
  return out ?? pads
}
