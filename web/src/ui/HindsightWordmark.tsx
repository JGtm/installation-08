// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HindsightWordmark — the home screen's title mark: the stacked logo (the mark above the
 * wordmark, `assets/brand/logo-stacked.svg`) with the tagline as real text under it. The
 * logo's alt text carries the name. Layout lives in `broadcast.css` (`.bc-wordmark`).
 */

/** The stacked logo (1000 x 773.95, transparent ground, paths only). */
export const WORDMARK_IMAGE = '/hindsight-logo-stacked.svg'

export interface HindsightWordmarkProps {
  /** Extra class for the placement (outer width and margins), e.g. `bc-home-logo`. */
  className?: string
}

export function HindsightWordmark({ className }: HindsightWordmarkProps) {
  return (
    <div className={className ? `bc-wordmark ${className}` : 'bc-wordmark'}>
      <img className="bc-wordmark-logo" src={WORDMARK_IMAGE} alt="Hindsight" draggable={false} />
      <div className="bc-wordmark-rule" />
      <div className="bc-wordmark-tagline">
        REPLAY <span className="bc-wordmark-dot">·</span> ANALYSIS <span className="bc-wordmark-dot">·</span> SIMULATION
      </div>
    </div>
  )
}
