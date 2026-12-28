// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * SignInPlate — the device-code sign-in flow as a broadcast plate (brief 124, item 6),
 * replacing `AccountPanel`'s pending state: the code, the link, copy and cancel, restyled
 * to the system. It is a `Plate` over the page (a `bc-overlay`); the state it renders comes from
 * `useAuthState`. `SignInOverlay` is what a page mounts: the plate while the code is on its way,
 * while it waits to be entered, and after a sign-in that failed, with the reason.
 */
import { useEffect, useState } from 'react'

import { Plate } from '../ui/Plate'
import { formatTimeLeft } from './homeScreenLogic'
import { signInFailureText, type AuthPhase, type UseAuthStateResult } from './useAuthState'

/** Ticks once a second so the countdown stays live: exactly one `setInterval` per mount. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

export function SignInOverlay({ auth }: { auth: UseAuthStateResult }) {
  const { phase } = auth
  if (phase.phase === 'pending') return <SignInPlate phase={phase} onCancel={auth.logout} />
  const reason = phase.phase === 'failed' ? phase.reason : undefined
  if (!auth.starting && !reason) return null
  return (
    <div className="bc-overlay" role="dialog" aria-label="Sign in">
      <div className="bc-signin-plate">
        <Plate eyebrow="Sign in" title={auth.starting ? 'Asking Microsoft for a code…' : 'Sign-in failed'} as="h2">
          {reason && !auth.starting ? (
            <>
              <p className="bc-storage-warn" role="alert">{signInFailureText(reason)}</p>
              <div className="bc-storage-actions">
                <button type="button" className="bc-signin-btn" onClick={auth.login}>
                  Try again
                </button>
                <button type="button" className="bc-signin-btn" onClick={auth.logout}>
                  Close
                </button>
              </div>
            </>
          ) : null}
        </Plate>
      </div>
    </div>
  )
}

export interface SignInPlateProps {
  /** The pending sign-in phase. */
  phase: Extract<AuthPhase, { phase: 'pending' }>
  /** Cancels the pending sign-in (the hook's `logout` also cancels it). */
  onCancel: () => void
}

export function SignInPlate({ phase, onCancel }: SignInPlateProps) {
  const now = useNow()
  const [copied, setCopied] = useState(false)
  const timeLeft = phase.expiresAt ? formatTimeLeft(phase.expiresAt, now) : null

  const copyCode = () => {
    void navigator.clipboard
      ?.writeText(phase.userCode)
      .then(() => setCopied(true))
      .catch(() => {
        /* Clipboard access can be denied; the code is still shown and selectable by hand. */
      })
  }

  return (
    <div className="bc-overlay" role="dialog" aria-label="Sign in">
      <div className="bc-signin-plate">
        <Plate eyebrow="Sign in" title="Enter this code on Microsoft's sign-in page" as="h2">
          <p className="bc-signin-text">This app never sees your password.</p>
          <div className="bc-signin-code">
            <span className="bc-code">{phase.userCode || '——————'}</span>
            <button type="button" className="bc-signin-btn" onClick={copyCode}>
              {copied ? 'Copied' : 'Copy code'}
            </button>
          </div>
          {phase.verificationUri ? (
            <a
              className="bc-signin-link"
              href={phase.verificationUri}
              target="_blank"
              rel="noopener noreferrer"
            >
              {phase.verificationUri}
            </a>
          ) : null}
          <p className="bc-signin-text">
            {timeLeft
              ? `Code expires in ${timeLeft}`
              : 'Code expired'}
          </p>
          <button type="button" className="bc-signin-btn" onClick={onCancel}>
            Cancel
          </button>
        </Plate>
      </div>
    </div>
  )
}
