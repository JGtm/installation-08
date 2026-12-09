// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HindsightWordmark — the placeholder title mark until the new art lands: the ring-and-spire
 * top of the old Installation 08 wordmark image, cropped by CSS (no image edit), with the
 * name and the tagline as real text under it. The image is decorative (`alt=""`); the name is
 * the text. Layout and the crop fraction live in `broadcast.css` (`.bc-wordmark`,
 * `--bc-wordmark-ring-height`).
 */

/** The image the ring is cropped from (2172 x 724, transparent background). */
export const WORDMARK_IMAGE = '/installation-08-wordmark.png'

export interface HindsightWordmarkProps {
  /** Extra class for the placement (outer width and margins), e.g. `bc-home-logo`. */
  className?: string
}

export function HindsightWordmark({ className }: HindsightWordmarkProps) {
  return (
    <div className={className ? `bc-wordmark ${className}` : 'bc-wordmark'}>
      <div className="bc-wordmark-ring">
        <img src={WORDMARK_IMAGE} alt="" draggable={false} />
      </div>
      <div className="bc-wordmark-name">HINDSIGHT</div>
      <div className="bc-wordmark-rule" />
      <div className="bc-wordmark-tagline">
        REPLAY <span className="bc-wordmark-dot">·</span> ANALYSIS <span className="bc-wordmark-dot">·</span> SIMULATION
      </div>
    </div>
  )
}
