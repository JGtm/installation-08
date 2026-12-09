# Releasing Hindsight

How a public release is made. One branch, one exe, one channel.

| | |
|---|---|
| Branch | `main` |
| Remote | `origin` (`https://github.com/llampwall/hindsight`) |
| Exe | `dist\hindsight.exe` |
| Version | `MAJOR.MINOR.PATCH`, tag `vMAJOR.MINOR.PATCH`; candidates are `-rc.N` |
| Update channel | GitHub release assets (see below) |
| Who says go | Jordan, explicitly, for each tag, release and post. Merging finished work to `main` (and pushing it) needs no yes. |

## Steps

1. **Candidate.** From `main` at the commit to release:
   `tools\package.ps1 -Version <version>-rc.N` with no update channel variables set. Jordan runs
   it. Fixes land on `main` and a new candidate is cut until he says go.
2. **Docs.** `docs/CHANGELOG.md` gets the version's section and `docs/KNOWN-ISSUES.md` is brought
   up to date, in the same commit range as the release.
3. **Package the release** from the same commit, with the public channel baked in:
   ```powershell
   tools\package.ps1 -Version <version> -PublicChannel -OutDir tmp\pkg-<version>
   ```
   `-PublicChannel` bakes in the manifest address (`releases/latest/download/channel.json`) and the
   public key from `update-public-channel.pub`. A release packaged without it cannot update in
   place, and its users must download every later version by hand (0.2.0 to 0.2.2 shipped that
   way).
4. **Sign the manifest** for that exe, with the public channel's signing key:
   ```powershell
   tools\sign-public-channel.ps1 -Exe tmp\pkg-<version>\hindsight.exe -Version <version> `
     -Notes "<one line>" -Out tmp\pkg-<version>\channel.json
   ```
   The script signs with the public channel's own key file and refuses to run if it is missing
   (`update-manifest` would otherwise make a NEW key pair that no installed build trusts). It
   checks the written `channel.json` (version, download address, the exe's SHA-256), since the
   GUI exe prints nothing to an agent's shell.
5. **Tag** (after Jordan's go): `git tag v<version>`, `git push origin v<version>`.
6. **GitHub release** `v<version>`, titled `Hindsight <version>`, with three assets:
   `hindsight.exe`, `hindsight-<version>-windows-amd64.zip` (the exe plus the license files) and
   `channel.json`. No `SHA256SUMS.txt`: GitHub shows each asset's SHA-256, and every extra file
   makes the page harder to read. Label each asset (the label shows in place of the file name):
   `gh release upload` with `file#label`, or PATCH the asset's `label` afterwards:
   - `hindsight.exe  (download this: it is the whole app)`
   - `hindsight-<version>-windows-amd64.zip  (the same app plus its license files)`
   - `channel.json  (used by the app to update itself)`

   The notes open with a direct download heading,
   `## [⬇ Download Hindsight <version> (hindsight.exe)](https://github.com/llampwall/hindsight/releases/download/v<version>/hindsight.exe)`,
   and one line: the one file is the whole app, the unsigned-app prompt, and that later versions
   install from inside the app (v0.2.3's notes are the model).
   Marking it the latest release is what publishes the update: installed copies read
   `releases/latest/download/channel.json`, check its signature, and offer "Update now".
7. **Check.** Fetch the manifest URL and confirm it names the new version; open an older install
   and confirm it offers the update.

## Rules

- The signing keys live only in `%LOCALAPPDATA%\infinite-theater-3d\` on Jordan's PC. Never read,
  printed, copied or committed. The public channel's key is `update-signing-public-channel.key`
  (made 2026-12-09); `update-signing.key` is the private channel's and never signs a public
  release. The public key is not a secret and sits beside them as `update-public-channel.pub`; it
  is passed at package time and is not committed, so a source build has no channel.
- A release that should not reach installed copies yet is published as a pre-release: it does not
  become "latest", so the channel does not move.
- To pull a bad release: mark the previous good release as latest. Copies that already updated
  keep the previous exe beside the app as `hindsight.exe~`.
- The updater mechanics are in `docs/REFERENCE.md`, "Self-update channel".
