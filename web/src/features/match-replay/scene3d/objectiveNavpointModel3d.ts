// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * objectiveNavpointModel3d.ts — the rules of the OBJECTIVE WAYPOINT (the pure part of
 * `objectiveNavpoints3d`): the served style (`objective-navpoint.json`, Go
 * `weaponicons/objective_navpoint.go`) and which ownership state a flag or the ball shows.
 *
 * The game's parcel script filters `ownership_state` by team: the owning team sees `friendly`, the
 * others `enemy`, nobody's object `neutral` (Library `docs/research/objective-navpoint.md` §5).
 *  - A FLAG is owned by its team: friendly for the viewpoint's team, enemy otherwise, neutral when
 *    the film does not say. Carrying does not change it: the parcel's `carryingIndicatesOwnership`
 *    is false (its bytecode, CONFIRMED).
 *  - The BALL has no owning team, so its waypoint is neutral, carried or not (the same false
 *    config; INFERRED that nothing else sets its owner, the Oddball's mode script is not read).
 *
 * THE CARRIER'S NAVPOINT (`mp_object_carrier`, §4): drawn with the player navpoint template's
 * objective group (`carrier` in the style). Its `objective_affiliation` comes from the carry
 * handler: with an owning team (a flag) the carrier's team sees `friendly` and the others `enemy`
 * (CONFIRMED: both team filters get the carrier's team, the enemy one negated); the ball's has no
 * filter set, so `neutral` (INFERRED). Everyone sees it but the carrier.
 *
 * WHERE THEY STAND (§6, the exe's 0x1414723d0, CONFIRMED): at the object's `chud_nav_point` (the
 * weapon index's `navpoint_markers`, the first instance), no higher than its `head` + `headClamp`
 * when it has one (the Spartan), then up by its `navpoint vertical offset` times
 * `navpointOffsetScale` and by the script's offset (`navpointLift`).
 */
import * as THREE from 'three'

import { parseHeldTables, type BodyMarker } from './heldEquipment3d'

/** The ownership states of `mp_deliver_object`, by their game names. */
export type ObjectiveOwnership = 'neutral' | 'enemy' | 'friendly'

/** One image of the waypoint, as served: its file, size in UI units (2160-unit screen), z-order, color name. */
export interface ObjectiveSprite {
  file: string
  width: number
  height: number
  z: number
  /** "white", "black", "enemy" or "friendly"; "" when the element names none (its bitmap's own colors). */
  color: string
}

/** The carrier's navpoint, as served (Go `weaponicons/objective_carrier.go`). */
export interface ObjectiveCarrierStyle {
  /** Its offset from the anchor on screen (UI units, positive down). */
  offsetX: number
  offsetY: number
  states: Record<ObjectiveOwnership, { fill: ObjectiveSprite; outline: ObjectiveSprite; ring: ObjectiveSprite }>
  glyphs: Record<'flag' | 'ball', ObjectiveSprite>
  /** The script's offset above the carrier's anchor (u). */
  zOffset: number
  /** The anchor is at most this far above the unit's head marker (u). */
  headClamp: number
}

/** The served style. */
export interface ObjectiveNavpointStyle {
  states: Record<ObjectiveOwnership, { fill: ObjectiveSprite; outline: ObjectiveSprite; distanceColor: string }>
  glyphs: Record<'flag' | 'ball', ObjectiveSprite>
  arrow: ObjectiveSprite
  arrowOffset: number
  distanceOffsetY: number
  distanceSize: number
  distanceFont: string
  colors?: Record<string, string>
  objects?: Record<string, { id: string; navpointOffset: number; scriptOffset?: number }>
  /** Multiplies an object's navpointOffset into u (absent: a set built before the anchors). */
  navpointOffsetScale?: number
  /** The carrier's navpoint (absent: a set built before it; null after `objectiveStyleOf` when partial). */
  carrier?: ObjectiveCarrierStyle | null
  /**
   * The zone waypoint's glyphs (`mp_control_area`), by control point ("koth", "a".."f"); it shares
   * the states and the arrow (absent: a set built before it).
   */
  zoneGlyphs?: Record<string, ObjectiveSprite>
  /**
   * The zone's capture ring (the template's radial meters 727fd251 diamond 150 u / 47e1f701 circle
   * 116 u), by the zone's ownership state; `color` is empty: it takes the capturing side's ink
   * (`has_progress`). Absent: a set built before it.
   */
  zoneMeters?: Partial<Record<ObjectiveOwnership, ObjectiveSprite>>
}

/** zoneMeterSprite: the capture ring shown on a zone of ownership `own`, null when the set has none. */
export function zoneMeterSprite(style: ObjectiveNavpointStyle, own: ObjectiveOwnership): ObjectiveSprite | null {
  const s = style.zoneMeters?.[own] as unknown
  const v = s as ObjectiveSprite | null
  return v && typeof v.file === 'string' && v.file !== '' && v.width > 0 && v.height > 0 ? v : null
}

/** zoneGlyphSprite: the zone waypoint's glyph for a control point, null when the set has none. */
export function zoneGlyphSprite(style: ObjectiveNavpointStyle, glyph: string): ObjectiveSprite | null {
  const g = style.zoneGlyphs?.[glyph]
  return g && spriteOk(g) ? g : null
}

/**
 * zoneOwnershipOf: the ownership state the viewpoint sees on a zone: friendly or enemy by its
 * owner's side, neutral for nobody's zone (`mp_control_area` shares `ownership_state` with the
 * flag's template).
 */
export function zoneOwnershipOf(owner: number | null, ofTeam: (team: number) => boolean | null): ObjectiveOwnership {
  return owner === null ? 'neutral' : sideOf(ofTeam(owner))
}

/** zoneImages: the zone waypoint's images in z-order (lowest first): fill, outline, glyph. */
export function zoneImages(style: ObjectiveNavpointStyle, own: ObjectiveOwnership, glyph: ObjectiveSprite): ObjectiveSprite[] {
  const st = style.states[own]
  return [st.fill, st.outline, glyph].slice().sort((a, b) => a.z - b.z)
}

const OWNERSHIPS: readonly ObjectiveOwnership[] = ['neutral', 'enemy', 'friendly']

function spriteOk(s: unknown): s is ObjectiveSprite {
  const v = s as ObjectiveSprite | null
  return !!v && typeof v.file === 'string' && v.file !== '' && v.width > 0 && v.height > 0 && typeof v.color === 'string'
}

/** objectiveStyleOf: the served style when it is whole, null otherwise (a HUD set built before it). */
export function objectiveStyleOf(v: unknown): ObjectiveNavpointStyle | null {
  const s = v as ObjectiveNavpointStyle | null
  if (!s || !s.states || !s.glyphs) return null
  for (const o of OWNERSHIPS) {
    const st = s.states[o]
    if (!st || !spriteOk(st.fill) || !spriteOk(st.outline) || typeof st.distanceColor !== 'string') return null
  }
  if (!spriteOk(s.glyphs.flag) || !spriteOk(s.glyphs.ball) || !spriteOk(s.arrow)) return null
  if (!(s.distanceSize > 0) || typeof s.distanceOffsetY !== 'number') return null
  return { ...s, carrier: carrierStyleOf(s.carrier) }
}

/** carrierStyleOf: the served carrier navpoint when it is whole, null otherwise. */
function carrierStyleOf(v: unknown): ObjectiveCarrierStyle | null {
  const c = v as ObjectiveCarrierStyle | null | undefined
  if (!c || !c.states || !c.glyphs || typeof c.offsetY !== 'number' || typeof c.offsetX !== 'number') return null
  if (typeof c.zOffset !== 'number' || typeof c.headClamp !== 'number') return null
  for (const o of OWNERSHIPS) {
    const st = c.states[o]
    if (!st || !spriteOk(st.fill) || !spriteOk(st.outline) || !spriteOk(st.ring)) return null
  }
  if (!spriteOk(c.glyphs.flag) || !spriteOk(c.glyphs.ball)) return null
  return c
}

/**
 * navpointLift: how far above its marker anchor the navpoint over object `kind` stands (u): the
 * object's `navpoint vertical offset` times the scale, plus the script's offset. 0 for a set built
 * before the anchors.
 */
export function navpointLift(style: ObjectiveNavpointStyle, kind: 'flag' | 'ball'): number {
  const o = style.objects?.[kind]
  if (!o) return 0
  return o.navpointOffset * (style.navpointOffsetScale ?? 0) + (o.scriptOffset ?? 0)
}

/** headClamped: an anchor height no more than `clamp` above the head marker's height (the exe's rule). */
export function headClamped(anchorY: number, headY: number | null, clamp: number): number {
  return headY === null ? anchorY : Math.min(anchorY, headY + clamp)
}

/** The objective anchors read out of the weapon library's index (schema 73). */
export interface ObjectiveAnchors {
  /** Per object model key, its first `chud_nav_point` in model space (GLB axes). */
  objects: Map<string, THREE.Vector3>
  /** The Spartan's `chud_nav_point` and `head` body markers (null without them). */
  chud: BodyMarker | null
  head: BodyMarker | null
}

/** parseObjectiveAnchors reads `navpoint_markers` and the two body markers; null for an older library. */
export function parseObjectiveAnchors(doc: unknown): ObjectiveAnchors | null {
  const d = doc as { navpoint_markers?: unknown } | null
  if (!d?.navpoint_markers || typeof d.navpoint_markers !== 'object') return null
  const objects = new Map<string, THREE.Vector3>()
  for (const [key, list] of Object.entries(d.navpoint_markers as Record<string, unknown>)) {
    const p = Array.isArray(list) ? (list[0] as unknown) : null
    if (Array.isArray(p) && p.length === 3 && p.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      objects.set(key, new THREE.Vector3(p[0] as number, p[1] as number, p[2] as number))
    }
  }
  const markers = parseHeldTables(doc)?.markers
  return { objects, chud: markers?.get('chud_nav_point')?.[0] ?? null, head: markers?.get('head')?.[0] ?? null }
}

/**
 * carrierAffiliationOf: the `objective_affiliation` the viewpoint sees on the carrier of a flag or
 * the ball (header): a flag's carrier by the carrier's side, the ball's neutral.
 */
export function carrierAffiliationOf(kind: 'flag' | 'ball', carrier: string, ofXuid: (xuid: string) => boolean | null): ObjectiveOwnership {
  return kind === 'flag' ? sideOf(ofXuid(carrier)) : 'neutral'
}

/** carrierImages: the carrier navpoint's images in z-order (lowest first): fill, outline, ring, glyph. */
export function carrierImages(c: ObjectiveCarrierStyle, own: ObjectiveOwnership, kind: 'flag' | 'ball'): ObjectiveSprite[] {
  const st = c.states[own]
  return [st.fill, st.outline, st.ring, c.glyphs[kind]].slice().sort((a, b) => a.z - b.z)
}

/** sideOf: an allegiance answer as an ownership state. */
export function sideOf(ally: boolean | null): ObjectiveOwnership {
  if (ally === null) return 'neutral'
  return ally ? 'friendly' : 'enemy'
}

/** The object a waypoint rides, as `objectiveOwnershipOf` reads it. */
export interface ObjectiveSubject {
  kind: 'flag' | 'ball'
  team: number | null
  carrier: string | null
}

/** objectiveOwnershipOf: the ownership state the viewpoint sees on a flag or the ball (header). */
export function objectiveOwnershipOf(o: ObjectiveSubject, ofTeam: (team: number) => boolean | null): ObjectiveOwnership {
  if (o.kind === 'flag') return o.team === null ? 'neutral' : sideOf(ofTeam(o.team))
  return 'neutral'
}

/**
 * objectiveImages: the waypoint's images for an ownership and an object, in z-order (lowest
 * first): the fill, the outline, the glyph.
 */
export function objectiveImages(style: ObjectiveNavpointStyle, own: ObjectiveOwnership, kind: 'flag' | 'ball'): ObjectiveSprite[] {
  const st = style.states[own]
  return [st.fill, st.outline, style.glyphs[kind]].slice().sort((a, b) => a.z - b.z)
}

/** objectiveImageFiles: every image file the style names (the load decodes each before ready). */
export function objectiveImageFiles(style: ObjectiveNavpointStyle): string[] {
  const files = new Set<string>([style.glyphs.flag.file, style.glyphs.ball.file, style.arrow.file])
  for (const o of OWNERSHIPS) {
    files.add(style.states[o].fill.file)
    files.add(style.states[o].outline.file)
  }
  const c = style.carrier
  if (c) {
    files.add(c.glyphs.flag.file)
    files.add(c.glyphs.ball.file)
    for (const o of OWNERSHIPS) {
      for (const s of [c.states[o].fill, c.states[o].outline, c.states[o].ring]) files.add(s.file)
    }
  }
  for (const g of Object.keys(style.zoneGlyphs ?? {})) {
    const s = zoneGlyphSprite(style, g)
    if (s) files.add(s.file)
  }
  for (const o of OWNERSHIPS) {
    const s = zoneMeterSprite(style, o)
    if (s) files.add(s.file)
  }
  return [...files].sort()
}
