// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { scriptPovAt, type CameraScript, type PlayerPoint } from '../scene3d/cameraScript3d'

/** The key in force at script ms `scriptMs`: the last key with `t <= scriptMs` (before the first
 * key, the first key). */
function keyInForce(script: CameraScript, scriptMs: number): CameraScript['keys'][number] | null {
  const keys = script.keys
  if (keys.length === 0) return null
  let k = 0
  for (let i = 0; i < keys.length; i++) if (keys[i].t <= scriptMs) k = i
  return keys[k]
}

/**
 * scriptSubjectAt — the player a shot is about, for the export's top-left name:
 * - inside a POV segment: that segment's xuid;
 * - in a free stretch: the in-force key's `look` when it is player-relative (`look.at === 'player'`),
 *   its `look.xuid`; else null.
 */
export function scriptSubjectAt(script: CameraScript, scriptMs: number): string | null {
  const pov = scriptPovAt(script, scriptMs)
  if (pov) return pov.xuid
  const key = keyInForce(script, scriptMs)
  if (!key) return null
  const look = key.look
  return look.at === 'player' ? (look as PlayerPoint).xuid : null
}

export function scriptHudAt(script: CameraScript, scriptMs: number): { xuid: string; aim: boolean } | null {
  const pov = scriptPovAt(script, scriptMs)
  if (pov) return { xuid: pov.xuid, aim: pov.mode === 'fp' }
  const subject = scriptSubjectAt(script, scriptMs)
  if (subject !== null) return { xuid: subject, aim: false }
  const povs = script.povs ?? []
  const previous = povs.filter((p) => p.to <= scriptMs).reduce<(typeof povs)[number] | null>(
    (best, p) => !best || p.to > best.to ? p : best, null,
  )
  const next = povs.filter((p) => p.from > scriptMs).reduce<(typeof povs)[number] | null>(
    (best, p) => !best || p.from < best.from ? p : best, null,
  )
  const fallback = previous ?? next
  return fallback ? { xuid: fallback.xuid, aim: false } : null
}

export function scriptHudPlayers(script: CameraScript): { xuid: string; aim: boolean }[] {
  const players: { xuid: string; aim: boolean }[] = []
  for (const pov of script.povs ?? []) {
    for (const aim of [pov.mode === 'fp', false]) {
      if (!players.some((p) => p.xuid === pov.xuid && p.aim === aim)) players.push({ xuid: pov.xuid, aim })
    }
  }
  // Every player a free shot looks at also needs a HUD built (its top-left name).
  for (const key of script.keys) {
    const look = key.look
    if (look.at !== 'player') continue
    const xuid = (look as PlayerPoint).xuid
    if (!players.some((p) => p.xuid === xuid && p.aim === false)) players.push({ xuid, aim: false })
  }
  return players
}
