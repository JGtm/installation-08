// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hostTeamColors: the two team colors a HOST page imposes on the scene (`mountScene`), taken from
 * the inks it passes (`inks.teamOf(isAlly).killFeed`, the color `useTeamColors` writes for the
 * viewer's own choice).
 *
 * The 3D world already reads the host's inks. The HUD (score bar, enemy reticle, objective
 * navpoints, exported HUD) reads the CSS variables `--team-ally` / `--team-enemy`, which
 * `useTeamColors` writes from the viewer's stored preference. While a host has set its colors,
 * this store is the only writer of those two variables and `useTeamColors` leaves them alone, so
 * the world and the HUD show the same two colors. Cleared (null), the variables are removed from
 * the root and `useTeamColors` writes them again.
 */
import { useSyncExternalStore } from 'react'

export interface HostTeamColors {
  /** The ally side's color, a CSS color (`#rrggbb`). */
  ally: string
  /** The enemy side's color. */
  enemy: string
}

let state: HostTeamColors | null = null
const listeners = new Set<() => void>()

function writeRoot(colors: HostTeamColors | null): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (colors) {
    root.style.setProperty('--team-ally', colors.ally)
    root.style.setProperty('--team-enemy', colors.enemy)
  } else {
    root.style.removeProperty('--team-ally')
    root.style.removeProperty('--team-enemy')
  }
}

/**
 * setHostTeamColors: the host's two colors, written on the document root at once; null hands the
 * variables back to the viewer's preference. Readers re-render only when a color changes.
 */
export function setHostTeamColors(next: HostTeamColors | null): void {
  if (next === state || (next && state && next.ally === state.ally && next.enemy === state.enemy)) return
  state = next ? { ally: next.ally, enemy: next.enemy } : null
  writeRoot(state)
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
const snapshot = () => state

/** getHostTeamColors: the host's colors, null when no host has set any. */
export const getHostTeamColors = snapshot

/** useHostTeamColors: the host's colors, re-rendering on change. */
export function useHostTeamColors(): HostTeamColors | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
