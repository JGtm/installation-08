// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * weaponHudMismatch.sweep.test.ts — measures, on one real stored match, every shot whose HUD-held
 * weapon at the shot's own frame disagrees with the weapon the shot itself names, and every shot
 * fired while `sprintAt` reads the life as sprinting.
 *
 * GATED: runs only when `IT3D_HUD_MISMATCH_DATA` names a directory holding `replay.json` or
 * `replay.json.gz` (read-only, never in CI). It calls the real `weaponInHand` and `sprintAt`.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { frameToMs, isAliveAt, trackWindow } from '@/lib/replay/replayLogic'
import { normalizeReplayDocument, type ReplayDocumentReady } from '@/lib/replay/replayNormalize'

import { weaponInHand } from './weaponInHand'
import { sprintAt } from './aimHud'

const DATA = process.env.IT3D_HUD_MISMATCH_DATA ?? ''
const GZ = path.join(DATA, 'replay.json.gz')
const PLAIN = path.join(DATA, 'replay.json')
const ENABLED = DATA !== '' && (existsSync(GZ) || existsSync(PLAIN))

function familyOf(w: string): string {
  const m = /^0x([0-9a-f]{8})/i.exec(w)
  return m ? `0x${m[1].toUpperCase()}` : w.toUpperCase()
}

function loadDoc(): ReplayDocumentReady {
  const raw = existsSync(GZ)
    ? (JSON.parse(gunzipSync(readFileSync(GZ)).toString('utf8')) as ReplayDocument)
    : (JSON.parse(readFileSync(PLAIN, 'utf8')) as ReplayDocument)
  return normalizeReplayDocument(raw)
}

interface MismatchCase {
  xuid: string
  slot: number
  frame: number
  held: string | null
  fired: string
  lastChangeFrame: number | null
  sinceStartMs: number
  sinceChangeMs: number
  otherCarried: boolean
}

describe.skipIf(!ENABLED)('weapon/HUD mismatch sweep', () => {
  it('counts A (held != fired) and B (sprinting at shot) over every shot', () => {
    const doc = loadDoc()
    const shots = doc.shots.filter((s) => s.v == null && s.w)
    let total = 0
    const mismatches: MismatchCase[] = []
    let sprintingShots = 0
    const sprintCases: { xuid: string; slot: number; frame: number; ageMs: number }[] = []

    for (const s of shots) {
      total++
      const slot = s.slot
      const frame = s.t
      const track = doc.tracks.find((t) => t.slot === slot && isAliveAt(t, frame))
      if (!track) continue
      const { start } = trackWindow(track)
      const fired = familyOf(s.w!)
      const held = weaponInHand(doc, slot, frame)
      const heldId = held ? familyOf(held.id) : null

      if (heldId !== fired) {
        const changesInLife = doc.weaponChanges
          .filter((c) => c.slot === slot && c.t <= frame && c.t >= start)
          .sort((a, b) => b.t - a.t)
        const lastChange = changesInLife[0]?.t ?? null
        // Was the fired weapon ever recorded as carried by this life (a weaponChange naming it,
        // taken or swapped-in, not a drop) before the shot?
        const otherCarried = doc.weaponChanges.some(
          (c) => c.slot === slot && c.t >= start && c.t <= frame && c.kind !== 'dropped' && c.w && familyOf(`0x${c.w}`) === fired,
        )
        mismatches.push({
          xuid: track.xuid ?? '',
          slot,
          frame,
          held: heldId,
          fired,
          lastChangeFrame: lastChange,
          sinceStartMs: frameToMs(frame, doc) - frameToMs(start, doc),
          sinceChangeMs: lastChange != null ? frameToMs(frame, doc) - frameToMs(lastChange, doc) : -1,
          otherCarried,
        })
      }

      if (track.xuid) {
        const sprint = sprintAt(doc, track.xuid, frame)
        if (sprint?.on) {
          sprintingShots++
          sprintCases.push({ xuid: track.xuid, slot, frame, ageMs: sprint.ageMs })
        }
      }
    }

    // --- counts ---
    console.log(`\nTOTAL shots: ${total}`)
    console.log(`A (held != fired): ${mismatches.length}`)
    console.log(`B (sprinting at shot frame): ${sprintingShots}`)

    // --- breakdown by weapon pair (held -> fired), top 15 ---
    const byPair = new Map<string, number>()
    for (const m of mismatches) {
      const key = `${m.held ?? 'null'} -> ${m.fired}`
      byPair.set(key, (byPair.get(key) ?? 0) + 1)
    }
    console.log('\n--- top 15 held->fired pairs ---')
    for (const [k, c] of [...byPair.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`${k}: ${c}`)

    // --- breakdown: other-carried (missed/late swap) vs never-carried (missed pickup) ---
    const otherCarried = mismatches.filter((m) => m.otherCarried).length
    console.log(`\nmismatches where fired weapon WAS carried earlier in the life (missed/late swap): ${otherCarried}`)
    console.log(`mismatches where fired weapon was NEVER recorded as carried (missed pickup): ${mismatches.length - otherCarried}`)

    // --- breakdown by time since life start (bucketed) ---
    const bucket = (ms: number) => (ms < 1000 ? '<1s' : ms < 5000 ? '1-5s' : ms < 15000 ? '5-15s' : '>=15s')
    const byStart = new Map<string, number>()
    for (const m of mismatches) byStart.set(bucket(m.sinceStartMs), (byStart.get(bucket(m.sinceStartMs)) ?? 0) + 1)
    console.log('\n--- by time since life start ---')
    for (const [k, c] of byStart) console.log(`${k}: ${c}`)

    // --- breakdown by time since last weapon change ---
    const byChange = new Map<string, number>()
    for (const m of mismatches) {
      const k = m.lastChangeFrame == null ? 'no change in life' : bucket(m.sinceChangeMs)
      byChange.set(k, (byChange.get(k) ?? 0) + 1)
    }
    console.log('\n--- by time since last weapon change ---')
    for (const [k, c] of byChange) console.log(`${k}: ${c}`)

    console.log('\n--- first 20 mismatch cases ---')
    for (const m of mismatches.slice(0, 20)) console.log(JSON.stringify(m))

    // --- B breakdown: how long into the sprint stance each shot fires ---
    const byAge = new Map<string, number>()
    for (const c of sprintCases) byAge.set(bucket(c.ageMs), (byAge.get(bucket(c.ageMs)) ?? 0) + 1)
    console.log('\n--- B: sprinting shots, by age since sprint stance began ---')
    for (const [k, c] of byAge) console.log(`${k}: ${c}`)
    console.log('\n--- first 20 sprinting-shot cases ---')
    for (const c of sprintCases.slice(0, 20)) console.log(JSON.stringify(c))

    expect(total).toBeGreaterThan(0)
  }, 120000)
})
