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

// InstallerAppID is the installer's identity (a GUID without braces), the same value
// tools\package.ps1 passes to the installer as -DAppId: the exe's Installed-apps entry
// and the installer's AppId come from one id, so the self-updater finds the entry its
// own installer wrote. A variant build's package passes its own (-AppId), and the two
// builds keep their own entries. Packaging sets it with `-ldflags -X
// main.InstallerAppID=<guid>` (tools\package.ps1); the value below is the default
// build's.
var InstallerAppID = "9B6C1F2E-4D7A-4E3B-9C58-2A0D6E7F4C11"

// installerUninstallKey is the per-user Uninstall key Inno Setup writes for
// tools/installer.iss (its AppId plus Inno's `_is1` suffix).
func installerUninstallKey() string {
	return `Software\Microsoft\Windows\CurrentVersion\Uninstall\{` + InstallerAppID + `}_is1`
}

// sameInstallDir reports whether the entry's InstallLocation (Inno writes it with a trailing
// backslash) names exeDir. Windows paths compare case-insensitively.
func sameInstallDir(installLocation, exeDir string) bool {
	loc := strings.TrimSpace(installLocation)
	if loc == "" || exeDir == "" {
		return false
	}
	return strings.EqualFold(filepath.Clean(loc), filepath.Clean(exeDir))
}
