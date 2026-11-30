// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * playerVisibility3d.ts — WHO THE SCENE SHOWS: the host's "solo" and "hide" lists, in ONE place.
 *
 * The host (`SceneHost.solo`, `hidden`) names players by xuid. Every layer that draws content
 * which belongs to a player asks this module, and nothing else, whether to draw it:
 *
 *  - `xuidShown(filter, xuid)` for content named by xuid (a body, a name tag, a kill's victim);
 *  - `slotShown(ctx, slot, frame)` for content named by biped slot (a shot, a grenade, a grapple,
 *    a held weapon's effects): the slot is resolved to its player at that frame.
 *
 * The rules:
 *  - `hidden` hides its players; `solo`, when it names anyone, hides every other player. A player
 *    in both is hidden. An empty `solo` is no solo.
 *  - What belongs to no player (a pad, a ground weapon, an objective on the floor, a vehicle
 *    nobody drives, an event with no author) is always shown. A bot belongs to a player that has
 *    no xuid: a solo hides it, a hide list cannot name it.
 *  - Content that names several players (a kill: killer and victim) is shown when every one of
 *    them is shown: a line drawn between a shown and a hidden player would give the hidden one
 *    away.
 *  - The module knows nothing of presence: a player who has not left is shown, frozen or not, as
 *    far as the lists go. Whether a frozen player is still on the roster is the host's rule.
 *
 * Pure: no three.js, no DOM.
 */
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

/** The host's lists, as sets (built once per change by `playerFilterOf`). */
export interface PlayerFilter3d {
  /** True when any list is set: `false` is the fast path of the standalone app. */
  readonly active: boolean
  /** The only players shown; null: no solo. */
  readonly solo: ReadonlySet<string> | null
  readonly hidden: ReadonlySet<string>
  /** The players drawn with the stronger outline. */
  readonly highlighted: ReadonlySet<string>
}

/** No list: every player is shown, none highlighted. */
export const NO_PLAYER_FILTER: PlayerFilter3d = { active: false, solo: null, hidden: new Set(), highlighted: new Set() }

/** playerFilterOf builds the filter of the host's lists; an absent or empty list is no list. */
export function playerFilterOf(lists: { solo?: readonly string[]; hidden?: readonly string[]; highlighted?: readonly string[] }): PlayerFilter3d {
  const solo = lists.solo && lists.solo.length > 0 ? new Set(lists.solo) : null
  const hidden = new Set(lists.hidden ?? [])
  const highlighted = new Set(lists.highlighted ?? [])
  if (!solo && hidden.size === 0 && highlighted.size === 0) return NO_PLAYER_FILTER
  return { active: solo !== null || hidden.size > 0, solo, hidden, highlighted }
}

/** True when the filter hides or isolates someone (highlighting alone hides nothing). */
export function filterHides(filter: PlayerFilter3d | undefined): filter is PlayerFilter3d {
  return filter !== undefined && filter.active
}

/** xuidShown: is the player `xuid` drawn? An absent xuid names no player: shown. */
export function xuidShown(filter: PlayerFilter3d | undefined, xuid: string | null | undefined): boolean {
  if (!filterHides(filter) || !xuid) return true
  if (filter.hidden.has(xuid)) return false
  return filter.solo === null || filter.solo.has(xuid)
}

/** xuidHighlighted: is the player `xuid` drawn with the stronger outline? */
export function xuidHighlighted(filter: PlayerFilter3d | undefined, xuid: string | null | undefined): boolean {
  return !!filter && !!xuid && filter.highlighted.has(xuid)
}

/** Every life published for a slot: who lived it (null: a bot) and when. */
interface SlotLife {
  xuid: string | null
  start: number
  end: number
}

const LIVES = new WeakMap<object, Map<number, SlotLife[]>>()

function livesBySlot(doc: Pick<ReplayDocumentReady, 'tracks'>): Map<number, SlotLife[]> {
  let by = LIVES.get(doc.tracks)
  if (by) return by
  by = new Map()
  for (const tr of doc.tracks) {
    const first = tr.points[0]?.t ?? 0
    const last = tr.points[tr.points.length - 1]?.t ?? first
    const list = by.get(tr.slot) ?? []
    list.push({ xuid: tr.xuid || null, start: tr.startFrame ?? first, end: tr.endFrame ?? last })
    by.set(tr.slot, list)
  }
  LIVES.set(doc.tracks, by)
  return by
}

/**
 * slotOwnerAt: the player of biped `slot` at `frame`. `undefined`: no such slot in the film (no
 * player). `null`: a bot. A slot serves one life at a time, so the life covering the frame
 * answers; between two lives, the nearest one.
 */
export function slotOwnerAt(doc: Pick<ReplayDocumentReady, 'tracks'>, slot: number, frame: number): string | null | undefined {
  const lives = livesBySlot(doc).get(slot)
  if (!lives) return undefined
  let best = lives[0]
  let gap = Infinity
  for (const l of lives) {
    const d = frame < l.start ? l.start - frame : frame > l.end ? frame - l.end : 0
    if (d < gap) {
      gap = d
      best = l
    }
  }
  return best.xuid
}

/** What `slotShown` reads of a layer's context. */
export interface VisibilityContext {
  readonly doc: Pick<ReplayDocumentReady, 'tracks'>
  inputs(): { readonly players?: PlayerFilter3d }
}

/** slotShown: is the player of biped `slot` at `frame` drawn? An unknown slot (or -1) names no player: shown. */
export function slotShown(ctx: VisibilityContext, slot: number | null | undefined, frame: number): boolean {
  const filter = ctx.inputs().players
  if (!filterHides(filter) || slot === null || slot === undefined || slot < 0) return true
  const owner = slotOwnerAt(ctx.doc, slot, frame)
  if (owner === undefined) return true
  if (owner === null) return filter.solo === null
  return xuidShown(filter, owner)
}

/** xuidShownIn: `xuidShown` for a layer's context. */
export function xuidShownIn(ctx: Pick<VisibilityContext, 'inputs'>, xuid: string | null | undefined): boolean {
  return xuidShown(ctx.inputs().players, xuid)
}
