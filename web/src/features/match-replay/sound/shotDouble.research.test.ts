// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shotDouble.research.test.ts — Research instrument, skipped unless IT3D_SHOT_DOC names a match's
 * replay document (`.json` as `/api/matches/<id>/replay` serves it, or `.json.gz`) and
 * IT3D_SHOT_MANIFEST the extracted `footsteps.json` (IT3D_SHOT_VEHICLES, optional, the extracted
 * `vehiclesounds.json`). It builds the weapon part of the sound track the way `useSoundTimeline`
 * does (the shot loop, the bursts, `withGameShots`, the burst tails) with IT3D_SHOT_FOLLOWED (a
 * gamertag) as the followed player, and lists, per weapon, every pair of one shooter's sound events
 * whose posts share a take closer than 60 ms (a shot that sounds twice on top of itself), with the
 * paths that posted them. IT3D_SHOT_DUMP=<ms> lists every weapon post within 100 ms of that moment.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { normalizeReplayDocument } from '@/lib/replay/replayNormalize'
import type { AnnouncerTrackInput } from './announcerSound'
import { fireBurstSoundEvents } from './fireBurstSound'
import type { FootstepManifest } from './footstepManifest'
import { withGameShots, withGameShotTails } from './gameShotSound'
import { buildSoundTimeline, shotSoundStem, SOUND_CATEGORIES_DEFAULT } from './replaySound'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { shotSoundEventsLive } from './shotSoundLive'

const DOC = process.env.IT3D_SHOT_DOC
const MANIFEST = process.env.IT3D_SHOT_MANIFEST
const VEHICLES = process.env.IT3D_SHOT_VEHICLES
const FOLLOWED = process.env.IT3D_SHOT_FOLLOWED ?? ''

/** A track event with where it came from: its origin event's id, path, shooter slot and weapon. */
type Tagged = ReplaySoundEvent & { __id?: number; __path?: string; __shot?: number; __slot?: number; __key?: string }

