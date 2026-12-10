// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * pickupPrompt.ts — THE PICKUP PROMPT the game shows the viewed player standing over a weapon
 * ("(X) PICK UP ⚡ SHOCK RIFLE", Jordan's shots 24 and 25; Library docs/research/
 * hud-pickup-prompt.md). Pure: no React, no scene.
 *
 * THE RULE (Jordan's observation, the Library's ground truth: no tag holds it): a weapon on the
 * ground or on a pad always prompts; equipment and grenades prompt only when no slot is free. A
 * weapon the player already carries (in hand or away) does not prompt: walking over it tops up the
 * ammo. Equipment on a pad prompts while the player's equipment slot holds another family
 * (`equipmentSlotAt`); an empty slot takes it at once, no prompt. Not drawn: equipment of the
 * family already held (what the game does then is the `frame ability`'s "behaviour when you walk
 * over an item you already hold", not decoded), grenades (always picked up at once, `eqip`
 * +0x8d4 = 1) and power-ups (`powerup_*` pads: they are not equipment the slot holds).
 *
 * A PAD PROMPTS WHILE ITS ITEM IS DRAWN: the pads are the ones the 3D layer draws
 * (`prepareWeaponPads`: crossed with the map, dated by the native pickup, the doubt refined to
 * the first approach), full or uncertain, since both draw the item. The raw `weaponPads` left a
 * pad uncertain from its keyframe window on, before the player reached it (Live Fire deb8c6b1:
 * the Vestige pad uncertain from frame 520, its pickup at 690; the S7 pad from 2339, its pickup
 * at 2449), and the refined doubt starts at the first approach within 2 u, before the 0.75 u
 * reach: a "full only" rule could not prompt at an undated pad the player walked to.
 *
 * THE DISTANCE IS INFERRED FOR WEAPONS, CONFIRMED FOR EQUIPMENT (hud-pickup-prompt.md's
 * 2026-11-27 addendum, part C.1/C.3). The decode found no loose-weapon pickup radius anywhere
 * in tag data (`weap`/`mach`/`phmo`/the globals all checked, nothing); every `eqip` tag (115 of
 * 116) carries a CONFIRMED pickup radius of 0.75 world units (root +0x8d8, 2.286 m). The
 * addendum's own recommendation for the weapon case, lacking a game-data value, is this same
 * `eqip` number as the closest game-grounded stand-in — so `PICKUP_PROMPT_RADIUS` uses 0.75 for
 * both; equipment pickups are not drawn by this model yet (see WHAT IS READ, below), so only the
 * weapon use is live today.
 *
 * WHAT IS READ: the ground weapons at their full presence (`groundWeaponPresenceAt`, a vanishing
 * one is not proven there) and the pads whose item is drawn (`padStateAt` full or uncertain),
 * each at its place; the player's place interpolated on the life's points. The nearest in reach
 * wins. Weapon ids are compared in their canonical form (`familyKey`): a ground weapon's `w` comes
 * as bare lowercase hex ("3e070217"), the labels and the loadouts as "0x3E070217".
 */
import { familyKey } from '@/lib/replay/changeRefine'
import type { ReplayDocumentReady, ReplayTrackReady, ReplayWeaponPadReady } from '@/lib/replay/replayNormalize'
import { groundWeaponPlaceAt, type GroundWeaponPlace } from './groundWeaponPlace'
import { groundWeaponPresenceAt } from './groundWeaponTime'
import { padStateAt } from './weaponPadTime'

/** The ground weapon place the prompt reuses, so a frame allocates none. */
const placeScratch: GroundWeaponPlace = { x: 0, y: 0, z: undefined }

/**
 * The reach, in world units (1 unit is about 3 m). 0.75 wu = 2.286 m: CONFIRMED for equipment
 * (`eqip` root +0x8d8, 115/116 tags), INFERRED for weapons (no loose-weapon radius found in tag
 * data; this is the closest game-grounded stand-in per the doc's own recommendation). See the
 * header.
 */
export const PICKUP_PROMPT_RADIUS = 0.75

/**
 * The prompt's layout, shared by the live HUD and the export, from the weapon prompt screen
 * `interactpromptdc` (d6f43a04, hud-pickup-prompt.md §2, 4K canvas lengths halved to 1080p): the
 * group spans (120 + 1000) / 2160 to (120 + 1000 + 190) / 2160 of the height, 51.9 to 60.6 %,
 * centered, its text rows at the bottom (`top`, the line's middle: INFERRED from the stack order,
 * the icon then clears the reticle as in the shots); its text is 32 units, 16 px at 1080p, about
 * 0.42 of the HUD's base size (`em`); its tint
 * ARGB(1, 0.776, 0.973, 1), linear floats sRGB-encoded for the screen to rgb(228, 252, 255)
 * (`hudColors.cuiInk` has the composite's evidence). The verb is white and the name takes the
 * tint, the weapon's HUD icon floating above the line (`iconEm`, width and height in the base
 * size; Jordan's shot 25). The letter spacing is read off the shots (INFERRED).
 */
export const PICKUP_PROMPT_LAYOUT = { top: 0.59, em: 0.42, tint: 'rgb(228, 252, 255)', trackingEm: 0.16, iconEm: [3.4, 1.15] as const } as const

/**
 * What the prompt names and where it lies: a weapon (`weaponId` its key in `weaponLabels`) or an
 * equipment (`weaponId` its family, the `family` of an `abilityLabels` entry).
 */
