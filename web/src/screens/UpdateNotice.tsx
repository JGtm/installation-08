// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * UpdateNotice — the update line in the top bar (the home screen and the match library):
 * "Update available" followed by the version and the first few words of its notes. Clicking it
 * opens `UpdateDialog` with what is in the update and the way to get it: Update now when the
 * in-place channel has it, else the release's download page. While an update runs the line shows
 * its progress, and after a failure the error with "Try again" (it opens the dialog) and the
 * download link. Nothing installs without the dialog's Update now.
 */
import { useState } from 'react'

import { UpdateDialog } from './UpdateDialog'
import { selfUpdateLabel, updateDetail } from './useSelfUpdate'
import { updateOffer, type Updates } from './useUpdates'

export interface UpdateNoticeProps {
  /** Both update checks and their actions (`useUpdates`). */
  updates: Updates
}

export function UpdateNotice({ updates }: UpdateNoticeProps) {
  const [open, setOpen] = useState(false)
  const { release, self } = updates
  const offer = updateOffer(release, self)
  if (!offer) return null

  const dialog = open ? <UpdateDialog updates={updates} offer={offer} onClose={() => setOpen(false)} /> : null
  const busyOrFailed = offer.inPlace ? selfUpdateLabel(self) : null
  if (busyOrFailed && self) {
    const failed = self.phase === 'failed'
    return (
      <div className={failed ? 'bc-update bc-update-error' : 'bc-update'}>
        <span className="bc-update-detail">{busyOrFailed}</span>
        {failed && (
          <button type="button" className="bc-update-link" onClick={() => setOpen(true)}>
            Try again
          </button>
        )}
        {failed && self.download && (
          <a className="bc-update-link" href={self.download} target="_blank" rel="noopener noreferrer">
            Download it by hand
          </a>
        )}
        {dialog}
      </div>
    )
  }
  return (
    <div className="bc-update">
      <button type="button" className="bc-update-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Update available
      </button>
      <span className="bc-update-detail">{offer.inPlace ? updateDetail(offer.version, self?.notes) : offer.version}</span>
      {dialog}
    </div>
  )
}
