# Upstream modules

The source files below are as of 2026-11-13, with the documented changes noted per module. Each retains its own `go.mod`, license and notices. The listed h1 values are the Go module zip hashes, before the documented omissions. To compare against a future tag, download its module zip with `go mod download`, extract it outside this repository, and compare its module directory with the matching directory here, accounting for these omissions.

| Directory | Upstream | Version | Zip hash | License |
| --- | --- | --- | --- | --- |
| webview_go | https://github.com/webview/webview_go | v0.0.0-20240831120633-6173450d4dd6 | `h1:VQpB2SpK88C6B5lPHTuSZKb2Qee1QWwiFlC5CKY4AW0=` | MIT (webview.h and the Go bindings; `libs/mswebview2/include/WebView2.h` is Microsoft's own SDK header, 3-Clause BSD, see `libs/mswebview2/LICENSE`) |

The film decoder (https://github.com/JGtm/halo-infinite-film-decoder, AGPL-3.0), the map-images module
(https://github.com/JGtm/halo-infinite-map-images, AGPL-3.0) and the files-reader module
(https://github.com/JGtm/halo-infinite-files-reader, GPL-3.0-only as a whole, `ooz` included) are no
longer vendored here: `go.mod` requires the published modules at v1.6.1, v1.5.0 and v1.3.0, with no
`replace`. What the application kept for itself from the old copies lives in `internal/build` (the
victory score table of `score_target.go`, the kill causes of `kill_causes.go`), `internal/mapexport`
(the world mesh collection and glTF export, with the tag readers that serve them; the notes of
what it decided and measured are in [docs/MAPEXPORT.md](../docs/MAPEXPORT.md)) and
`internal/gameroot` (the location of the game). The license and notice of each of the three modules
ship in the release folder, taken from the published module the build linked
(`tools/package.ps1`).

The files-reader module compiles `ooz` with cgo, so the build requires a C/C++ toolchain.

`webview_go` uses cgo (a C++ toolchain) on every platform; the app window needs it on Windows
only. Replaced `jchv/go-webview2` (a hand-written Go COM binding to WebView2): making the app
window per-monitor DPI aware (manifest `dpiAwareness` or a runtime
`SetProcessDpiAwarenessContext` call) crashed that binding's controller-creation callback with a
nil `*ICoreWebView2Controller` despite a success HRESULT (`pkg/edge/chromium.go`'s
`CreateCoreWebView2ControllerCompleted`, 7 launches of 7); reading its vtable thunk and callback
registration found no small, provable fix, so the window now goes through this official library
instead, which declares PerMonitorV2 itself and handles `WM_DPICHANGED`/`WM_GETDPISCALEDSIZE`.

- `libs/webview/include/webview.h` (LOCAL-CHANGE): `win32_edge_engine::embed` reads
  `WEBVIEW2_USER_DATA_FOLDER` (via `GetEnvironmentVariableW`) and uses it verbatim when the host
  process set it, instead of always computing a folder from `CSIDL_APPDATA` plus the running
  exe's own file name. Upstream's computed folder is a brand-new WebView2 (Chromium) profile for
  any exe name or location this library has not been run from before, and a first-time profile on
  this project's build machine makes a Windows blank-password logon check that must never run
  against an unplanned folder (see the global operating rules). The app sets
  `WEBVIEW2_USER_DATA_FOLDER` itself (`cmd/infinite-theater-3d/window_windows.go`) to its one
  fixed folder before creating the window; this change only makes the library honor it.
- `libs/webview/include/webview.h` (LOCAL-CHANGE): `webview2_com_handler` also handles
  `ProcessFailed` (a constexpr `IID_ICoreWebView2ProcessFailedEventHandler`, its `QueryInterface`
  case, `add_ProcessFailed`, and the handler). When the page's render process exits (out of
  memory on a large map, 2026-11-18), the window navigates to its address without the fragment,
  the app's match list, instead of staying blank and frozen until a restart. A plain `Reload`
  would reopen the route that crashed; an unresponsive renderer is left alone.
- `webview.cc` (LOCAL-CHANGE): a revision comment for `webview.h`. Go's build cache hashes only
  this package's own folder, so an edit to the header alone silently reuses the stale compiled
  object: bump the revision line with every local edit of `webview.h`.
- Everything else is unmodified: `go.sum` is empty upstream (no dependencies) and is copied as
  such; `examples/`, `webview_test.go`, `CHANGELOG.md`, `README.md`, `.github/` and `.gitignore`
  are omitted (not needed to build).

`basisu/` holds Binomial's Basis Universal encoder and transcoder (https://github.com/BinomialLLC/basis_universal,
commit `99f52d63aa6799cbdaecfe977111dc5ec3b31d47` of 2026-09-01, Go proxy pseudo-version
`v0.0.0-20260901040812-99f52d63aa67`, zip hash `h1:A+TqLPfBibFIO6wxZyjb3rYlCk/Rzu+En46WIXQhExA=`,
Apache-2.0; bundled Zstandard under its BSD license, see `basisu/zstd/LICENSE` and `basisu/LICENSES/`).
It is not a Go module: `internal/basisu` compiles its translation units with cgo (one `u_*.cpp`
per upstream `.cpp`, each a single `#include`) and wraps them in a small C surface. Only these
upstream paths are kept, unmodified: `encoder/`, `transcoder/`, `zstd/zstd.c`, `zstd/zstd.h`,
`zstd/zstd_errors.h`, `zstd/LICENSE`, `LICENSE`, `NOTICE`, `LICENSES/`, `README.md`. Omitted: the
command-line tool, examples, the WebGL/WASM and Python builds, OpenCL kernels' build files, test
images and `zstd/zstddeclib.c`.

`meshoptimizer/` holds Arseny Kapoulkine's meshoptimizer (https://github.com/zeux/meshoptimizer,
tag `v1.3`, commit `9e1f07b159d3cb777f1c67ed31fc11fd117986f4` of 2026-09-25, MIT), taken from the
release's source archive `https://github.com/zeux/meshoptimizer/archive/refs/tags/v1.3.tar.gz`
(SHA-256 `ca4f47d451201593904b9e3067fa54b65db94bc34ab5173864950862b748a145`). It is not a Go
module: `internal/meshopt` compiles its translation units with cgo (one `u_*.cpp` per upstream
`.cpp`, each a single `#include`), and `internal/geocompress` uses them to write
`EXT_meshopt_compression`. Only these upstream paths are kept, unmodified: `src/meshoptimizer.h`,
`src/allocator.cpp`, `src/vertexcodec.cpp`, `src/indexcodec.cpp`, `src/vertexfilter.cpp`,
`LICENSE.md`, `README.md`. Omitted: the rest of `src/` (simplifier, clusterizer, optimizers), the
`gltf/` packer, the JavaScript decoders (the viewer uses the copy three.js ships), `js/`, `demo/`,
`tools/`, `extern/` and the build files.

`ww2ogg/` holds no code: only the license text and the notice of ww2ogg by hcs
(https://github.com/hcs64/ww2ogg, commit `14ed9b0`, BSD-3-Clause style), which
`internal/wwvorbis` ports to Go to repack the announcer's Wwise Vorbis voice lines into Ogg,
and whose aoTuV packed codebook library it embeds unmodified. See
[ww2ogg/NOTICE.md](ww2ogg/NOTICE.md).
