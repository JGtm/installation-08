// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * dispenserGrenades.ts — THE GRENADES LYING ON DISPENSERS, as the film writes them (decoder
 * `replay/grenade_items.go`, `grenadeItems[]`, schema 136).
 *
 * Each entry is one grenade object attached to a dispenser: its frame of creation `t0`, its end `t1`
 * (its deletion read, or its detonation; absent when the film says none), its place at creation, its
 * rank `r` (the order of `grenadeLabels`, -1 outside them) and the dispenser's object `holder` (the
 * grenades of one dispenser share it). `deto` is present when gunfire blew it up: the film's own
 * detonation of the grenade, in the packet that deletes it (Live Fire deb8c6b1 frames 3652 and 3663,
 * 41be1009 frames 648 and 665).
 *
 * The layer is read from the raw document (an unknown key passes the boundary as-is, like `pings`),
 * and an entry is kept only whole. No React, no three.js: pure, tested (dispenserGrenades.test.ts).
 */

/** A grenade's detonation when it was shot: frame (absolute, like a projectile's `detoT`) and place. */
export interface DispenserGrenadeDetonation {
  t: number
  x: number
  y: number
  z: number
}

/** One grenade on a dispenser, from its creation to its end (module header). */
export interface DispenserGrenade {
  /** The entry's index in `grenadeItems` (the ledger's `detonation/item/<i>`). */
  i: number
  t0: number
  t1?: number
  x: number
  y: number
  z: number
  r: number
  family: string
  holder: number
  deto?: DispenserGrenadeDetonation
}

/** dispenserGrenadesOf reads the document's dispenser grenades; none on a document before them. */
export function dispenserGrenadesOf(doc: object): DispenserGrenade[] {
  const raw = (doc as { grenadeItems?: unknown }).grenadeItems
  if (!Array.isArray(raw)) return []
  const out: DispenserGrenade[] = []
  for (const [i, e] of (raw as Array<Partial<DispenserGrenade> | null>).entries()) {
    if (!e || ![e.t0, e.x, e.y, e.z, e.r, e.holder].every(Number.isFinite)) continue
    const g: DispenserGrenade = {
      i, t0: e.t0 as number, x: e.x as number, y: e.y as number, z: e.z as number, r: e.r as number,
      family: typeof e.family === 'string' ? e.family : '', holder: e.holder as number,
    }
    if (Number.isFinite(e.t1)) g.t1 = e.t1 as number
    const d = e.deto
    if (d && [d.t, d.x, d.y, d.z].every(Number.isFinite)) g.deto = { t: d.t, x: d.x, y: d.y, z: d.z }
    out.push(g)
  }
  return out
}

/** dispenserGrenadeAlive: the grenade lies on its dispenser at `frame` (created, not yet ended). */
export function dispenserGrenadeAlive(g: DispenserGrenade, frame: number): boolean {
  return frame >= g.t0 && (g.t1 === undefined || frame < g.t1)
}
