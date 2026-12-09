// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * UpdateNotice — the home screen's update notice, in the top bar. "Update available" is the link
 * (the private channel's update starts on it; the public release opens its page), followed by the
 * version and the first few words of its notes. While an update runs it shows its progress, and
 * after a failure the error with "Try again" and the download link.
 */
import type { SelfUpdateState } from './useSelfUpdate'
import { selfUpdateLabel, updateDetail } from './useSelfUpdate'

export interface UpdateNoticeProps {
  /** The private update channel's state (`useSelfUpdate`); it takes the public notice's place. */
  self: SelfUpdateState | null
  apply: () => void
  /** The public release check's answer (`GET /api/update`). */
  release: { latest: string; url: string } | null
}

export function UpdateNotice({ self, apply, release }: UpdateNoticeProps) {
  if (self && self.enabled && self.available) {
    const busyOrFailed = selfUpdateLabel(self)
    if (!busyOrFailed) {
      return (
        <div className="bc-update">
          <button type="button" className="bc-update-link" onClick={apply}>
            Update available
          </button>
          <span className="bc-update-detail">{updateDetail(self.version, self.notes)}</span>
        </div>
      )
    }
    const failed = self.phase === 'failed'
    return (
      <div className={failed ? 'bc-update bc-update-error' : 'bc-update'}>
        <span className="bc-update-detail">{busyOrFailed}</span>
        {failed && (
          <button type="button" className="bc-update-link" onClick={apply}>
            Try again
          </button>
        )}
        {failed && self.download && (
          <a className="bc-update-link" href={self.download} target="_blank" rel="noopener noreferrer">
            Download it by hand
          </a>
        )}
      </div>
    )
  }
  if (!release) return null
  return (
    <div className="bc-update">
      <a className="bc-update-link" href={release.url} target="_blank" rel="noopener noreferrer">
        Update available
      </a>
      <span className="bc-update-detail">{release.latest}</span>
    </div>
  )
}
