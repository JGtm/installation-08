// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * HomeScreen — the broadcast desk (docs/UI-DESIGN.md 4.1, brief 123): the main menu as a
 * FocusList on the left, the featured game on the right (a sharp map still with its plate
 * over the lower left), the TopBar with the sign-in state and the Ticker with the server
 * state and the stored-match count. When coatings are off and the in-app setup can fix it,
 * the "Set up coatings" control (the match viewer's `CoatingsSetupControl`) takes a stable
 * row above the ticker and the ticker drops its copy of the notice; otherwise the notice
 * sits in the ticker as before. While the server's first-start work runs (coatings, announcer,
 * weapons, armor, first-person arms), the "Getting ready" plate (`FirstRunPanel`) shows its
 * progress; the coatings control then shows only its button for a failed setup.
 *
 * The credits (`HomeCredits`) are the desk's last row, at its bottom left, in every mode.
 *
 * The Match storage panel (`MatchStorageDialog`) opens over the page on `#/?storage=1` (the menu's
 * Match storage row, the app window's File, Match storage). When the saved match folder is not
 * there (a drive not connected), the page says so in place of the featured game, naming the
 * folder, with Retry and Choose another folder.
 *
 * The page's backdrop is the ring-world art (RingBackdrop), not the featured map, which
 * stays in the featured card.
 *
 * Signed out, the home is a sign-in page: one plate saying what signing in does, wired to the
 * match select page's device-code flow (SIGN_IN_ROUTE); a read-only server never signs in,
 * so it keeps the desk with the Watch list (homeMode).
 *
 * The featured match is the most recently played stored match; the pure picks and
 * formatting live in `homeScreenModel.ts`. There is no match-select page yet, so every
 * menu row goes to the match list (`#/matches`), where the account panel and the stored
 * list live.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'

import { fetchMatchStore, retryMatchStore, type MatchStoreState } from '../lib/api/matchStore'
import { fetchMatches, type IndexingProgress, type MatchSummary } from '../lib/api/standalone'
import { MatchStorageDialog } from './MatchStoragePanel'
import { indexingFraction, indexingLabel } from './matchIndexModel'
import { ProgressLine } from './ProgressLine'
import { CoatingsSetupControl } from './CoatingsSetupControl'
import { HomeCredits } from './HomeCredits'
import { FocusList } from '../ui/FocusList'
import { HindsightWordmark } from '../ui/HindsightWordmark'
import { Plate } from '../ui/Plate'
import { RingBackdrop } from '../ui/RingBackdrop'
import { Screen } from '../ui/Screen'
import { TickerDot } from '../ui/Ticker'
import { useAuthState } from './useAuthState'
import { useCoatingsNotice } from './useCoatingsNotice'
import { UpdateNotice } from './UpdateNotice'
import { useSelfUpdate } from './useSelfUpdate'
import {
  featuredFacts,
  featuredImageUrl,
  featuredMatch,
  homeMenu,
  homeMode,
  SIGN_IN_ROUTE,
  wantsMatchStorage,
  tickerItems,
  type FeaturedFacts,
} from './homeScreenModel'

type MatchesState =
  | { phase: 'loading'; indexing?: IndexingProgress }
  | { phase: 'unreachable' }
  | { phase: 'ready'; matches: MatchSummary[] }

const SERVER_LABEL: Record<MatchesState['phase'], string> = {
  loading: 'Connecting to server',
  unreachable: 'Server not reachable',
  ready: 'Server connected',
}

function navigate(path: string): void {
  window.location.hash = path
}

/** The server's startup update check (`GET /api/update`, run 15 s after the server starts):
 *  asked on mount and once more after the check has had time to run. Null until a newer
 *  release is known; any failure stays null (the update line is a convenience). */
function useUpdateNotice(): { latest: string; url: string } | null {
  const [update, setUpdate] = useState<{ latest: string; url: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const ask = async () => {
      try {
        const res = await fetch('/api/update', { signal: controller.signal })
        if (!res.ok) return
        const body = (await res.json()) as { newer?: boolean; latest?: string; url?: string }
        if (body.newer && body.latest && body.url) setUpdate({ latest: body.latest, url: body.url })
      } catch {
        // No server, an old server without the route, or an abort: no update line.
      }
    }
    void ask()
    const timer = setTimeout(() => void ask(), 20_000)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [])
  return update
}

/** The match store's state for the home page: whether its folder is there. Null until known or
 *  when the server has no such route. */
function useMatchStoreState(reloadKey: number): MatchStoreState | null {
  const [store, setStore] = useState<MatchStoreState | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetchMatchStore(controller.signal)
      .then((s) => setStore(s))
      .catch(() => {
        /* An old server or no server: the page shows what fetchMatches finds. */
      })
    return () => controller.abort()
  }, [reloadKey])
  return store
}

