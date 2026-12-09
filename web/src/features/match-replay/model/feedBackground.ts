// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * feedBackground — the game's Event Feed Background settings and the plate they draw behind a
 * kill feed line (infinite-library docs/research/player-settings.md).
 *
 * CONFIRMED (exe registrars 0x1410c5650 and 0x1410c554c): `event_feed_background_mode` (id 0xae)
 * runs 0..2 with default 1, its option strings `event_feed_background_mode_none`, `_yours`,
 * `_all`; Jordan's screen shows value 1 as "Yours". `event_feed_background_opacity` (id 0xaf)
 * runs 0..100, default 50, shown in the menu as 0.0..1.0.
 *
 * CONFIRMED (`libtool cui 49050c80`, the kill feed screen `eventfeeddc`): each item's plate is the
 * vector polygon `#3defe80c`, shown while the item's `backgroundvisible` (fa2f7c24) is set, its
 * `prop_opacity` bound to the item's `backgroundopacity` (aa81b366), its fill picked by an item enum
 * (d39bd68c, unnamed): 1 -> cure #55624c75 argb(1, 0.447, 0.612, 0.745), 0 and 2 -> cure #b5660e21
 * argb(1, 0.247, 0.247, 0.247), both linear (cure b1241e79), and it wipes in (scale x 0 -> 1 over
 * 233..500 ms). The medal feed (c3e4d873) binds no background: the setting is the kill feed's.
 *
 * INFERRED: `backgroundopacity` = the setting / 100, `backgroundvisible` = the mode's rule (yours:
 * the followed player's own lines), and the gray fill on the followed player's kill line (Jordan's
 * capture `references/jordan/hud/medal-feed-game-killed-banner.png` shows a dark plate there, not
 * a blue one). Which lines take the blue fill (enum 1) is OPEN.
 */

import { vectorOpacityAbove } from './hudOpacity'

export type FeedBackgroundMode = 'none' | 'yours' | 'all'

/** The game's option order: setting value i is FEED_BACKGROUND_MODES[i]. */
export const FEED_BACKGROUND_MODES: readonly FeedBackgroundMode[] = ['none', 'yours', 'all']
export const FEED_BACKGROUND_MODE_DEFAULT: FeedBackgroundMode = 'yours'
export const FEED_BACKGROUND_MODE_KEY = 'replay-3d-feed-background-mode'

export const FEED_BACKGROUND_OPACITY_MIN = 0
export const FEED_BACKGROUND_OPACITY_MAX = 100
export const FEED_BACKGROUND_OPACITY_STEP = 5
export const FEED_BACKGROUND_OPACITY_DEFAULT = 50
export const FEED_BACKGROUND_OPACITY_KEY = 'replay-3d-feed-background-opacity'

/** The gray fill (cure #b5660e21), linear, as the 8-bit hex of its floats (`cuiInk` encodes it). */
export const FEED_PLATE_GRAY_LINEAR = '#3f3f3f'

/** isFeedBackgroundOpacity: a valid setting (0 to 100). */
export function isFeedBackgroundOpacity(value: number): boolean {
  return Number.isFinite(value) && value >= FEED_BACKGROUND_OPACITY_MIN && value <= FEED_BACKGROUND_OPACITY_MAX
}

/** feedPlateShown: whether a line has its plate under `mode` (`mine`: the followed player's own line). */
export function feedPlateShown(mode: FeedBackgroundMode, mine: boolean): boolean {
  return mode === 'all' || (mode === 'yours' && mine)
}

/**
 * feedPlateAlpha: the plate's opacity for the setting (0..100) and `h`, the HUD Opacity factor above
 * the HUD group's (`hudOpacityContext`, default 1). The kill feed screen's root #deec81e9 binds
 * `hudopacity` (CONFIRMED, `libtool cui 49050c80 -ink -hud-opacity=2`: running opacity 2 down to the
 * plate), so the plate's own opacity is multiplied by the factor; the plate is a vector polygon, its
 * alpha clamped to 1 (`vectorOpacityAbove`, INFERRED). At HUD Opacity 200 the default 0.5 plate is
 * opaque.
 */
export function feedPlateAlpha(setting: number, h = 1): number {
  return vectorOpacityAbove(Math.min(FEED_BACKGROUND_OPACITY_MAX, Math.max(FEED_BACKGROUND_OPACITY_MIN, setting)) / 100, h)
}
