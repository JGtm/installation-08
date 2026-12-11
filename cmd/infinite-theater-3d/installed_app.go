// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// installed_app.go — the installer's Installed-apps entry. tools/installer.iss (Inno Setup)
// registers Hindsight for the user under
// HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<AppId>_is1. The self-updater swaps
// the exe in place without the installer, so after a successful update it sets that entry's
// DisplayVersion to the new version (markInstalledVersion, Windows only) when the entry's
// InstallLocation is the running exe's folder. A copy run from anywhere else (an npx fallback
// install, a dev build, dist\) never touches the entry.

package main

import (
	"path/filepath"
	"strings"
)

// installerUninstallKey is the per-user Uninstall key Inno Setup writes for tools/installer.iss
// (its AppId plus Inno's `_is1` suffix).
const installerUninstallKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\{9B6C1F2E-4D7A-4E3B-9C58-2A0D6E7F4C11}_is1`

// sameInstallDir reports whether the entry's InstallLocation (Inno writes it with a trailing
// backslash) names exeDir. Windows paths compare case-insensitively.
func sameInstallDir(installLocation, exeDir string) bool {
	loc := strings.TrimSpace(installLocation)
	if loc == "" || exeDir == "" {
		return false
	}
	return strings.EqualFold(filepath.Clean(loc), filepath.Clean(exeDir))
}