export function HomeScreen() {
  const [state, setState] = useState<MatchesState>({ phase: 'loading' })
  const update = useUpdateNotice()
  // The private update channel, when this build has one: it takes the public notice's place.
  const selfUpdate = useSelfUpdate()
  // Bumped when the match store comes back (Retry): the matches and the store state are read again.
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey((k) => k + 1), [])
  const matchStore = useMatchStoreState(reloadKey)
  const storeMissing = matchStore !== null && !matchStore.available

  const [storageOpen, setStorageOpen] = useState(() => wantsMatchStorage(window.location.hash))
  const [storagePick, setStoragePick] = useState(false)
  useEffect(() => {
    const onHash = () => setStorageOpen(wantsMatchStorage(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const closeStorage = useCallback(() => {
    setStorageOpen(false)
    setStoragePick(false)
    if (wantsMatchStorage(window.location.hash)) navigate('/')
  }, [])
  const chooseAnotherFolder = useCallback(() => {
    setStoragePick(true)
    setStorageOpen(true)
  }, [])
  const [retryNote, setRetryNote] = useState<string | null>(null)
  const retryStore = useCallback(() => {
    setRetryNote(null)
    retryMatchStore()
      .then((r) => (r.available ? reload() : setRetryNote('The folder is still not there.')))
      .catch((e: unknown) => setRetryNote(e instanceof Error ? e.message : String(e)))
  }, [reload])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const matches = await fetchMatches(controller.signal, (indexing) => setState({ phase: 'loading', indexing }))
        if (controller.signal.aborted) return
        setState({ phase: 'ready', matches })
      } catch {
        if (controller.signal.aborted) return
        setState({ phase: 'unreachable' })
      }
    })()
    return () => controller.abort()
  }, [reloadKey])

  const auth = useAuthState()
  const coatings = useCoatingsNotice()
  const signedIn = auth.phase.phase === 'signed_in'
  const gamertag = auth.phase.phase === 'signed_in' ? auth.phase.gamertag : null

  const mode = homeMode(auth.phase.phase, auth.readOnly)
  const menu = useMemo(() => homeMenu(signedIn, auth.readOnly), [signedIn, auth.readOnly])
  const onMenuSelect = useCallback((index: number) => {
    const item = menu[index]
    if (!item) return
    // The panel opens on the same page: a hash already asking for it would not change.
    if (wantsMatchStorage('#' + item.route)) setStorageOpen(true)
    navigate(item.route)
  }, [menu])

  const storeMissingPlate = storeMissing && matchStore ? (
    <Plate eyebrow="Match store" title="Match folder not found">
      <p className="bc-home-signin-text">
        Your matches are kept in <span className="bc-storage-inline-path">{matchStore.dir}</span>, and that folder is
        not there now. Connect its drive and choose Retry, or choose another folder.
      </p>
      {retryNote && <p className="bc-storage-warn">{retryNote}</p>}
      <div className="bc-storage-actions">
        <button type="button" className="bc-cta" onClick={retryStore}>
          Retry
        </button>
        {!matchStore.fixed && matchStore.pickerAvailable && (
          <button type="button" className="bc-signin-btn" onClick={chooseAnotherFolder}>
            Choose another folder
          </button>
        )}
      </div>
    </Plate>
  ) : null

  const onSignIn = useCallback(() => navigate(SIGN_IN_ROUTE), [])

  const matches = state.phase === 'ready' ? state.matches : []
  const featured = featuredMatch(matches)
  const featuredId = featured?.matchId
  const onWatch = useCallback(() => {
    if (featuredId) navigate(`/matches/${encodeURIComponent(featuredId)}`)
  }, [featuredId])
  const facts: FeaturedFacts | null = featured ? featuredFacts(featured) : null
  // An imported film has no map picture of its own: it borrows a same-named map's from the list.
  const backdropUrl = featured ? featuredImageUrl(featured, matches) : null

  // With the "Set up coatings" control showing, the ticker drops its copy of the notice
  // (the control carries the same text next to its button).
  const tickerText = tickerItems(matches.length, coatings.notice, coatings.canSetUp)

  return (
    <Screen
      id="home"
      gamertag={gamertag}
      onSignIn={onSignIn}
      backdropUrl={null}
      items={[
        <span key="server">
          <TickerDot bad={state.phase !== 'ready'} />
          {state.phase === 'loading' && state.indexing ? indexingLabel(state.indexing) : SERVER_LABEL[state.phase]}
        </span>,
        ...tickerText.map((text) => <span key={text}>{text}</span>),
      ]}
      topBarControl={<UpdateNotice self={selfUpdate.state} apply={selfUpdate.apply} release={update} />}
      keys={[['Up/Down', 'Move'], ['Enter', 'Select']]}
    >
      <RingBackdrop />
      <div className="bc-home">
        {mode === 'signin' && (
          <div className="bc-home-signin">
            <Plate eyebrow="Welcome" title="Sign in">
              <p className="bc-home-signin-text">
                Signing in lets the app fetch your own matches from your Xbox account. The app never sees your password.
              </p>
              <button type="button" className="bc-cta" onClick={onSignIn}>
                Sign in with Xbox
              </button>
            </Plate>
            {storeMissingPlate}
          </div>
        )}
        {mode === 'desk' && (
          <>
            <div>
              <HindsightWordmark className="bc-home-logo" />
              <div className="bc-eyebrow">Main menu</div>
              <div className="bc-menu">
                <FocusList
                  items={menu.map((m) => ({ name: m.name, sub: m.sub }))}
                  onSelect={onMenuSelect}
                />
              </div>
            </div>
            <div className="bc-feature">
              {storeMissingPlate ? (
                storeMissingPlate
              ) : state.phase === 'loading' && state.indexing ? (
                <Plate eyebrow="Match store" title="Reading your matches">
                  <ProgressLine label={indexingLabel(state.indexing)} fraction={indexingFraction(state.indexing)} />
                </Plate>
              ) : featured ? (
                <>
                  <div
                    className="bc-shot"
                    style={backdropUrl ? { backgroundImage: `url("${backdropUrl}")` } : undefined}
                  >
                    {backdropUrl ? null : <div className="bc-shot-fallback">{facts?.mapName}</div>}
                  </div>
                  <Plate eyebrow="Featured game" title={facts?.mapName ?? ''}>
                    <div className="bc-facts">
                      {facts?.facts.map((f) => (
                        <div className="bc-fact" key={f.label}>
                          <span>{f.label}</span>
                          <b>{f.value}</b>
                        </div>
                      ))}
                    </div>
                    <button type="button" className="bc-cta" onClick={onWatch}>
                      &#9654; Watch
                    </button>
                  </Plate>
                </>
              ) : (
                <Plate eyebrow="Featured game" title="No matches yet">
                  {signedIn && (
                    <div className="bc-facts">
                      <div className="bc-fact">
                        <span>Step 1</span>
                        <b>Fetch a match</b>
                      </div>
                      <div className="bc-fact">
                        <span>Step 2</span>
                        <b>Watch</b>
                      </div>
                    </div>
                  )}
                </Plate>
              )}
            </div>
          </>
        )}
        {coatings.notice && coatings.canSetUp && (
          <div className="bc-coatings">
            <CoatingsSetupControl notice={coatings.notice} showProgress={false} />
          </div>
        )}
        <HomeCredits />
      </div>
      {storageOpen && (
        <MatchStorageDialog onClose={closeStorage} openPicker={storagePick} onAvailable={() => { closeStorage(); reload() }} />
      )}
    </Screen>
  )
}