export interface PickupPrompt {
  weaponId: string
  source: 'ground' | 'pad'
  kind: 'weapon' | 'equipment' | 'flag'
  /** A flag's owner team (`flagCarries[].team`), for its team-colored icon; absent otherwise. */
  team?: number
}

/**
 * takeableFlags — the CTF flags the player could take at `frame`: each flag of another team than the
 * player's lying on the ground (its span `home` or `dropped`, `flagSpanAt`'s states), at its
 * published place. A carried flag (by anyone, the player included) prompts nobody. The place has no
 * height (`flagCarries` spans carry x, y), so the reach is judged on the floor plan, as a ground
 * weapon recorded without one is. A dropped flag still falling (`path`) is judged at its rest.
 * The reach is the general item reach (`PICKUP_PROMPT_RADIUS`): the flag `weap` (2a392328) holds no
 * pickup radius of its own (INFERRED, `libtool tag 2a392328`: no pickup or interact distance field).
 */
function takeableFlags(doc: ReplayDocumentReady, team: number, frame: number): { team: number; x: number; y: number }[] {
  const out: { team: number; x: number; y: number }[] = []
  for (const carry of doc.flagCarries ?? []) {
    if (carry.team === team) continue
    for (const sp of carry.spans) {
      if (frame < sp.t0 || frame > sp.t1) continue
      if (sp.state === 'home' || sp.state === 'dropped') out.push({ team: carry.team, x: sp.x, y: sp.y })
      break
    }
  }
  return out
}

/** The equipment families the film names (`abilityLabels[].family`). */
function equipmentFamilies(doc: ReplayDocumentReady): ReadonlySet<string> {
  const out = new Set<string>()
  for (const label of Object.values(doc.abilityLabels ?? {})) if (label?.family) out.add(label.family)
  return out
}

type Point = { t: number; x: number; y: number; z?: number }

/** placeAt — the life's place at `frame`, interpolated between its points; null outside them. */
function placeAt(points: readonly Point[], frame: number): [number, number, number] | null {
  if (points.length === 0 || frame < points[0].t || frame > points[points.length - 1].t) return null
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].t <= frame) lo = mid
    else hi = mid
  }
  const a = points[lo]
  const b = points[hi]
  const k = b.t > a.t ? Math.min(1, Math.max(0, (frame - a.t) / (b.t - a.t))) : 0
  const az = a.z ?? 0
  const bz = b.z ?? az
  return [a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, az + (bz - az) * k]
}

/**
 * pickupPromptAt — what the game would prompt `life`'s player to pick up at `frame`, or null.
 * `carried` holds the weapon ids the player has (in hand and away); `pads`, the pads as the 3D
 * layer draws them (`prepareWeaponPads`; the raw `doc.weaponPads` when omitted); `equipment`, the
 * family in the player's equipment slot (null: empty); `flagId`, the film's flag `weap` id
 * (`flagObjectIdOf`; null: no flag prompt). A takeable flag (`takeableFlags`) in reach prompts as an item
 * does, named "FLAG" (StringID 0dec588c, the weap's UI display name; `hud3d_logic.promptLabelOf`),
 * and the nearest item in reach wins.
 */
export function pickupPromptAt(
  doc: ReplayDocumentReady,
  life: ReplayTrackReady,
  frame: number,
  carried: readonly (string | undefined | null)[],
  pads: readonly ReplayWeaponPadReady[] = doc.weaponPads,
  equipment: string | null = null,
  flagId: string | null = null,
): PickupPrompt | null {
  const at = placeAt(life.points, frame)
  if (!at) return null
  const has = new Set(carried.filter((w): w is string => !!w).map(familyKey))
  const families = equipment ? equipmentFamilies(doc) : null
  let best: PickupPrompt | null = null
  let bestD = PICKUP_PROMPT_RADIUS
  const consider = (id: string, x: number, y: number, z: number | undefined, source: PickupPrompt['source']) => {
    const key = familyKey(id)
    let kind: PickupPrompt['kind']
    if (doc.weaponLabels?.[key]) {
      if (has.has(key)) return
      kind = 'weapon'
    } else if (source === 'pad' && equipment && key !== equipment && families?.has(key)) {
      kind = 'equipment'
    } else return
    // A place recorded without a height is judged on the floor plan alone.
    const d = Math.hypot(x - at[0], y - at[1], z === undefined ? 0 : z - at[2])
    if (d <= bestD) {
      bestD = d
      best = { weaponId: key, source, kind }
    }
  }
  for (const item of doc.groundWeapons) {
    const p = groundWeaponPresenceAt(item, frame)
    if (!p || p.vanishing) continue
    // Where the weapon IS at this frame: along its recorded motion while it moves (schema 145).
    const place = groundWeaponPlaceAt(item, frame, placeScratch)
    consider(item.w, place.x, place.y, place.z, 'ground')
  }
  for (const pad of pads) {
    if (padStateAt(pad, frame) !== 'empty') consider(pad.weapon, pad.x, pad.y, pad.z, 'pad')
  }
  const flagKey = flagId ? familyKey(flagId) : null
  // The flag is named without a `weaponLabels` entry: the document labels weapons only, never the
  // flag object (match 491c8ccc: 14 labels, no 0x2A392328), so requiring one silenced every flag.
  if (flagKey) {
    for (const f of takeableFlags(doc, life.team, frame)) {
      const d = Math.hypot(f.x - at[0], f.y - at[1])
      if (d <= bestD) {
        bestD = d
        best = { weaponId: flagKey, source: 'ground', kind: 'flag', team: f.team }
      }
    }
  }
  return best
}
