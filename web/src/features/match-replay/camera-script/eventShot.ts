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
import type { CameraKey, CameraScript, ScriptVec3 } from '../scene3d/cameraScript3d'
import type { EventShot } from '../scene3d/cameraScriptStore'
import { insertKey, type KeyOpResult } from './cameraScriptModel'

/** The sweep starts this long before the event (document ms) and ends this long after it. */
export const EVENT_SHOT_LEAD_MS = 1500
export const EVENT_SHOT_TAIL_MS = 1500

/** eventShotKeys: the shot's three keys, in time order. */
export function eventShotKeys(shot: EventShot, script: CameraScript): CameraKey[] {
  const times = [shot.eventMs - EVENT_SHOT_LEAD_MS, shot.eventMs, shot.eventMs + EVENT_SHOT_TAIL_MS]
  const cut = script.keys.some((k) => k.t < times[0])
  return shot.positions.map((p, i): CameraKey => {
    const o = shot.object
    const key: CameraKey =
      o === null
        ? { t: times[i], pos: { at: 'world', point: p }, look: { at: 'world', point: shot.center } }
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
export function applyEventShot(script: CameraScript, shot: EventShot): KeyOpResult {
  if (script.clock) return { ok: false, error: 'An event shot needs a script without a clock (its keys are on the film time)' }
  let out = script
  for (const key of eventShotKeys(shot, script)) {
    const res = insertKey(out, key)
    if (!res.ok) return res
    out = res.script
  }
  return { ok: true, script: out }
}
