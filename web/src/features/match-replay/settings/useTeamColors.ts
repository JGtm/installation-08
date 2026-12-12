// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useTeamColors — the persisted preference for the two team colors (friendly and enemy), picked
 * from the game's own lists the way Halo's player settings pick them (`dispositionPalette.ts`:
 * the Disposition Colors catalog, 16 named entries a list, index 0 the default). An entry carries
 * one color per consumer; each consumer takes its own (`useReplayInks`: the HUD's, the effects'
 * fx, the outline's, the in-world one).
 *
 * Same storage pattern as `useReplay3dFov`: one key per side holding the entry's name, read under
 * try, validated on the way in (`localStorage` is open to anyone), and shared by key through the
 * subscription registry so the drawer and every reader move together in the same tab (the browser
 * `storage` event never fires for the tab that writes). A `#rrggbb` saved by the old free picker
 * is read as the nearest entry (OKLab, on the entry's HUD color) and saved back as that name, so
 * nobody's setting breaks.
 *
 * APPLYING THE PREFERENCE: the hook sets `--team-ally` / `--team-enemy` on
 * `document.documentElement` to the entries' HUD color (kill feed, text, tracker and bitmap are
 * the same color on every entry), so every CSS consumer (SVG HUD, Tailwind `tokenCssVar`, export)
 * follows a change at once, without a reload. While a host page has set its own colors
 * (`hostTeamColors.ts`, from the inks it passes to `mountScene`), the host owns both variables
 * and this hook does not write them.
 *
 * ONE COLOR PER TEAM (2026-12-09): the entries above are the user's Friendly/Enemy choice; what
 * every consumer draws is `shown`, the color of each slot's team under `teamColorRule.ts` (the
 * match screen publishes it to `observerColors.ts`), so following another player never recolors
 * a team.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  DISPOSITION_DEFAULT,
  dispositionEntry,
  isDispositionName,
  nearestDisposition,
  type Disposition,
  type DispositionEntry,
} from './dispositionPalette'
import { useHostTeamColors } from './hostTeamColors'
import { observerPair, useObserverState } from './observerColors'
import { persistPreference, readStoredString, resetPreference, subscribePreference, subscribeReset } from './replayPreferences'

export const TEAM_COLOR_KEYS: Readonly<Record<Disposition, string>> = {
  friendly: 'replay-team-color-ally',
  enemy: 'replay-team-color-enemy',
}

/** A color the old free picker saved: exactly what a native `<input type="color">` emits. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i

/**
 * teamChoiceOf: the entry name a stored value stands for in list `d`: the name itself, the
 * nearest entry for an old `#rrggbb`, null for anything else.
 */
export function teamChoiceOf(d: Disposition, raw: string): string | null {
  if (isDispositionName(raw)) return raw
  if (HEX_COLOR.test(raw)) return nearestDisposition(d, raw).name
  return null
}

function readChoice(d: Disposition): string {
  const raw = readStoredString(TEAM_COLOR_KEYS[d], DISPOSITION_DEFAULT[d], (v) => teamChoiceOf(d, v) !== null)
  return teamChoiceOf(d, raw) ?? DISPOSITION_DEFAULT[d]
}

function applyTeamColors(ally: DispositionEntry, enemy: DispositionEntry): void {
  const root = document.documentElement
  root.style.setProperty('--team-ally', ally.killFeed)
  root.style.setProperty('--team-enemy', enemy.killFeed)
}

export interface TeamColors {
  /** The friendly entry (its colors, one per consumer). */
  ally: DispositionEntry
  /** The enemy entry. */
  enemy: DispositionEntry
  /**
   * What the picture draws in each slot: while a match is shown, the color of the slot's TEAM (one
   * fixed color per team, `observerColors.ts` and `teamColorRule.ts`), else the two entries above.
   * The CSS variables follow this pair.
   */
  shown: { ally: DispositionEntry; enemy: DispositionEntry }
  /** setAlly / setEnemy take an entry name of the lists; anything else is ignored. */
  setAlly: (name: string) => void
  setEnemy: (name: string) => void
  /** reset: back to the player's Halo settings, else the game's defaults (index 0: light blue, light red). */
  reset: () => void
}

export function useTeamColors(): TeamColors {
  const [ally, setAllyState] = useState(() => readChoice('friendly'))
  const [enemy, setEnemyState] = useState(() => readChoice('enemy'))

  // An old picker's hex is saved back as its entry's name once, so it reads as a name from then on.
  useEffect(() => {
    for (const d of ['friendly', 'enemy'] as const) {
      try {
        const raw = localStorage.getItem(TEAM_COLOR_KEYS[d])
        if (raw !== null && HEX_COLOR.test(raw)) persistPreference(TEAM_COLOR_KEYS[d], readChoice(d))
      } catch {
        // storage blocked: the mapped entry still serves this session
      }
    }
  }, [])

  // The subscription makes the keys shareable: the drawer and every other reader of the colors
  // move together, in the same tab.
  useEffect(() => {
    const offAlly = subscribePreference(TEAM_COLOR_KEYS.friendly, (raw) => {
      const name = teamChoiceOf('friendly', raw)
      if (name) setAllyState(name)
    })
    const offEnemy = subscribePreference(TEAM_COLOR_KEYS.enemy, (raw) => {
      const name = teamChoiceOf('enemy', raw)
      if (name) setEnemyState(name)
    })
    return () => {
      offAlly()
      offEnemy()
    }
  }, [])

  const allyEntry = dispositionEntry('friendly', ally)
  const enemyEntry = dispositionEntry('enemy', enemy)
  const observer = useObserverState()
  const shown = useMemo(() => observerPair(allyEntry, enemyEntry, observer), [allyEntry, enemyEntry, observer])

  // The CSS variables are the single source of truth for every CSS consumer; setting them on
  // the root makes all of them follow, live. Every instance applies the same shown pair, unless a
  // host has set its own colors: the host's store writes them then, and a reader of this hook
  // still re-renders when they change.
  const host = useHostTeamColors()
  useEffect(() => {
    if (host === null) applyTeamColors(shown.ally, shown.enemy)
  }, [shown, host])

  const setAlly = useCallback((name: string) => {
    if (!isDispositionName(name)) return
    setAllyState(name)
    persistPreference(TEAM_COLOR_KEYS.friendly, name)
  }, [])

  const setEnemy = useCallback((name: string) => {
    if (!isDispositionName(name)) return
    setEnemyState(name)
    persistPreference(TEAM_COLOR_KEYS.enemy, name)
  }, [])

  // A reset forgets the user's choice: the player's Halo setting when there is one
  // (`resetPreference` announces it after the reset), else the game's default.
  useEffect(() => {
    const offAlly = subscribeReset(TEAM_COLOR_KEYS.friendly, () => setAllyState(DISPOSITION_DEFAULT.friendly))
    const offEnemy = subscribeReset(TEAM_COLOR_KEYS.enemy, () => setEnemyState(DISPOSITION_DEFAULT.enemy))
    return () => {
      offAlly()
      offEnemy()
    }
  }, [])

  const reset = useCallback(() => {
    resetPreference(TEAM_COLOR_KEYS.friendly)
    resetPreference(TEAM_COLOR_KEYS.enemy)
  }, [])

  return { ally: allyEntry, enemy: enemyEntry, shown, setAlly, setEnemy, reset }
}
