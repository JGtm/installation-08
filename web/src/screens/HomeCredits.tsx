// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HomeCredits — the home screen's credits (the desk's last row, bottom left). The author leads; then one
 * "Special thanks" line naming the projects this app owes (each project a link to its source,
 * its author before it where the line names one); and a last link to the full credits (README's
 * Credits section and NOTICE.md say what each project gave and which code is included). Names
 * and links only.
 *
 * Every link is a plain anchor to another site: in the app window the injected external-link
 * script (cmd/infinite-theater-3d/window.go, externalLinksJS) hands it to the default browser,
 * so the window never navigates away; in a browser tab it opens a new tab.
 */

/** One thanked project: its name (the link), its source, and its author when the line names one. */
export interface Credit {
  project: string
  href: string
  author?: string
}

/** The "Special thanks" line, in its order (Jordan's wording, 2026-12-08). */
export const HOME_THANKS: readonly Credit[] = [
  { author: 'JGtm', project: 'LevelUp', href: 'https://github.com/JGtm/LevelUp' },
  { author: 'Den Delimarsky', project: 'OpenSpartan', href: 'https://github.com/OpenSpartan' },
  { author: 'The Halo Archive', project: 'Ekur', href: 'https://github.com/TheHaloArchive/ekur' },
  { project: 'SPNKr', href: 'https://github.com/acurtis166/SPNKr' },
  { project: 'Reclaimer', href: 'https://github.com/Gravemind2401/Reclaimer' },
  { project: 'ww2ogg', href: 'https://github.com/hcs64/ww2ogg' },
]

/** The author's GitHub profile, linked from the corner's first line. */
export const MAKER_URL = 'https://github.com/llampwall'

/** The app's repository on GitHub (also linked from the loading screens, `LoadingCredit`). */
export const REPO_URL = `${MAKER_URL}/hindsight`

/** The full credits: README's Credits section on GitHub. */
export const FULL_CREDITS_URL = `${REPO_URL}#credits`

/** How every credits link opens: a new tab in a browser, the default browser from the app window. */
export const EXTERNAL_LINK = { target: '_blank', rel: 'noopener noreferrer' } as const
const out = EXTERNAL_LINK

export function HomeCredits() {
  return (
    <nav className="bc-home-credits" aria-label="Credits">
      <div className="bc-credits-title">Hindsight</div>
      <a className="bc-credits-maker" href={MAKER_URL} {...out}>
        by Jordan Hewitt
      </a>
      <div className="bc-eyebrow">Special thanks</div>
      <p className="bc-credits-thanks">
        {HOME_THANKS.map((t, i) => (
          <span key={t.project}>
            {t.author ? (
              <>
                {t.author} (
                <a href={t.href} {...out}>
                  {t.project}
                </a>
                )
              </>
            ) : (
              <a href={t.href} {...out}>
                {t.project}
              </a>
            )}
            {i < HOME_THANKS.length - 1 ? ', ' : ''}
          </span>
        ))}
      </p>
      <a className="bc-credits-more" href={FULL_CREDITS_URL} {...out}>
        All credits
      </a>
    </nav>
  )
}
