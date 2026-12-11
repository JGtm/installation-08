# Releasing Hindsight

How a public release is made. One branch, one installer, one download.

| | |
|---|---|
| Branch | `main` |
| Remote | `origin` (`https://github.com/llampwall/hindsight`) |
| Exe | `dist\hindsight.exe` |
| Version | `MAJOR.MINOR.PATCH`, tag `vMAJOR.MINOR.PATCH`; candidates are `-rc.N` |
| Download | `https://github.com/llampwall/hindsight/releases/latest/download/hindsight-setup.exe` |
| Updates | installed copies update in place from the latest release's `hindsight.exe` asset |
| npx | `npx hindsight-app` (`packaging\npm`) downloads the latest release's `hindsight-setup.exe`, checks it against the asset's SHA-256 digest and runs it silently for the current user; a release without the setup asset falls back to its `hindsight.exe`. It needs no change per release; it breaks only if the asset is renamed |
| Who says go | Jordan, explicitly, for each tag, release and post. Merging finished work to `main` (and pushing it) needs no yes. |

The one rule: the download link to `hindsight-setup.exe` is the only thing a user ever clicks.
The app updates itself from the release's `hindsight.exe` asset
(`cmd/infinite-theater-3d/self_update_release.go`): it reads the latest release from GitHub's
API, takes that asset, checks the download against the SHA-256 GitHub publishes for it, swaps it
in and restarts. `hindsight.exe` stays a release asset for exactly that, and as the npx
launcher's fallback for releases without a setup asset. A release needs no update file, key or
manifest. Never add one.

## Steps

1. **Candidate.** From `main` at the commit to release:
   `tools\package.ps1 -Version <version>-rc.N` with no update channel variables set. Fixes land on
   `main` and a new candidate is cut until Jordan says go.
2. **Docs.** `docs/CHANGELOG.md` gets the version's section and `docs/KNOWN-ISSUES.md` is brought
   up to date, in the same commit range as the release.
3. **Package the release** from the same commit, with no update channel variables set:
   `tools\package.ps1 -Version <version> -Installer -OutDir tmp\pkg-<version>`; it writes the zip
   and `hindsight-setup.exe`, the fixed name the release's download link uses. Check its commit is clean:
   `hindsight.exe build-id --out <file>` must name the commit without `-dirty` (run it with
   `Start-Process -Wait`: the GUI exe prints nothing to an agent's shell).
4. **Tag** (after Jordan's go): `git tag v<version>`, `git push origin v<version>`.
5. **GitHub release** `v<version>`, titled `Hindsight <version>`, with three assets, each labeled
   (the label shows in place of the file name; `gh release upload` with `file#label`):
   - `hindsight-setup.exe#hindsight-setup.exe  (download this: the installer)`
   - `hindsight.exe#hindsight.exe  (the app on its own; installed copies update from this file)`
   - `hindsight-<version>-windows-amd64.zip#hindsight-<version>-windows-amd64.zip  (the same app plus its license files)`

   Nothing else: no `SHA256SUMS.txt` (GitHub shows each asset's SHA-256), no `channel.json`.
   The zip stays because it is where the license files of the bundled code ship.
   The notes open with a direct download heading,
   `## [⬇ Download Hindsight <version> (hindsight-setup.exe)](https://github.com/llampwall/hindsight/releases/download/v<version>/hindsight-setup.exe)`,
   and one line: run the installer to install (per user, no administrator needed), the
   unsigned-app prompt, and that later versions install from inside the app. Then a `---` line
   and the marker `<!-- app -->` (GitHub hides it):
   the app's update window shows only what follows the marker, so the download link and
   first-install help stay on the page (`web/src/screens/updateNotes.ts`, `inAppNotes`).
   v0.2.4's notes are the model.
   Marking it the latest release is what publishes the update.
6. **Check.** `gh api repos/llampwall/hindsight/releases/latest` names the new tag and its
   `hindsight.exe` digest equals the local exe's SHA-256; open an older install and confirm it
   offers the update and installs it.
7. **Private build.** Every public release is followed, the same day, by the private build: merge
   `main` into the private branch and cut and publish its build by that branch's own release doc.

## Rules

- A release that should not reach installed copies yet is published as a pre-release: it does not
  become "latest", so no installed copy sees it.
- To pull a bad release: mark the previous good release as latest. Copies that already updated
  keep the previous exe beside the app as `hindsight.exe~`.
- 0.2.3 alone read a `channel.json` from the latest release; no later release carries one, so a
  0.2.3 copy updates by hand once. 0.2.0 to 0.2.2 can only open the release page.
- The private broadcast build updates from its own signed channel (`IT3D_UPDATE_MANIFEST_URL` and
  `IT3D_UPDATE_PUBLIC_KEY` at package time); its keys live only in
  `%LOCALAPPDATA%\infinite-theater-3d\` on Jordan's PC and are never read, printed, copied or
  committed.
- The updater mechanics are in `docs/REFERENCE.md`, "Self-update".
