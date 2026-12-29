// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * TopBar — the thin bar over every broadcast page: the app mark, an optional crumb naming
 * the current section and a page's left-side setting (the library's texture quality), and on the
 * right the page's notice, then the signed-in gamertag with a small exit icon to sign out, or a
 * "Sign in" button. The server's build indicator (BuildActivity, hidden when nothing builds) sits
 * inside the free room between the two sides, so it comes, counts up and goes without moving
 * anything beside it.
 * Pure presentation: it receives the tag and callbacks as props and fetches no data itself (the
 * page owns `useAuthState`).
 */
import type { ReactNode } from 'react'

import { BuildActivity } from './BuildActivity'

export interface TopBarProps {
  /** A page's own notice on the right, left of the account (e.g. the home screen's update notice). */
  topBarControl?: ReactNode
  /** A page's own setting on the left, after the mark (e.g. the library's texture quality), kept away from the account. */
  leftControl?: ReactNode
  /** The signed-in gamertag; `null` shows the Sign in button instead. */
  gamertag: string | null
  /** Starts sign-in; rendered only when there is no gamertag. */
  onSignIn?: () => void
  /** The section name after the mark (e.g. "Match library"). */
  crumb?: string
  /** Signs out; when given, the gamertag shows alone with a small exit icon ("Sign out") beside it. */
  onSignOut?: () => void
  /** `false` leaves the build indicator out: the loading screen has its own progress line. */
  builds?: boolean
}

export function TopBar({ gamertag, onSignIn, crumb, topBarControl, leftControl, onSignOut, builds = true }: TopBarProps) {
  return (
    <>
      <div className="bc-topbar">
        <div className="bc-mark"><img src="/hindsight-wordmark.svg" alt="Hindsight" draggable={false} /></div>
        {crumb ? <div className="bc-crumb">{crumb}</div> : null}
        {leftControl}
        <div className="bc-spacer">{builds ? <BuildActivity /> : null}</div>
        {topBarControl}
        {gamertag && onSignOut ? (
          <>
            <div className="bc-who"><b>{gamertag}</b></div>
            <button type="button" className="bc-signout-icon" onClick={onSignOut} aria-label="Sign out" title="Sign out">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 4H5v16h5" />
                <path d="M14 8l4 4-4 4" />
                <path d="M18 12H9" />
              </svg>
            </button>
          </>
        ) : gamertag ? (
          <div className="bc-who">Signed in <b>{gamertag}</b></div>
        ) : (
          onSignIn ? <button type="button" className="bc-signin" onClick={onSignIn}>Sign in</button> : null
        )}
      </div>
      <div className="bc-rule" />
    </>
  )
}
