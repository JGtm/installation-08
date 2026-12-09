// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footage-compare-range.mjs — the YUV range of the game video footage-compare decodes it from.
 *
 * Earlier this decided from the MEDIAN of per-frame signalstats YMIN/YMAX. On the user's game
 * captures (h264 yuv420p, no color_range tag) that read "full" (YMIN median 5, YMAX median 255),
 * but the videos are limited range: almost no pixels sit below 16 (0.007%) or above 240 (0.015%),
 * with a clear white clip at 235; the extreme 0 and 255 values the median picked up are codec
 * overshoot on a handful of pixels, not a real population outside the limited window. That wrong
 * decision lifted every game frame's blacks and skewed a day of comparisons.
 *
 * This module decides from the DISTRIBUTION instead: the fraction of sampled luma pixels below 16
 * and above 235. An explicit color_range tag (ffprobe stream color_range pc/tv) still wins over
 * detection. Without a tag, tiny fractions on both sides (just overshoot) mean limited; a real
 * share of pixels outside the window means full; anything between the two thresholds is kept as
 * limited (the safer default, since wrongly assuming full stretches blacks) but flagged with
 * `warning: true` so the caller can print a loud warning and point at `--video-range`.
 */

// The YUV range a color_range tag names: pc is full, tv is limited. Anything else (unknown,
// unspecified, absent) is no tag: the luma distribution decides.
const TAG_RANGE = { pc: 'full', tv: 'limited' }

// Fraction of sampled luma pixels outside the limited (tv) window, 16..235, that is still just
// codec overshoot on a handful of pixels: at or below this on BOTH sides, the footage is limited.
export const LIMITED_MAX_FRACTION = 0.001 // 0.1%

// Fraction of sampled luma pixels outside 16..235 that is a real population, not overshoot: full
// range. Above this on EITHER side, the footage is full.
export const FULL_MIN_FRACTION = 0.01 // 1%

/**
 * The video's YUV range, 'full' | 'limited', and where the decision came from. `tag` is ffprobe's
 * stream color_range; `belowFrac`/`aboveFrac` are the fraction of sampled luma pixels below 16 and
 * above 235 over the sampled frames. A pc/tv tag wins over the distribution. Without one: both
 * fractions tiny (<= LIMITED_MAX_FRACTION) is limited; either fraction large (> FULL_MIN_FRACTION)
 * is full; in between is kept as limited but marked `warning: true` — the distribution did not
 * clearly discriminate, so the caller should print the fractions and point at --video-range.
 * Missing fractions (an unreadable video) fall back to limited, no warning.
 */
export function videoRange({ tag, belowFrac, aboveFrac } = {}) {
  if (TAG_RANGE[tag]) return { range: TAG_RANGE[tag], source: 'tag', tag, belowFrac, aboveFrac, warning: false }
  const haveStats = Number.isFinite(belowFrac) && Number.isFinite(aboveFrac)
  if (!haveStats) return { range: 'limited', source: 'stats', tag: tag ?? 'unknown', belowFrac, aboveFrac, warning: false }
  if (belowFrac <= LIMITED_MAX_FRACTION && aboveFrac <= LIMITED_MAX_FRACTION) {
    return { range: 'limited', source: 'stats', tag: tag ?? 'unknown', belowFrac, aboveFrac, warning: false }
  }
  if (belowFrac > FULL_MIN_FRACTION || aboveFrac > FULL_MIN_FRACTION) {
    return { range: 'full', source: 'stats', tag: tag ?? 'unknown', belowFrac, aboveFrac, warning: false }
  }
  return { range: 'limited', source: 'stats', tag: tag ?? 'unknown', belowFrac, aboveFrac, warning: true }
}

/**
 * The scale filter for a game-frame decode: the detected range in, full out. `flags` carries the
 * existing scale flags (raw-pixel decodes use `flags=area`; the PNG extract has none).
 */
export function gameScale(w, h, range, flags = 'flags=area') {
  return `scale=${w}:${h}${flags ? `:${flags}` : ''}:in_range=${range}:out_range=full`
}
