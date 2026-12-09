# New-user audit (0.2.1)

A walkthrough of Hindsight as a Halo player who just downloaded it, done before the launch posts.
Audit only: nothing here is fixed yet.

**Status: PARTIAL.** The walk was paused when the shared test app was needed elsewhere. Covered
live: home screen, match library (list, scroll, filters, gamertag and match ID search, preview
panel), the start of opening a match. Covered by code reading only: shortcuts, free and orbit
camera hints, film export and import errors, video render, error strings, settings labels.
Still to walk live: see [Not yet covered](#not-yet-covered).

Screenshots are kept outside the repo (they show game imagery); they are named by file below.

Already known and not repeated here: no "load older" in the match list without a filter, the
camera script issues, the Oddball marker on the skull, the first-play freezes, and the
SmartScreen warning.

Severity: **BLOCKER** stops a core task, **BAD** a launch visitor will hit it and be confused or
annoyed, **MINOR** polish. Size: S (under an hour), M (a few hours), L (a day or more).
Evidence marked *code* was read, not seen running.

## BAD

### 1. Film export and import failures show raw system errors
- **Tries:** Export film (library or match view), or Import film, and the save/open dialog fails.
- **Happens:** the note reads `Export failed: file dialog: Show 0x8007....` or the server's raw
  error string. Only two import errors (`not_a_film`, `unreadable`) have friendly text. Cancel is
  handled correctly (no error).
- **Evidence (code):** `web/src/screens/useFilmFiles.ts:151-152` puts `a.error` / `String(err)`
  on screen; `cmd/infinite-theater-3d/filedialog_windows.go:70,104` builds `file dialog: ... 0x%08x`;
  `cmd/infinite-theater-3d/film_routes.go:73,167` returns `err.Error()`. Whether the dialog
  failure seen earlier happens only under automation is not yet checked live.
- **Fix:** map dialog and export failures to plain sentences ("Windows could not open the save
  window. Try again, or restart Hindsight.") and log the code. **S**

### 2. No shortcut list anywhere in the app, and the README misses keys
- **Tries:** looks for how to switch to Orbit, zoom, or what keys exist.
- **Happens:** there is no `?` overlay or help panel in the match view. The README table omits
  `4` (Orbit), `+` / `-` / `0` (zoom in, out, reset) and Shift+Arrow (pan).
- **Evidence (code):** `web/src/features/match-replay/hooks/useReplayShortcuts.ts:90-117,156`;
  README "Watching a replay" table.
- **Fix:** add the missing rows to the README now (**S**); a `?` key that shows the same table
  over the viewer (**M**).

### 3. Server-down message tells users to run a developer command
- **Tries:** opens the library while the local server is not answering.
- **Happens:** "Could not reach the server: ... Is `it3d.exe serve` running on 127.0.0.1:8177?"
  `it3d.exe` is an old internal name; a user has no such file.
- **Evidence (code):** `web/src/screens/MatchSelectScreen.tsx:645-647`.
- **Fix:** "Hindsight's local server stopped. Close and reopen Hindsight." **S**

### 4. Match fetch failures pass the server error through verbatim
- **Tries:** fetches a match and the download fails (network, service hiccup, expired sign-in).
- **Happens:** `Fetch failed: <raw server error>` with a generic retry; sign-in failures append
  the raw error in parentheses.
- **Evidence (code):** `web/src/screens/matchNotFetchedModel.ts:94,108`,
  `web/src/screens/matchSelectModel.ts:382`.
- **Fix:** classify the common cases (offline, signed out, film expired, service busy) into
  sentences with the next step; keep the raw text behind a "details" toggle. **M**

### 5. Home screen credits overlap the Match Storage tile
- **Tries:** first launch, home screen, window at a typical laptop size (1512 x 938 CSS px here).
- **Happens:** the "HINDSIGHT / by ... / SPECIAL THANKS" block draws on top of the bottom of the
  MATCH STORAGE menu tile. It is the first screen every visitor sees. At smaller window heights
  it is likely worse (inferred, not checked).
- **Evidence:** `01-home.jpg`, `02-home-later.jpg`.
- **Fix:** let the credits flow below the menu (or collapse them to "All credits") when the
  window is short. **S**

## MINOR

### 6. Home shows "NO MATCHES YET / 0 MATCHES STORED" for the first seconds
- **Happens:** right after launch the featured panel says NO MATCHES YET with "Connecting to
  server" and "0 matches stored", then switches to a featured match a few seconds later. A
  returning user briefly thinks their matches are gone.
- **Evidence:** `01-home.jpg` (at launch) vs `02-home-later.jpg` (about 5 s later).
- **Fix:** show a neutral "Loading..." state until the server answers. **S**

### 7. The selected match changes by itself when recent matches arrive
- **Tries:** opens the library and, without clicking a row, reads the preview or presses Enter.
- **Happens:** the preview first shows the top stored match (Ready, "Opens at once"); when the
  account's recent matches load a few seconds later they are inserted above it and the
  untouched selection, which means "the first row", now points at a different match that is
  not downloaded ("Downloads the film and builds the map first (about 8 min)"). Enter then starts
  that. A row the user picked is kept by id, so this only hits the untouched default.
- **Evidence:** `03-library.jpg` then `04-list-end.jpg` / `05-list-top-after-recent.jpg`;
  `web/src/screens/MatchSelectScreen.tsx:165-166,317`.
- **Fix:** when the list first renders, pin the default selection to that row's id. **S**

### 8. Mode labels are raw and inconsistent
- **Happens:** rows read `BTB:One Flag CTF`, `CTF:BTB`, `Slayer:BTB`, `Ranked:Oddball`: no space
  after the colon, and playlist and mode swap places between rows.
- **Evidence:** `04-list-end.jpg`, `05-list-top-after-recent.jpg`, `10-search-tag.jpg`.
- **Fix:** render as "Big Team Battle · One Flag CTF" / "Ranked · Oddball" from the two parts. **S**

### 9. Stored rows show no result; some recent rows show no score
- **Happens:** recent (not yet stored) rows show "Victory" / "Defeat"; stored rows show only the
  score. An Oddball row (Ranked:Oddball) shows neither score nor result. Several stored custom
  games show "0 - 0" or no mode at all.
- **Evidence:** `03-library.jpg`, `10-search-tag.jpg`.
- **Fix:** carry the viewer's result into stored rows; show rounds for Oddball. **S-M**

### 10. Old project name in an error string
- **Happens:** if the map builder is missing: "Reinstall LevelUp to restore it."
- **Evidence (code):** `web/src/features/match-replay/i18n/scene3dText.ts:355`.
- **Fix:** "Reinstall Hindsight". **S**

### 11. README's getting-started steps do not match the screens
- **Happens:** README step 3 says "Pick a match under Recent matches and click **Fetch**"; the
  library's button is **OPEN** (it fetches and builds as needed). README describes texture
  quality only as the library's Textures toggle; first open of an unbuilt map also asks for a
  quality on the pre-game screen, with its own size and video-memory notes.
- **Evidence:** README "Run it" and "Watching a replay"; `03-library.jpg`;
  `web/src/screens/PreGameScreen.tsx:161-216` (code).
- **Fix:** reword step 3 to match the Open button and mention the first-build quality choice. **S**

### 12. Settings labels assume engine vocabulary
- **Happens:** "Level color grade", "Level exposure", "Level haze", "Level bloom", "Forge sky
  color". Each has a hint line, which helps.
- **Evidence (code):** `web/src/features/match-replay/i18n/scene3dText.ts:264-279`.
- **Fix:** group them under "Map look (from the game)" and drop the "Level" prefix. **S**

### 13. Home menu entries are not buttons
- **Happens:** WATCH / RECENT MATCHES / MATCH STORAGE are `div role=option tabindex=-1`; mouse
  and the Up/Down + Enter keys work, Tab and screen readers do not reach them.
- **Evidence:** DOM read on the home screen.
- **Fix:** render them as buttons inside the listbox. **S**

### 14. A rendered video goes to the browser download folder without saying where
- **Happens (code):** after "Save video" the file is a browser download; the dialog says
  "Saved" with the file name, with no path or "show in folder".
- **Evidence (code):** `web/src/features/match-replay/export/ReplayExportDialog.tsx` (`exportDoneFmt`).
  Not yet checked live.
- **Fix:** name the folder in the done line. **S**

## Good

- A bogus match ID gives a clear page: "MATCH NOT ON THIS INSTALL", a Fetch button, then "This
  film is no longer available on the Halo service" with a way back (`08-search-bad-id.jpg`,
  `09-fetch-bad-id.jpg`).
- Invalid gamertag input gets an inline rule ("up to 16 letters, digits, spaces or #")
  (`07-search-bad-tag.jpg`).
- The preview panel says exactly what Open will do: "Opens at once" or "Downloads the film and
  builds the map first (about 8 min)", with Film and Map state, and READY badges in the list.
- Footer key hints on every list screen; map and mode filters are grouped (Ranked / BTB / ...).
- Free and Orbit cameras show their controls on screen when entered (`scene3dText.ts:201-202`,
  code).
- Cancelling a native file dialog is not treated as an error; leaving a loading match cancels
  its requests.
- Help > Report an issue opens a form with only the app and Windows versions.

## Not yet covered

- Loading feedback through to ready, and what is on screen at ready.
- Every bottom and top bar control live: player picker, 3D/2D, camera modes, play, seek, speeds,
  Marks, Finder; settings drawer, sound, fullscreen, Match ID copy; Escape in the live viewer.
- Rendering a 5 s video and exporting / importing a `.film` by hand (including whether the
  dialog error is automation-only).
- A map build wait and its cancel; first-run sign-in and the Getting ready panel (this install
  was already signed in and prepared).
