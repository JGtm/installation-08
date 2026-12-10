// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shotDouble.research.test.ts — Research instrument, skipped unless IT3D_SHOT_DOC names a match's
 * replay document (`.json` as `/api/matches/<id>/replay` serves it, or `.json.gz`) and
 * IT3D_SHOT_MANIFEST the extracted `footsteps.json`. It builds the weapon part of the sound track
 * the way `useSoundTimeline` does (the shot loop, the bursts, `withGameShots`, the burst tails) with
 * IT3D_SHOT_FOLLOWED (a gamertag) as the followed player, and lists every pair of posts of the same
 * media (a take in common) closer than 60 ms: a shot that sounds twice on top of itself.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { normalizeReplayDocument } from '@/lib/replay/replayNormalize'
import type { FootstepManifest } from './footstepManifest'
import { withGameShots, withGameShotTails } from './gameShotSound'
import { buildSoundTimeline, SOUND_CATEGORIES_DEFAULT } from './replaySound'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { shotSoundEventsLive } from './shotSoundLive'
import type { AnnouncerTrackInput } from './announcerSound'

const DOC = process.env.IT3D_SHOT_DOC
const MANIFEST = process.env.IT3D_SHOT_MANIFEST
const FOLLOWED = process.env.IT3D_SHOT_FOLLOWED ?? ''

type Tagged = ReplaySoundEvent & { __path?: string; __shot?: number }

