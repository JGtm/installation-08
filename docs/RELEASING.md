# Releasing Hindsight

How a public release is made. One branch, one exe, one channel.

| | |
|---|---|
| Branch | `main` |
| Remote | `origin` (`https://github.com/llampwall/hindsight`) |
| Exe | `dist\hindsight.exe` |
| Version | `MAJOR.MINOR.PATCH`, tag `vMAJOR.MINOR.PATCH`; candidates are `-rc.N` |
| Update channel | GitHub release assets (see below) |
| Who says go | Jordan, explicitly, each time. No agent pushes to `origin`, tags, publishes a release or posts anywhere without it. |

## Steps

1. **Candidate.** From `main` at the commit to release:
   `tools\package.ps1 -Version <version>-rc.N` with no update channel variables set. Jordan runs
   it. Fixes land on `main` and a new candidate is cut until he says go.
2. **Docs.** `docs/CHANGELOG.md` gets the version's section and `docs/KNOWN-ISSUES.md` is brought
   up to date, in the same commit range as the release.
3. **Package the release** from the same commit, with the public channel baked in:
   ```powershell
   $env:IT3D_UPDATE_MANIFEST_URL = 'https://github.com/llampwall/hindsight/releases/latest/download/channel.json'
   $env:IT3D_UPDATE_PUBLIC_KEY   = '<public channel key, base64>'
   tools\package.ps1 -Version <version>
   ```
   Both variables or neither. Clear them afterwards so no other build inherits them.
4. **Sign the manifest** for that exe, with the public channel's signing key:
   ```powershell
   dist\hindsight.exe update-manifest --exe dist\hindsight.exe `
     --url https://github.com/llampwall/hindsight/releases/download/v<version>/hindsight.exe `
     --key <public channel key file> --out channel.json --notes "<one line>"
   ```
   The `--url` must be the exact address the exe will have as a release asset. `--key` must point at
   the public channel's own key file. Never leave `--key` off: the default key file is not the
   public channel's key. If the named file is missing, the command silently creates a NEW
   key pair instead of failing, and the manifest it signs is trusted by no installed build. The exe
   is a GUI-subsystem build: its printed output (including the "wrote channel.json" line) is not
   visible from an agent's hidden-console shell, so check `channel.json` itself rather than the
   console text.
5. **Tag and push** (after Jordan's go): `git tag v<version>`, `git push origin main v<version>`.
6. **GitHub release** `v<version>`, titled `Hindsight <version>`, with four assets:
   `hindsight-<version>-windows-amd64.zip`, `SHA256SUMS.txt`, `hindsight.exe`, `channel.json`.
   Marking it the latest release is what publishes the update: installed copies read
   `releases/latest/download/channel.json`, check its signature, and offer "Update now".
7. **Check.** Fetch the manifest URL and confirm it names the new version; open an older install
   and confirm it offers the update.

## Rules

- The signing keys live only in `%LOCALAPPDATA%\infinite-theater-3d\` on Jordan's PC. Never read,
  printed, copied or committed. The public key is not a secret, but it is passed at package time
  and is not committed either, so a source build has no channel.
- A release that should not reach installed copies yet is published as a pre-release: it does not
  become "latest", so the channel does not move.
- To pull a bad release: mark the previous good release as latest. Copies that already updated
  keep the previous exe beside the app as `hindsight.exe~`.
- The updater mechanics are in `docs/REFERENCE.md`, "Self-update channel".
