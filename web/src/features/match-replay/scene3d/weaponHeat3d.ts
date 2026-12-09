// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import type { WeaponSwitch } from './firstPersonActions3d'
import type { ReloadEpisode } from './firstPersonReload3d'

export interface WeaponHeatRules {
  heatPerShot: number
  barrels?: number[]
  recoveryThreshold: number
  overheatedThreshold: number
  lossPerSecond: number
  overheatedLossPerSecond: number
  ventingTime: number
  ventingExitHeat: number
  warningThreshold: number
  illumination: number
}

type Event = { time: number; kind: 'shot' | 'start' | 'end' }
type State = { time: number; heat: number; ventEnd: number; film: boolean }
const clamp = (v: number) => Math.max(0, Math.min(1, v))

// INFERRED: the zero heat-loss curve IDs mean linear cooling. The decoded 0.02/s
// Stalker rate is unusually slow and needs comparison with game footage.
function advance(s: State, t: number, r: WeaponHeatRules): State {
  let { time, heat, ventEnd, film } = s
  if (film) return { time: t, heat, ventEnd, film }
  if (ventEnd > time) {
    const end = Math.min(t, ventEnd)
    heat = clamp(heat - (end - time) * r.overheatedLossPerSecond)
    time = end
    if (time >= ventEnd) { heat = clamp(r.ventingExitHeat); ventEnd = -Infinity }
  }
  heat = clamp(heat - (t - time) * r.lossPerSecond)
  return { time: t, heat, ventEnd, film }
}

/** Deterministic event-prefix cache; frame values may move backward on a seek. */
export class WeaponHeatSimulation {
  private events: Event[] = []
  private states: State[] = [{ time: 0, heat: 0, ventEnd: -Infinity, film: false }]
  private readonly rules: WeaponHeatRules
  constructor(rules: WeaponHeatRules, shots: ArrayLike<number>, reloads: readonly ReloadEpisode[], switches: ArrayLike<WeaponSwitch>, weapon: string, fps: number, vent: { enter: number; loop: number; exit: number }) {
    this.rules = rules
    // INFERRED: heat persists and cools while holstered; switches attribute each event to the held weapon.
    const held = (frame: number) => {
      let key = switches.length ? switches[0].before : weapon
      for (let i = 0; i < switches.length && switches[i].frame <= frame; i++) key = switches[i].after
      return key?.toLowerCase() === weapon.toLowerCase()
    }
    for (let i = 0; i < shots.length; i++) if (held(shots[i])) this.events.push({ time: shots[i] / fps, kind: 'shot' })
    for (const ep of reloads) {
      if (!ep.stages.length || !held(ep.stages[0].t)) continue
      const start = ep.stages[0].t / fps
      // INFERRED: the visible vent's enter/loop/exit span defines the film override's end.
      const end = Math.max(ep.stages[ep.stages.length - 1].t / fps, start + vent.enter + vent.loop) + vent.exit
      this.events.push({ time: start, kind: 'start' }, { time: end, kind: 'end' })
    }
    this.events.sort((a, b) => a.time - b.time || ({ shot: 0, start: 1, end: 2 }[a.kind] - { shot: 0, start: 1, end: 2 }[b.kind]))
  }
  at(time: number): number {
    let lo = 0, hi = this.events.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.events[mid].time <= time) lo = mid + 1; else hi = mid }
    while (this.states.length <= lo) {
      const e = this.events[this.states.length - 1]
      const s = advance(this.states[this.states.length - 1], e.time, this.rules)
      if (e.kind === 'start') { s.film = true; s.heat = Math.max(s.heat, clamp(this.rules.overheatedThreshold)); s.ventEnd = -Infinity }
      else if (e.kind === 'end') { s.film = false; s.heat = clamp(this.rules.ventingExitHeat); s.ventEnd = -Infinity }
      else if (!s.film && s.ventEnd <= e.time) {
        s.heat = clamp(s.heat + this.rules.heatPerShot)
        if (this.rules.overheatedThreshold > 0 && s.heat >= this.rules.overheatedThreshold) {
          s.ventEnd = e.time + this.rules.ventingTime
          if (s.ventEnd <= e.time) { s.heat = clamp(this.rules.ventingExitHeat); s.ventEnd = -Infinity }
        }
      }
      this.states.push(s)
    }
    return advance(this.states[lo], Math.max(0, time), this.rules).heat
  }
}
