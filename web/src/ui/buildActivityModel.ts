// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * buildActivityModel — the header's build indicator: reads `GET /api/builds` (the server's active
 * build and its queue, labeled in plain words) and reduces it to what the header shows. The
 * reduction is pure (`buildActivityView`); `useBuildActivity` polls every 3 s while something
 * builds and every 10 s when idle, and not at all while the tab is hidden.
 */
import { serverUrl } from '@/lib/api/client'
import { useEffect, useState } from 'react'

/** One build: `matchId` is the stored match it is cancelled through (a map or a Forge layer). */
export interface BuildJob {
  key: string
  label: string
  matchId?: string
}

export interface BuildsBody {
  /** `step` is the label with the build's own count when it has one ("Weapons 84/190"). */
  active: (BuildJob & { elapsedMs?: number; step?: string }) | null
  queued: BuildJob[]
}

export interface BuildActivityView {
  /** "Vacancy Forge layer", or "Weapons 84/190" for a build that counts its items. */
  label: string
  /** How many builds wait behind it. */
  queued: number
  /** The tooltip: the active build, then the queue in order. */
  title: string
  jobs: BuildJob[]
}

export const BUILDS_ACTIVE_POLL_MS = 3000
export const BUILDS_IDLE_POLL_MS = 10000

/** buildActivityView: null when nothing builds (the indicator hides). */
export function buildActivityView(body: BuildsBody | null): BuildActivityView | null {
  if (!body?.active) return null
  const queue = body.queued ?? []
  const label = body.active.step || body.active.label
  const lines = [`Building: ${label}`, ...queue.map((q, i) => `${i + 1}. ${q.label}`)]
  if (queue.length) lines.splice(1, 0, 'Queued:')
  return { label, queued: queue.length, title: lines.join('\n'), jobs: [body.active, ...queue] }
}

/** fetchBuilds reads GET /api/builds; null when it cannot be read. */
async function fetchBuilds(signal: AbortSignal): Promise<BuildsBody | null> {
  try {
    const res = await fetch(serverUrl('/api/builds'), { signal })
    if (!res.ok) return null
    const body = (await res.json()) as BuildsBody
    return body && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}

/** useBuildActivity: the indicator's view, polled while the tab is visible. */
export function useBuildActivity(activeMs = BUILDS_ACTIVE_POLL_MS, idleMs = BUILDS_IDLE_POLL_MS): BuildActivityView | null {
  const [view, setView] = useState<BuildActivityView | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
    const tick = async () => {
      timer = undefined
      if (busy || hidden()) return
      busy = true
      const body = await fetchBuilds(controller.signal)
      busy = false
      if (controller.signal.aborted) return
      const next = buildActivityView(body)
      setView(next)
      if (!hidden()) timer = setTimeout(() => void tick(), next ? activeMs : idleMs)
    }
    const onVisibility = () => {
      if (hidden()) {
        if (timer) clearTimeout(timer)
        timer = undefined
      } else if (!timer && !busy) void tick()
    }
    document.addEventListener('visibilitychange', onVisibility)
    void tick()
    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [activeMs, idleMs])

  return view
}
