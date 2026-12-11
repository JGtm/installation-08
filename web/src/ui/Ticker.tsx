// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Ticker — the status line along the bottom of every broadcast page: free-form status
 * items in the center (server state, "N matches downloaded", the coatings notice) and the
 * key hints for the current page on the right (e.g. ["Up/Down", "Move"], ["Enter", "Select"]).
 * The left third stays empty: the loading screens' author corner sits there.
 */
import type { ReactNode } from 'react'

export interface TickerProps {
  /** The status items, left to right. */
  items?: ReactNode[]
  /** The key hints, right-aligned: [key, label] pairs. */
  keys?: [string, string][]
  /** A page's own control in the left corner (the match library's Import film); with it, the
   *  status items follow it from the left instead of the center. */
  lead?: ReactNode
}

export function Ticker({ items, keys, lead }: TickerProps) {
  return (
    <div className={'bc-ticker' + (lead ? ' bc-ticker-lead' : '')}>
      {lead ? <span className="bc-ticker-leadslot">{lead}</span> : null}
      <span className="bc-ticker-items">{items}</span>
      {keys && keys.length > 0 ? (
        <span className="bc-keys">
          {keys.map(([key, label]) => (
            <span key={label}>
              <span className="bc-key">{key}</span>
              {label}
            </span>
          ))}
        </span>
      ) : null}
    </div>
  )
}

/** A status dot: green when good, red for a failed state (e.g. the server is down). */
export function TickerDot({ bad = false }: { bad?: boolean }) {
  return <span className={'bc-dot' + (bad ? ' bad' : '')} aria-hidden="true" />
}
