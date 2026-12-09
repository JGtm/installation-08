// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplayOverlays — the switches for what is drawn over the 3D picture that the drawer had no
 * switch for: the corner minimap (also the `N` key, `useMinimap3d`), the HUD's score bar and its
 * kill feed. Persisted per browser (`usePersistedFlag`, shared by key, so the drawer and the
 * picture move together), all on by default as the game shows them. A broadcast over its own
 * graphics turns the ones it covers off (Jordan, 2026-12-02: "need to be able to turn off the
 * scoreboard and the mini map").
 */
import { MINIMAP_KEY } from '../ui/useMinimap3d'
import { usePersistedFlag } from './useReplaySettings'

export const SCORE_BAR_KEY = 'replay-3d-score-bar'
export const KILL_FEED_KEY = 'replay-3d-kill-feed'

export function useScoreBarShown(): boolean {
  return usePersistedFlag(SCORE_BAR_KEY, true)[0]
}

export function useKillFeedShown(): boolean {
  return usePersistedFlag(KILL_FEED_KEY, true)[0]
}

export interface ReplayOverlays {
  minimap: boolean
  scoreBar: boolean
  killFeed: boolean
  toggleMinimap: () => void
  toggleScoreBar: () => void
  toggleKillFeed: () => void
}

export function useReplayOverlays(): ReplayOverlays {
  const [minimap, toggleMinimap] = usePersistedFlag(MINIMAP_KEY, true)
  const [scoreBar, toggleScoreBar] = usePersistedFlag(SCORE_BAR_KEY, true)
  const [killFeed, toggleKillFeed] = usePersistedFlag(KILL_FEED_KEY, true)
  return { minimap, scoreBar, killFeed, toggleMinimap, toggleScoreBar, toggleKillFeed }
}
