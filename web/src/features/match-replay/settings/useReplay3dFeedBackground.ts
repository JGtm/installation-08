// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useReplay3dFeedBackground — the game's Event Feed Background Mode and Opacity for the kill feed
 * (`model/feedBackground`), persisted and shared by key like the HUD Opacity setting: the drawer
 * writes them, the feed (and the export, through `readFeedBackground`) follows.
 */
import { useCallback, useEffect, useState } from 'react'

import {
  FEED_BACKGROUND_MODE_DEFAULT,
  FEED_BACKGROUND_MODE_KEY,
  FEED_BACKGROUND_MODES,
  FEED_BACKGROUND_OPACITY_DEFAULT,
  FEED_BACKGROUND_OPACITY_KEY,
  isFeedBackgroundOpacity,
  type FeedBackgroundMode,
} from '../model/feedBackground'
import { persistPreference, readStoredChoice, readStoredNumber, subscribePreference } from './replayPreferences'

export interface FeedBackground {
  mode: FeedBackgroundMode
  opacity: number
}

/** readFeedBackground: the current settings, for readers outside React (the video export). */
export function readFeedBackground(): FeedBackground {
  return {
    mode: readStoredChoice(FEED_BACKGROUND_MODE_KEY, FEED_BACKGROUND_MODE_DEFAULT, FEED_BACKGROUND_MODES),
    opacity: readStoredNumber(FEED_BACKGROUND_OPACITY_KEY, FEED_BACKGROUND_OPACITY_DEFAULT, isFeedBackgroundOpacity),
  }
}

export interface Replay3dFeedBackground extends FeedBackground {
  setMode: (mode: FeedBackgroundMode) => void
  setOpacity: (value: number) => void
}

export function useReplay3dFeedBackground(): Replay3dFeedBackground {
  const [state, setState] = useState(readFeedBackground)
  useEffect(() => {
    const offMode = subscribePreference(FEED_BACKGROUND_MODE_KEY, (raw) => {
      if ((FEED_BACKGROUND_MODES as readonly string[]).includes(raw)) setState((s) => ({ ...s, mode: raw as FeedBackgroundMode }))
    })
    const offOpacity = subscribePreference(FEED_BACKGROUND_OPACITY_KEY, (raw) => {
      const value = Number(raw)
      if (isFeedBackgroundOpacity(value)) setState((s) => ({ ...s, opacity: value }))
    })
    return () => {
      offMode()
      offOpacity()
    }
  }, [])
  const setMode = useCallback((mode: FeedBackgroundMode) => {
    if (!FEED_BACKGROUND_MODES.includes(mode)) return
    setState((s) => ({ ...s, mode }))
    persistPreference(FEED_BACKGROUND_MODE_KEY, mode)
  }, [])
  const setOpacity = useCallback((next: number) => {
    const value = Math.round(next)
    if (!isFeedBackgroundOpacity(value)) return
    setState((s) => ({ ...s, opacity: value }))
    persistPreference(FEED_BACKGROUND_OPACITY_KEY, String(value))
  }, [])
  return { ...state, setMode, setOpacity }
}
