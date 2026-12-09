// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// variant.go — a build variant: a second packaged build of the app that runs beside the default
// one at the same time (tools\package.ps1 -Variant ...). The packaging sets these with
// `-ldflags -X main.<Name>=<value>`; an empty value keeps the default build exactly as it was.
//
// What a variant changes, and why each must differ for two copies to run together:
//   - the data folder (<base>\data-<id> beside <base>\data): the folder's server.lock admits one
//     server (serve_launch.go), and map, weapon and variant builds lock within one process only
//     (variantroutes.go variantBuildLocks), so the two builds never share build caches, logs or
//     settings.
//   - the match store is NOT split: a variant opens the default build's store (matchStoreHome),
//     so a match fetched or imported in one shows in the other. Its writes are cross-process safe
//     (internal/store/storelock.go).
//   - the WebView2 profile (webview2-<id>) and the saved window placement beside it.
//   - the default HTTP port and DevTools port, and the window title.
//   - environment overrides that must differ per build are read with an _<ID> suffix
//     (variantEnv): IT3D_DATA_DIR_<ID>, IT3D_DEVTOOLS_PORT_<ID>. The match store variable
//     (IT3D_MATCHES_DIR) is shared on purpose.

import (
	"os"
	"path/filepath"
	"strings"
)

var (
	// VariantID names the variant ("" for the default build): lowercase letters, digits and dashes.
	VariantID = ""
	// VariantTitle is the window's name ("" keeps appDisplayName).
	VariantTitle = ""
	// VariantPort is the default HTTP port ("" keeps 8177).
	VariantPort = ""
	// VariantDevToolsPort is the DevTools port the window opens when no variable names one
	// ("" opens none by default).
	VariantDevToolsPort = ""
)

// defaultHTTPPort is the default build's port.
const defaultHTTPPort = "8177"

// variantSuffix is "-<id>" for a variant, "" for the default build.
func variantSuffix() string {
	if id := strings.TrimSpace(VariantID); id != "" {
		return "-" + id
	}
	return ""
}

// variantEnv reads an environment override: name itself for the default build, name_<ID> for a
// variant, so one user variable set for the default build does not steer the variant too.
func variantEnv(name string) string {
	if id := strings.TrimSpace(VariantID); id != "" {
		return os.Getenv(name + "_" + strings.ToUpper(strings.ReplaceAll(id, "-", "_")))
	}
	return os.Getenv(name)
}

// appTitleName is the window's name: the variant's title, else appDisplayName.
func appTitleName() string {
	if t := strings.TrimSpace(VariantTitle); t != "" {
		return t
	}
	return appDisplayName
}

// defaultServeAddr is the default listen address: loopback on the variant's port or 8177.
func defaultServeAddr() string {
	port := strings.TrimSpace(VariantPort)
	if port == "" {
		port = defaultHTTPPort
	}
	return "127.0.0.1:" + port
}

// storeHome is the data folder whose match store (and Match storage setting) this build uses;
// set by dataDirFor. Empty means the data folder itself.
var storeHome string

// matchStoreHome is the data folder the match store resolves from: for a variant on its
// derived data folder, the default build's data folder beside it; otherwise dataDir.
func matchStoreHome(dataDir string) string {
	if storeHome != "" && filepath.Clean(dataDir) != filepath.Clean(storeHome) {
		return storeHome
	}
	return dataDir
}
