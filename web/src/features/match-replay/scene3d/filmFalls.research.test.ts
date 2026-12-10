// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * filmFalls.research.test.ts — Research instrument, skipped unless IT3D_FALLS_DOC names a stored
 * match document (`<data>/matches/<id>/replay.json.gz`) and IT3D_FALLS_XUID a player. It prints that
 * player's jumps (`jumpFromAction`) and walk-off falls (`fallsOf`) between IT3D_FALLS_FROM and
 * IT3D_FALLS_TO seconds, and the foot sounds the track plays there (`footstepSoundEvents`' timing).
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { normalizeReplayDocument } from '@/lib/replay/replayNormalize'
import { footstepTimedEvents } from '../sound/footstepSound'
import { actionsBySlot, fallsOf, jumpFromAction } from './filmActions3d'
import { buildTracks3d } from './tracks3d'

const DOC = process.env.IT3D_FALLS_DOC
const XUID = process.env.IT3D_FALLS_XUID ?? ''
const FROM_S = Number(process.env.IT3D_FALLS_FROM ?? 0)
const TO_S = Number(process.env.IT3D_FALLS_TO ?? 1e9)

describe.skipIf(!DOC)('jumps and falls on a real film', () => {
  it('prints one player\'s air spans and foot sounds in a window', () => {
    const doc = normalizeReplayDocument(JSON.parse(gunzipSync(readFileSync(DOC!)).toString('utf8')) as ReplayDocument)
    const fi = doc.frameIntervalMs ?? 0
    const s = (f: number) => ((f * fi) / 1000).toFixed(3)
    const t3 = buildTracks3d(doc)
    console.log(`tracks of ${XUID}: ${doc.tracks.filter((t) => t.xuid === XUID).length} of ${doc.tracks.length}`)
    for (const track of doc.tracks) {
      if (track.xuid !== XUID) continue
      const starts = actionsBySlot(doc, 'jump').get(track.slot) ?? []
      const jumps = starts.map((f) => jumpFromAction(doc, t3, track.slot, f))
      const falls = fallsOf(doc, track.slot, jumps)
      const inWindow = (a: { t0: number; t1: number }) => a.t1 * fi >= FROM_S * 1000 && a.t0 * fi <= TO_S * 1000
      for (const j of jumps.filter(inWindow)) console.log(`jump ${s(j.t0)}-${s(j.t1)} (frames ${j.t0}-${j.t1})`)
      for (const f of falls.filter(inWindow)) console.log(`fall ${s(f.t0)}-${s(f.t1)} (frames ${f.t0}-${f.t1})`)
      const air = [...jumps.map((j) => ({ kind: 'jump', ...j })), ...falls.map((f) => ({ kind: 'fall', ...f }))]
      const stances = [...doc.stances.filter((x) => x.slot === track.slot), ...air]
      const timed = footstepTimedEvents({ points: track.points, stances, frameIntervalMs: fi, xuid: XUID, surface: 'default' })
      console.log(timed.filter((e) => e.timeMs >= FROM_S * 1000 && e.timeMs <= TO_S * 1000).map((e) => `${(e.timeMs / 1000).toFixed(2)} ${e.action}`).join(' | '))
    }
  })
})