describe.skipIf(!DOC || !MANIFEST)('doubled shot posts on a real film', () => {
  it('lists every pair of one shooter\'s same-take posts under 60 ms, per weapon', () => {
    const raw = readFileSync(DOC!)
    const text = DOC!.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8')
    const doc = normalizeReplayDocument(JSON.parse(text) as ReplayDocument)
    const manifest = JSON.parse(readFileSync(MANIFEST!, 'utf8')) as FootstepManifest
    const vehicles = VEHICLES ? (JSON.parse(readFileSync(VEHICLES, 'utf8')) as FootstepManifest) : null
    const roster = (doc as unknown as { roster?: { xuid: string; name: string }[] }).roster ?? []
    const followed = roster.find((r) => r.name === FOLLOWED)?.xuid ?? null
    const slotXuid = new Map(doc.tracks.map((t) => [t.slot, t.xuid]))
    const nameOfSlot = (slot: number | undefined) => {
      const x = slot === undefined ? undefined : slotXuid.get(slot)
      return roster.find((r) => r.xuid === x)?.name ?? x ?? '?'
    }
    const keyOf = (w: string | undefined) => (w ? (doc.weaponLabels?.[w]?.key ?? w) : '?')
    let nextId = 0
    // The shot loop's events, each tagged with its shot.
    const run = shotSoundEventsLive(null, doc, followed)
    const shotIndex = new Map<ReplaySoundEvent, number>()
    run.perShot.forEach((e, i) => e && shotIndex.set(e, i))
    const sorted: Tagged[] = run.sorted.map((e) => {
      const i = shotIndex.get(e)!
      return { ...e, __id: nextId++, __path: 'shot', __shot: i, __slot: doc.shots[i].slot, __key: keyOf(doc.shots[i].w) }
    })
    // The bursts' events, one burst at a time so each carries its shooter (the same producer the
    // whole build calls, `fireBurstSoundEvents`); the whole build's own burst events are left out.
    const bursts: Tagged[] = []
    for (const b of doc.bursts) {
      for (const e of fireBurstSoundEvents({ ...doc, bursts: [b] }, (w) => shotSoundStem(doc, { w }), followed)) {
        bursts.push({ ...e, __id: nextId++, __path: e.tail ? 'burst-tail' : e.holdMs !== undefined ? 'burst-held' : 'burst', __slot: b.slot, __key: keyOf(b.w) })
      }
    }
    const announcer = { followed } as unknown as AnnouncerTrackInput
    const categories = { ...SOUND_CATEGORIES_DEFAULT, announcer: false }
    const whole = buildSoundTimeline(doc, [], categories, undefined, null, announcer, { sorted }) as Tagged[]
    const fromBursts = new Set(doc.bursts.length > 0 ? fireBurstSoundEvents(doc, (w) => shotSoundStem(doc, { w }), followed).map((e) => `${e.ms}|${e.stem}|${e.tail ?? ''}|${e.holdMs ?? ''}`) : [])
    const track = [...whole.filter((e) => e.__path !== undefined || !fromBursts.has(`${e.ms}|${e.stem}|${e.tail ?? ''}|${e.holdMs ?? ''}`)), ...bursts].sort((a, b) => a.ms - b.ms)
    let posts = withGameShots(track, manifest) as Tagged[]
    if (vehicles?.shots) posts = withGameShots(posts, vehicles) as Tagged[]
    const tails = { ...manifest.shotsTail, ...vehicles?.shotsTail }
    posts = withGameShotTails(posts, { ...manifest, shotsTail: tails }) as Tagged[]
    const shotPosts = posts.filter((e) => e.__path !== undefined)
    process.stderr.write(`followed ${FOLLOWED} = ${followed}; shots ${doc.shots.length}, bursts ${doc.bursts.length}, shot-loop events ${run.sorted.length}, burst events ${bursts.length}, weapon posts ${shotPosts.length}\n`)

    // The film's own records: per weapon, how many of one shooter's records fall within 60 ms of
    // the group's first (a pull group), and the gaps inside them (ms).
    const recMs = (i: number) => doc.shots[i].t * (doc.frameIntervalMs ?? 0) + (doc.shots[i].o ?? 0)
    const bySlot = new Map<string, number[]>()
    doc.shots.forEach((s, i) => {
      const k = `${slotXuid.get(s.slot)}|${keyOf(s.w)}`
      bySlot.set(k, [...(bySlot.get(k) ?? []), i])
    })
    const groups = new Map<string, Map<number, number>>()
    const gaps = new Map<string, number[]>()
    for (const [k, idx] of bySlot) {
      const key = k.split('|')[1]
      idx.sort((a, b) => recMs(a) - recMs(b))
      const hist = groups.get(key) ?? new Map<number, number>()
      groups.set(key, hist)
      for (let i = 0; i < idx.length; ) {
        let j = i
        while (j + 1 < idx.length && recMs(idx[j + 1]) - recMs(idx[i]) < 60) {
          gaps.set(key, [...(gaps.get(key) ?? []), recMs(idx[j + 1]) - recMs(idx[j])])
          j++
        }
        hist.set(j - i + 1, (hist.get(j - i + 1) ?? 0) + 1)
        i = j + 1
      }
    }

    const dumpAt = Number(process.env.IT3D_SHOT_DUMP ?? NaN)
    if (Number.isFinite(dumpAt)) {
      for (const e of shotPosts) {
        if (Math.abs(e.ms - dumpAt) > 100) continue
        process.stderr.write(
          `post ${e.ms.toFixed(0)} ${e.__path}#${e.__shot ?? ''} ${nameOfSlot(e.__slot)} ${e.__key} stem=${e.stem} takes=${(e.variants ?? [e.stem]).length} gain=${e.gainDb?.toFixed(1)} bus=${e.bus ?? ''} own=${!e.at} stai=${e.stai?.join(',') ?? ''} cut=${e.cutMs?.toFixed(0) ?? ''} hold=${e.holdMs?.toFixed(0) ?? ''}\n`,
        )
      }
    }

    // One shooter's two sound events whose posts share a take, under 60 ms apart (one line per
    // pair of events, however many layers they share), and one event's own posts that share one.
    const takes = (e: ReplaySoundEvent) => new Set(e.variants ?? [e.stem])
    const seen = new Set<string>()
    const lines = new Map<string, string[]>()
    const perKey = new Map<string, Map<string, number>>()
    const add = (key: string, cls: string, line: string) => {
      const m = perKey.get(key) ?? new Map<string, number>()
      perKey.set(key, m)
      m.set(cls, (m.get(cls) ?? 0) + 1)
      lines.set(key, [...(lines.get(key) ?? []), line])
    }
    const where = (e: Tagged) => (e.__shot !== undefined ? `${e.__path}#${e.__shot}@f${doc.shots[e.__shot].t}o${doc.shots[e.__shot].o ?? 0}` : `${e.__path}@${e.ms.toFixed(0)}`)
    for (let i = 0; i < shotPosts.length; i++) {
      const a = shotPosts[i]
      const ta = takes(a)
      for (let j = i + 1; j < shotPosts.length && shotPosts[j].ms - a.ms < 60; j++) {
        const b = shotPosts[j]
        if (a.__slot === undefined || b.__slot === undefined || slotXuid.get(a.__slot) !== slotXuid.get(b.__slot)) continue
        if (![...takes(b)].some((t) => ta.has(t))) continue
        const pair = a.__id! < b.__id! ? `${a.__id}|${b.__id}` : `${b.__id}|${a.__id}`
        if (seen.has(pair)) continue
        seen.add(pair)
        const cls = a.__id === b.__id ? 'one-event-layers' : `${a.__path}+${b.__path}${!a.at || !b.at ? ' own' : ''}`
        add(a.__key ?? '?', cls, `${(a.ms / 1000).toFixed(3)}s +${(b.ms - a.ms).toFixed(0)}ms ${nameOfSlot(a.__slot)} ${a.__key} ${where(a)} | ${b.__key} ${where(b)} [${cls}] stem=${a.stem}`)
      }
    }
    const events = new Map<string, number>()
    for (const e of track as Tagged[]) if (e.__key) events.set(e.__key, (events.get(e.__key) ?? 0) + 1)
    const keys = new Set([...groups.keys(), ...events.keys()])
    for (const key of [...keys].sort()) {
      const hist = groups.get(key)
      const g = (gaps.get(key) ?? []).sort((a, b) => a - b)
      const pairs = perKey.get(key)
      process.stderr.write(
        `${key}: records ${[...(bySlot.entries())].filter(([k]) => k.endsWith(`|${key}`)).reduce((s, [, v]) => s + v.length, 0)}, sound events ${events.get(key) ?? 0}, record groups <60ms ${hist ? [...hist].sort((a, b) => a[0] - b[0]).map(([n, c]) => `${n}x${c}`).join(' ') : '-'}${g.length ? ` gaps ${g[0].toFixed(0)}..${g[g.length - 1].toFixed(0)}` : ''}; doubled ${pairs ? [...pairs].map(([c, n]) => `${c}=${n}`).join(' ') : 0}\n`,
      )
      for (const l of (lines.get(key) ?? []).slice(0, Number(process.env.IT3D_SHOT_LINES ?? 4))) process.stderr.write(`    ${l}\n`)
    }
  })
})
