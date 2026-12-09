// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * LoadingCredit — the author's corner on every full-screen wait (the setup gate's "Getting
 * ready" and the pre-game match load): the author's Xbox gamertag and the repository link, small
 * and low-contrast in the bottom left, the same corner and type as the home's credits.
 *
 * Fixed in the corner, out of the page's flow, so it is there from the first frame and never
 * moves the progress bar or the step text. The link opens like every credits link: a plain
 * anchor that the app window's external-link script hands to the default browser.
 */
import { EXTERNAL_LINK, REPO_URL } from './HomeCredits'

/** The author's Xbox Live gamertag, shown on the loading screens. */
export const AUTHOR_GAMERTAG = 'TasteThePainbow'

/** The repository link's text: the URL without its scheme. */
export const REPO_LABEL = REPO_URL.replace(/^https?:\/\//, '')

export function LoadingCredit() {
  return (
    <div className="bc-load-credit" data-testid="loading-credit">
      <div className="bc-load-credit-tag">XBL: {AUTHOR_GAMERTAG}</div>
      <a className="bc-load-credit-link" href={REPO_URL} {...EXTERNAL_LINK}>
        {REPO_LABEL}
      </a>
    </div>
  )
}
