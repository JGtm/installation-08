// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * SaveStar — the match library's Favorites toggle (on each row and in the preview). The server
 * and API still call a favorite "saved"; only the words shown say Favorite. A real button
 * (Tab reaches it, Enter or Space toggles it) with `aria-pressed` and the `bc-icon-btn` tooltip.
 * Its clicks stop at the button, so starring a row never selects or opens it.
 */
import type { MouseEvent } from 'react'

import { StarIcon } from './PlayerTransportIcons'

export function saveStarTip(saved: boolean, stored: boolean): string {
  if (saved) return 'Favorite: kept when Halo’s history rolls over. Click to remove from favorites'
  return stored ? 'Add to favorites' : 'Add to favorites (downloads its film)'
}

export function SaveStar({
  saved,
  stored,
  onToggle,
  tipEnd,
  className,
}: {
  saved: boolean
  stored: boolean
  onToggle: () => void
  tipEnd?: boolean
  className?: string
}) {
  const stop = (e: MouseEvent) => e.stopPropagation()
  return (
    <button
      type="button"
      className={`bc-icon-btn bc-star${saved ? ' on' : ''}${tipEnd ? ' bc-tip-end' : ''}${className ? ` ${className}` : ''}`}
      aria-label={saved ? 'Remove from favorites' : 'Add to favorites'}
      aria-pressed={saved}
      data-tip={saveStarTip(saved, stored)}
      onMouseDown={stop}
      onDoubleClick={stop}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      <StarIcon filled={saved} />
    </button>
  )
}
