// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { useEffect, useState, type ReactNode } from 'react'
import { Plate } from '../ui/Plate'
import { LoadingCredit } from './LoadingCredit'
import { publishAppState } from '../lib/appState'
import { getSessionRenderer } from '../features/match-replay/scene3d/sessionRenderer3d'

type Step = {
  key: string
  label: string
  state: 'pending' | 'running' | 'done' | 'failed'
  progress: number
  /** How long it took, or has run, in seconds. */
  seconds?: number
  /** How long it takes on this PC, in seconds, as far as the steps behind it tell. */
  expected?: number
  /** What the running step is at ("Pieces 318/452"). */
  detail?: string
  /** Its files were there before this setup: it takes no time and no row. */
  skipped?: boolean
  error?: string
}
type Setup = {
  phase: 'running' | 'ready' | 'failed'
  steps: Step[]
  /** The part of setup's time that is behind it, 0 to 1. */
  overall: number
  /** The seconds to go. */
  left?: number
}
/** How long a setup poll may stay unanswered before the next tick starts another beside it. */
const POLL_HUNG_MS = 10_000
let warming: Promise<void> | undefined
async function warmup() {
  const start = performance.now()
  const started = await fetch('/api/setup/client-step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ started: true }) })
  if (!started.ok) throw new Error('Could not start warmup')
  let error = ''
  try {
    getSessionRenderer()
    await Promise.all(['/api/weapons', '/api/first-person/index.json', '/api/first-person/bras.json', '/api/spartan-pieces/index.json'].map(async (url) => {
      const response = await fetch(url, { credentials: 'include' })
      if (!response.ok) throw new Error(`Warmup: ${url} returned ${response.status}`)
      await response.arrayBuffer()
    }))
  } catch (e) { error = e instanceof Error ? e.message : String(e) }
  const response = await fetch('/api/setup/client-step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds: (performance.now() - start) / 1000, error }) })
  if (!response.ok) throw new Error('Could not report warmup')
}
/** shouldWarm: the warm-up is still to run and no other step is pending or running. */
export function shouldWarm(state: Setup): boolean {
  const warm = state.steps.find((s) => s.key === 'warmup')
  if (!warm || (warm.state !== 'pending' && warm.state !== 'running')) return false
  return state.steps.every((s) => s.key === 'warmup' || s.state === 'done' || s.state === 'failed')
}
function Bar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100)
  return <div className="bc-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><div className="bc-progress-fill" style={{ width: `${percent}%` }} /></div>
}
/** clockText is a time in the timeline's form, m:ss. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** leftText is the time to go: whole minutes, the last one in seconds by fives. */
export function leftText(seconds: number): string {
  return seconds > 55 ? `${Math.max(1, Math.round(seconds / 60))} min left` : `${Math.max(5, Math.ceil(seconds / 5) * 5)} s left`
}
/** stepTime is a row's time: what the step took or has run, or about what it will take. */
function stepTime(step: Step): string {
  if (step.state === 'failed') return 'failed'
  if (step.state === 'pending') return step.expected ? `~${clockText(Math.max(1, step.expected))}` : ''
  return clockText(Math.max(step.state === 'done' ? 1 : 0, step.seconds ?? 0))
}
/** currentStep is the step to name: the longest that runs, or the next one in line between two. */
export function currentStep(steps: Step[]): Step | undefined {
  const running = steps.filter((s) => s.state === 'running').sort((a, b) => (b.expected ?? 0) - (a.expected ?? 0))
  return running[0] ?? steps.find((s) => s.state === 'pending')
}
/**
 * SetupSteps: one row a step, its bar standing where the step falls in setup's time and as long as its
 * part of it, so the rows read as one timeline from the top left to the bottom right.
 */