describe.skipIf(!DOC || !MANIFEST)('doubled shot posts on a real film', () => {
  it('lists every pair of same-media posts under 60 ms', () => {
    const raw = readFileSync(DOC!)
    const text = DOC!.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8')
    const doc = normalizeReplayDocument(JSON.parse(text) as ReplayDocument)
    const manifest = JSON.parse(readFileSync(MANIFEST!, 'utf8')) as FootstepManifest
    const roster = (doc as unknown as { roster?: { xuid: string; name: string }[] }).roster ?? []
    const nameOf = (xuid: string | undefined) => roster.find((r) => r.xuid === xuid)?.name ?? xuid ?? '?'
    const followed = roster.find((r) => r.name === FOLLOWED)?.xuid ?? null
    const slotXuid = new Map(doc.tracks.map((t) => [t.slot, t.xuid]))
    // The shot loop's events, each tagged with its shot's index.
    const run = shotSoundEventsLive(null, doc, followed)
    const shotIndex = new Map<ReplaySoundEvent, number>()
    run.perShot.forEach((e, i) => e && shotIndex.set(e, i))
    const sorted: Tagged[] = run.sorted.map((e) => ({ ...e, __path: 'shot', __shot: shotIndex.get(e) }))
    const announcer = { followed } as unknown as AnnouncerTrackInput
    const categories = { ...SOUND_CATEGORIES_DEFAULT, announcer: false }
    const track = buildSoundTimeline(doc, [], categories, undefined, null, announcer, { sorted }) as Tagged[]
    for (const e of track) e.__path ??= e.tail ? 'burst-tail' : e.holdMs !== undefined ? 'burst-held' : 'other'
    let posts = withGameShots(track, manifest) as Tagged[]
    posts = withGameShotTails(posts, manifest) as Tagged[]
    const shotPosts = posts.filter((e) => e.__path !== 'other')
    process.stderr.write(`followed ${FOLLOWED} = ${followed}; shots ${doc.shots.length}, bursts ${doc.bursts.length}, shot-loop events ${run.sorted.length}, weapon posts ${shotPosts.length}\n`)
    // The film's own records: per weapon, how many of one shooter's records fall within 60 ms of
    // the group's first (a pull group), and the gaps inside them (ms).
    const groups = new Map<string, Map<number, number>>()
    const gaps = new Map<string, number[]>()
    const bySlot = new Map<string, number[]>()
    doc.shots.forEach((s, i) => {
      const k = `${slotXuid.get(s.slot)}|${s.w}`
      bySlot.set(k, [...(bySlot.get(k) ?? []), i])
    })
    const recMs = (i: number) => doc.shots[i].t * (doc.frameIntervalMs ?? 0) + (doc.shots[i].o ?? 0)
    for (const [k, idx] of bySlot) {
      const key = doc.weaponLabels?.[k.split('|')[1]]?.key ?? k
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
    for (const [key, hist] of groups) {
      const g = (gaps.get(key) ?? []).sort((a, b) => a - b)
      process.stderr.write(`records ${key}: group sizes ${[...hist].sort((a, b) => a[0] - b[0]).map(([n, c]) => `${n}x${c}`).join(' ')}; in-group gaps ms ${g.length ? `${g[0].toFixed(0)}..${g[g.length - 1].toFixed(0)} median ${g[Math.floor(g.length / 2)].toFixed(0)}` : '-'}\n`)
    }
    // IT3D_SHOT_DUMP=<ms>: every weapon post within 100 ms of that moment, as it will play.
    const dumpAt = Number(process.env.IT3D_SHOT_DUMP ?? NaN)
    if (Number.isFinite(dumpAt)) {
      for (const e of shotPosts) {
        if (Math.abs(e.ms - dumpAt) > 100) continue
        const s = e.__shot !== undefined ? doc.shots[e.__shot] : undefined
        process.stderr.write(
          `post ${e.ms.toFixed(0)} ${e.__path}#${e.__shot ?? ''} ${s ? nameOf(slotXuid.get(s.slot)) : ''} stem=${e.stem} takes=${(e.variants ?? [e.stem]).length} gain=${e.gainDb?.toFixed(1)} bus=${e.bus ?? ''} own=${!e.at} stai=${e.stai?.join(',') ?? ''} cut=${e.cutMs ?? ''}\n`,
        )
      }
    }
    const takes = (e: ReplaySoundEvent) => new Set(e.variants ?? [e.stem])
    const pairs: string[] = []
    const counts = new Map<string, number>()
    const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1)
    let samePostShot = 0
    for (let i = 0; i < shotPosts.length; i++) {
      const a = shotPosts[i]
      const ta = takes(a)
      for (let j = i + 1; j < shotPosts.length && shotPosts[j].ms - a.ms < 60; j++) {
        const b = shotPosts[j]
        if (![...takes(b)].some((t) => ta.has(t))) continue
        const sa = a.__shot !== undefined ? doc.shots[a.__shot] : undefined
        const sb = b.__shot !== undefined ? doc.shots[b.__shot] : undefined
        const same = a.__shot !== undefined && a.__shot === b.__shot
        if (same) samePostShot++
        const shooter = sa && sb && slotXuid.get(sa.slot) === slotXuid.get(sb.slot) ? 'same-shooter' : 'two-shooters'
        const fixed = !a.variants && !b.variants ? 'one-take' : 'drawn-take'
        const own = !a.at || !b.at ? 'own' : 'world'
        const kind = `${shooter} ${fixed} ${own} ${a.stai || b.stai ? 'stai' : 'layer'}`
        bump(kind)
        if (process.env.IT3D_SHOT_ONLY && !kind.includes(process.env.IT3D_SHOT_ONLY)) continue
        const who = (s: typeof sa) => (s ? `${nameOf(slotXuid.get(s.slot))}/${doc.weaponLabels?.[s.w ?? '']?.key ?? s.w}@f${s.t}o${s.o ?? ''}` : '-')
        pairs.push(
          `${(a.ms / 1000).toFixed(3)}s +${(b.ms - a.ms).toFixed(0)}ms ${a.__path}#${a.__shot ?? ''} ${who(sa)} | ${b.__path}#${b.__shot ?? ''} ${who(sb)} ${same ? 'SAME-SHOT' : ''} own=${!a.at}/${!b.at} stem=${a.stem}${a.stai ? ' stai' : ''}/${b.stem}${b.stai ? ' stai' : ''}`,
        )
      }
    }
    process.stderr.write(`same-media pairs under 60 ms: ${[...counts.values()].reduce((s, n) => s + n, 0)} (within one shot's own layers: ${samePostShot})\n`)
    for (const [k, n] of [...counts].sort()) process.stderr.write(`  ${k}: ${n}\n`)
    for (const p of pairs.slice(0, 80)) process.stderr.write(p + '\n')
  })
})
