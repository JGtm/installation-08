// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * eventShot — A SHOT FROM AN EVENT: the orbit camera on a framed event (the event finder) turned
 * into three camera-script keys, a sweep around the event from EVENT_SHOT_LEAD_MS before it to
 * EVENT_SHOT_TAIL_MS after it. The scene measures the sweep (`EventShot`: the camera's three places,
 * each kept in front of walls); this module writes the keys.
 *
 * Its own shot: the first key is a cut when the script has a key before it, so the shot does not
 * blend in from the previous one. The keys ride the film object the orbit turns around (offsets in
 * game axes, looking at it): a player through player points (from their feet, looking at their
 * body), any other object (a grenade's flight, the Oddball, a vehicle) through object points. On a
 * still place they are pinned to the world, looking at it.
 *
 * Pure: no React, no three.js.
 */
import type { CameraKey, CameraScript, SceneObject, ScriptVec3 } from '../scene3d/cameraScript3d'
import type { EventShot } from '../scene3d/cameraScriptStore'
import { insertKey, type KeyOpResult } from './cameraScriptModel'

/** The sweep starts this long before the event (document ms) and ends this long after it. */
export const EVENT_SHOT_LEAD_MS = 1500
export const EVENT_SHOT_TAIL_MS = 1500

/**
 * "Shot from event" (the panel's one-click short shot) gives the sweep more room: it starts this
 * long before the event and ends this long after it, a 6 s clip.
 */
export const EVENT_CLIP_LEAD_MS = 3000
export const EVENT_CLIP_TAIL_MS = 3000
/** "Shot from event" looks this far either side of the playhead for a kill or a medal (document ms). */
export const EVENT_CLIP_SEARCH_MS = 15000
/** The ledger kinds "Shot from event" turns into a shot. */
export const EVENT_CLIP_KINDS: ReadonlySet<string> = new Set(['kill', 'medal'])

/** The lead and tail of a sweep (document ms). */
export interface SweepTiming {
  leadMs: number
  tailMs: number
  /**
   * The ridden player dies at the event (a kill's victim): their body is gone after it and they
   * respawn elsewhere, so the keys from the event on are pinned to the world (`eventShotKeys`).
   */
  endsLife?: boolean
}

/**
 * nearestClipEvent: the kill or medal nearest to the playhead `ms` that has a place on the map
 * (`pos`); on a tie the earlier one. Null when none is in the list.
 */
export function nearestClipEvent<E extends { kind: string; ms: number; pos?: unknown }>(events: readonly E[], ms: number): E | null {
  let best: E | null = null
  for (const e of events) {
    if (!EVENT_CLIP_KINDS.has(e.kind) || e.pos === undefined || e.pos === null) continue
    if (best === null || Math.abs(e.ms - ms) < Math.abs(best.ms - ms)) best = e
  }
  return best
}

/**
 * clipObjectOf: the player a kill or medal shot rides, as the event finder frames it
 * (`eventFinder.objectOf`): a kill's victim, a medal's earner. Undefined with no player.
 */
export function clipObjectOf(e: { kind: string; actor?: { xuid?: string }; target?: { xuid?: string } }): SceneObject | undefined {
  const p = e.kind === 'kill' ? e.target : e.actor
  return p?.xuid ? { kind: 'player', xuid: p.xuid } : undefined
}

/** A name for an event's shot: "kill-1m41", "medal-1m41". */
export function clipNameOf(kind: string, ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const s = total % 60
  return `${kind}-${Math.floor(total / 60)}m${s < 10 ? '0' : ''}${s}`
}

/**
 * eventShotKeys: the shot's three keys, in time order.
 *
 * When the ridden player dies at the event (`timing.endsLife`), no key from the event on follows
 * them: the event key and the tail key both hold the camera's place at the event, pinned to the
 * world and looking at the death spot (the orbit's center). The event key is pinned too, because a
 * player anchor resolves at the time being drawn, so after the kill it would chase the respawn.
 */
export function eventShotKeys(
  shot: EventShot,
  script: CameraScript,
  timing: SweepTiming = { leadMs: EVENT_SHOT_LEAD_MS, tailMs: EVENT_SHOT_TAIL_MS },
): CameraKey[] {
  const times = [Math.max(0, shot.eventMs - timing.leadMs), shot.eventMs, shot.eventMs + timing.tailMs]
  const cut = script.keys.some((k) => k.t < times[0])
  const diesAt = timing.endsLife === true && shot.object?.kind === 'player'
  return shot.positions.map((p, i): CameraKey => {
    const o = shot.object
    const held = diesAt && i > 0 ? shot.positions[1] : null
    const key: CameraKey =
      held !== null || o === null
        ? { t: times[i], pos: { at: 'world', point: [...(held ?? p)] }, look: { at: 'world', point: [...shot.center] } }
        : o.kind === 'player'
          ? {
              t: times[i],
              pos: { at: 'player', xuid: o.xuid, offset: offsetFrom(p, shot.center, shot.bodyCenter) },
              look: { at: 'player', xuid: o.xuid },
            }
          : { t: times[i], pos: { at: 'object', object: o, offset: offsetFrom(p, shot.center, 0) }, look: { at: 'object', object: o } }
    if (i === 0 && cut) key.ease = 'cut'
    return key
  })
}

/** offsetFrom: a camera place as an offset from an object's reference point, `lift` below its center (a player's feet). */
function offsetFrom(p: ScriptVec3, center: ScriptVec3, lift: number): ScriptVec3 {
  return [p[0] - center[0], p[1] - center[1], p[2] - center[2] + lift]
}

/** applyEventShot inserts the shot's keys into the script; the first refusal is returned and the script left as it was. */
export function applyEventShot(script: CameraScript, shot: EventShot, timing?: SweepTiming): KeyOpResult {
  if (script.clock) return { ok: false, error: 'An event shot needs a script without a clock (its keys are on the film time)' }
  let out = script
  for (const key of eventShotKeys(shot, script, timing)) {
    const res = insertKey(out, key)
    if (!res.ok) return res
    out = res.script
  }
  return { ok: true, script: out }
}