function SetupSteps({ steps }: { steps: Step[] }) {
  const shown = steps.filter((s) => !s.skipped)
  const all = shown.reduce((sum, s) => sum + (s.expected ?? 0), 0) || 1
  let before = 0
  return <div className="bc-setup-steps">{shown.map((step) => {
    const left = before / all
    before += step.expected ?? 0
    return <div className={`bc-setup-row is-${step.state}`} key={step.key}>
      <span className="bc-setup-label">{step.label}</span>
      <div className="bc-setup-track">
        <div className="bc-setup-span" style={{ left: `${left * 100}%`, width: `${((step.expected ?? 0) / all) * 100}%` }}>
          <Bar value={step.progress} label={`${step.label} progress`} />
        </div>
      </div>
      <span className="bc-setup-time">{stepTime(step)}</span>
      {step.error && <div className="bc-firstrun-error" role="alert">{step.error}</div>}
    </div>
  })}</div>
}
export function SetupGate({ children }: { children: ReactNode }) {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [connectionError, setConnectionError] = useState('')
  const [bypass, setBypass] = useState(false)
  // Setup this load had work to do: when it ends, land on the match picker. A load that finds
  // setup already done keeps its URL (a reload on a match page stays on that match), and so does
  // a load opened on a match (`hindsight --match <id>`), which waits for setup on that match.
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (setup?.phase) publishAppState({ setup: setup.phase })
    if (setup?.phase === 'running') setWaited(true)
    if (setup?.phase === 'ready' && waited && !/^#\/matches\/[^/?]+/.test(window.location.hash)) window.location.hash = '/matches'
  }, [setup?.phase, waited])
  useEffect(() => {
    let mounted = true
    // One poll at a time: a tick that finds the last poll unanswered skips it, so slow answers
    // never pile requests up on the server's connections, unless that poll is older than
    // POLL_HUNG_MS (it may still land, but polling goes on).
    let inFlight: { at: number } | null = null
    async function poll() {
      if (inFlight && Date.now() - inFlight.at < POLL_HUNG_MS) return
      const mine = { at: Date.now() }
      inFlight = mine
      try {
        const response = await fetch('/api/setup/state', { cache: 'no-store' })
        if (!response.ok) throw new Error(`Setup unavailable (${response.status})`)
        const state: Setup = await response.json()
        if (!mounted) return
        setConnectionError(''); setSetup(state)
        // Warm-up starts once every other step has ended, done or failed: a failed optional step
        // (an announcer the install cannot voice) must not leave it pending behind Continue.
        if (shouldWarm(state)) {
          warming ??= warmup().finally(() => { warming = undefined })
          void warming.catch((e: unknown) => { if (mounted) setConnectionError(String(e)) })
        }
      } catch (e) { if (mounted) setConnectionError(e instanceof Error ? e.message : String(e)) }
      // Only the newest poll clears the mark: an older hung one landing late leaves it alone.
      finally { if (inFlight === mine) inFlight = null }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1000)
    return () => { mounted = false; window.clearInterval(timer) }
  }, [])
  // A failed step must never lock the app: Continue opens it anyway (the failed build retries on demand).
  if (setup?.phase === 'ready' || bypass) return <>{children}</>
  async function retry() {
    const response = await fetch('/api/setup/retry', { method: 'POST' })
    if (response.ok) setSetup(await response.json() as Setup)
    else setConnectionError(`Retry failed (${response.status})`)
  }
  const now = setup?.phase === 'running' ? currentStep(setup.steps) : undefined
  return <main className="bc-setup"><Plate eyebrow="Hindsight" title={setup?.phase === 'failed' ? 'Setup incomplete' : 'Getting ready'} as="h1">
    {now && <div className="bc-setup-now" data-testid="setup-now">
      <span>{now.label}{now.detail && <span className="bc-setup-detail"> · {now.detail}</span>}</span>
      {setup?.left !== undefined && <span className="bc-setup-left">{leftText(setup.left)}</span>}
    </div>}
    <Bar value={setup?.overall ?? 0} label="Overall setup" />
    {setup && <SetupSteps steps={setup.steps} />}
    {connectionError && <div role="alert">{connectionError}</div>}
    {setup?.phase === 'failed' && <div className="bc-setup-actions">
      <button type="button" className="bc-signin-btn" onClick={() => void retry()}>Retry</button>
      <button type="button" className="bc-signin-btn" onClick={() => setBypass(true)}>Continue</button>
    </div>}
  </Plate><LoadingCredit /></main>
}
