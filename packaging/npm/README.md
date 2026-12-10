# halo-hindsight

Starts [Hindsight](https://github.com/llampwall/hindsight) from a terminal:

```
npx halo-hindsight
```

Hindsight runs on Windows x64 only. The package holds no program of its own. On the first run
it reads the latest release of `llampwall/hindsight` on GitHub, downloads its `hindsight.exe`,
checks the file's SHA-256 against the digest GitHub publishes for that release asset, and starts
it. If the hash is missing or does not match, the download is deleted and nothing runs.

The exe is installed for the current user in `%LOCALAPPDATA%\infinite-theater-3d\bin` (set
`HINDSIGHT_HOME` to use another folder). Later runs start that copy, which updates itself, so
the launcher does not download again unless you pass `--reinstall`.

Options:

- `--no-launch`: download and verify only, then print the exe's path
- `--reinstall`: download the latest release again over the installed exe
- `--version`: print the launcher's version
- `--help`: print the help

`hindsight.exe` is not code signed. Windows Smart App Control, where it is turned on, may still
block it.

Requires Node.js 18 or later. License: AGPL-3.0-only.
