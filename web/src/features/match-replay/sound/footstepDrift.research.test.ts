// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footstepDrift.research.test.ts — Research instrument, skipped unless IT3D_FOOTSTEP_DOC names a
 * stored match document (`<data>/matches/<id>/replay.json.gz`). It measures, on a real film, how
 * far the footstep sounds sit from the body's foot plants (`lifePhase3d` + `footstepPhase`): the
 * fixed time cadence the sounds used before 2026-12-09 (half the authored loop per gait, first step
 * a quarter interval after a start), against the plants the steps now sound at.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { normalizeReplayDocument } from '@/lib/replay/replayNormalize'
import { footstepSoundEvents, footstepTimedEvents } from './footstepSound'
import type { FootstepManifest } from './footstepManifest'

const DOC = process.env.IT3D_FOOTSTEP_DOC

/** The cadence before 2026-12-09: a fixed interval per gait (ms), restarted after every stop. */
const OLD_INTERVAL: Record<string, number> = { run: 366.67, walk: 433.33, sprint: 283.33, shuffle: 466.67 }

describe.skipIf(!DOC)('footstep drift on a real film', () => {
  it('measures the old cadence against the body\'s foot plants', () => {
    const doc = normalizeReplayDocument(JSON.parse(gunzipSync(readFileSync(DOC!)).toString('utf8')) as ReplayDocument)
    const frameMs = doc.frameIntervalMs ?? 0
    let oldN = 0
    let newN = 0
    const offs: number[] = []
    let sumRatio = 0
    let ratioN = 0
    for (const track of doc.tracks) {
      const key = track.xuid || (track.bot ? `bot:${track.bot}` : '')
      if (!key) continue
      // The plants: the steps on the track's own phase clock (`defaultClock`: aim along the travel,
      // so the forward strides). Their stretches (gaps under 0.6 s) and gaits are where the old
      // cadence ran too.
      const steps = footstepTimedEvents({ points: track.points, stances: doc.stances.filter((s) => s.slot === track.slot), frameIntervalMs: frameMs, xuid: key, surface: 'default' }).filter((e) => e.kind === 'step')
      let i = 0
      while (i < steps.length) {
        let j = i
        while (j + 1 < steps.length && steps[j + 1].timeMs - steps[j].timeMs < 600) j++
        const start = steps[i].timeMs
        const end = steps[j].timeMs
        // The old cadence over the stretch, from a quarter interval after its start.
        let t = start - 0.75 * OLD_INTERVAL[steps[i].action]
        const olds: number[] = []
        for (let k = i; t <= end; ) {
          while (k < j && steps[k + 1].timeMs <= t) k++
          olds.push(t)
          t += OLD_INTERVAL[steps[k].action]
        }
        const news = steps.slice(i, j + 1).map((e) => e.timeMs)
        oldN += olds.length
        newN += news.length
        if (news.length > 0) for (const o of olds) offs.push(Math.min(...news.map((m) => Math.abs(m - o))))
        if (j > i) {
          sumRatio += olds.length / (j - i + 1)
          ratioN++
        }
        i = j + 1
      }
    }
    // The whole build's time on this film (every track's phase clock from the body's lives).
    const take = { takes: [{ file: 'x.ogg', media: 1, durationMs: 1 }] }
    const manifest: FootstepManifest = { version: 3, feet: { default: { walk: take, run: take, sprint: take, shuffle: take } }, movement: {} }
    const began = performance.now()
    const built = footstepSoundEvents(manifest, doc, 'default', null).length
    process.stderr.write(`whole build: ${built} events in ${(performance.now() - began).toFixed(0)} ms\n`)
    offs.sort((a, b) => a - b)
    const q = (p: number) => offs[Math.floor(p * (offs.length - 1))]?.toFixed(0)
    process.stderr.write(`old cadence steps ${oldN}, plant steps ${newN} (${((oldN / newN - 1) * 100).toFixed(1)}%), mean old/new per stretch ${(sumRatio / ratioN).toFixed(3)}\n`)
    process.stderr.write(`old step to nearest plant (ms): median ${q(0.5)}, p75 ${q(0.75)}, p90 ${q(0.9)}, over 80 ms: ${((offs.filter((o) => o > 80).length / offs.length) * 100).toFixed(1)}%\n`)
  })
})
