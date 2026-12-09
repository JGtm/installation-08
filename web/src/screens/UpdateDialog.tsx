// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * UpdateDialog — what the top bar's "Update available" opens: the new version against the one
 * running, the release notes (`updateNotes`, scrollable), and the way to get it. With the in-place
 * channel holding the update, Update now downloads, installs and restarts, showing its progress
 * here (and, after a failure, the error with Try again and the download link); without it, Open
 * download page opens the release page. Not now (or Escape) closes it. Same look and keyboard as
 * the Match storage panel: the overlay, an angled plate, focus on the first button.
 *
 * `UpdatePanel` only draws (tests drive it); `UpdateDialog` portals it onto <body>.
 */
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import { Plate } from '../ui/Plate'
import { notesBlocks, type NotesSpan } from './updateNotes'
import { selfUpdateLabel, type SelfUpdateState } from './useSelfUpdate'
import type { UpdateOffer, Updates } from './useUpdates'

function Spans({ spans }: { spans: NotesSpan[] }) {
  return (
    <>
      {spans.map((s, i) => (s.bold ? <b key={i}>{s.text}</b> : <span key={i}>{s.text}</span>))}
    </>
  )
}

/** The release notes as small headings, lists and paragraphs. */
export function UpdateNotes({ notes }: { notes: string }) {
  const blocks = notesBlocks(notes)
  if (blocks.length === 0) return null
  return (
    <div className="bc-update-notes">
      {blocks.map((b, i) => {
        if (b.kind === 'heading')
          return (
            <h3 key={i} className="bc-update-notes-h">
              <Spans spans={b.spans} />
            </h3>
          )
        if (b.kind === 'list')
          return (
            <ul key={i}>
              {b.items.map((item, j) => (
                <li key={j}>
                  <Spans spans={item} />
                </li>
              ))}
            </ul>
          )
        return (
          <p key={i}>
            <Spans spans={b.spans} />
          </p>
        )
      })}
    </div>
  )
}

export interface UpdatePanelProps {
  offer: UpdateOffer
  /** The running version. */
  current: string
  self: SelfUpdateState | null
  onApply: () => void
  onClose: () => void
}

const LOCKED = new Set(['installing', 'restarting'])

export function UpdatePanel({ offer, current, self, onApply, onClose }: UpdatePanelProps) {
  const firstButton = useRef<HTMLElement>(null)
  useEffect(() => {
    firstButton.current?.focus()
  }, [])
  const phase = offer.inPlace && self ? self.phase : 'idle'
  const locked = LOCKED.has(phase)
  const running = phase === 'downloading' || locked
  const failed = phase === 'failed'
  const progress = offer.inPlace ? selfUpdateLabel(self) : null

  // Escape closes, except while the files are being swapped or the app restarts.
  const latest = useRef({ locked, onClose })
  latest.current = { locked, onClose }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || latest.current.locked) return
      event.preventDefault()
      latest.current.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const heading = `Hindsight ${offer.version}`
  const subtitle = offer.title && offer.title !== heading && offer.title !== offer.version ? offer.title : null
  return (
    <div className="bc-overlay" role="dialog" aria-modal="true" aria-label="Update Hindsight" tabIndex={-1}>
      <div className="bc-storage-plate bc-update-plate">
        <Plate eyebrow="Update available" title={heading} as="h2">
          <p className="bc-signin-text">
            You have {current || 'an older version'}.{subtitle ? ` ${subtitle}` : ''}
          </p>
          {offer.notes ? <UpdateNotes notes={offer.notes} /> : null}
          {progress && (
            <p className={failed ? 'bc-storage-warn' : 'bc-signin-text'} role={failed ? 'alert' : 'status'}>
              {progress}
            </p>
          )}
          {offer.inPlace && (
            <p className="bc-signin-text">
              Hindsight restarts after updating. The previous version is kept beside it as hindsight.exe~.
            </p>
          )}
          <div className="bc-storage-actions">
            {offer.inPlace ? (
              <button
                type="button"
                className="bc-cta"
                ref={(el) => {
                  firstButton.current = el
                }}
                disabled={running}
                onClick={onApply}
              >
                {failed ? 'Try again' : 'Update now'}
              </button>
            ) : (
              offer.url && (
                <a
                  className="bc-cta"
                  ref={(el) => {
                    firstButton.current = el
                  }}
                  href={offer.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open download page
                </a>
              )
            )}
            {offer.inPlace && failed && self?.download && (
              <a className="bc-signin-link" href={self.download} target="_blank" rel="noopener noreferrer">
                Download it by hand
              </a>
            )}
            {!locked && (
              <button type="button" className="bc-signin-btn" onClick={onClose}>
                Not now
              </button>
            )}
          </div>
        </Plate>
      </div>
    </div>
  )
}

/** The panel wired to the update checks, on <body> (the top bar must not clip the overlay). */
export function UpdateDialog({ updates, offer, onClose }: { updates: Updates; offer: UpdateOffer; onClose: () => void }) {
  const current = updates.self?.current ?? updates.release?.current ?? ''
  return createPortal(
    <UpdatePanel offer={offer} current={current} self={updates.self} onApply={updates.apply} onClose={onClose} />,
    document.body,
  )
}
