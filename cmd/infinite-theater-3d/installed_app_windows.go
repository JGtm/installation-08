// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"errors"
	"path/filepath"

	"golang.org/x/sys/windows/registry"
)

// markInstalledVersion sets the installer entry's DisplayVersion to version when the entry
// exists and its InstallLocation is exe's folder. No entry, or an entry for another folder, is
// not an error: the copy was not installed by the installer.
func markInstalledVersion(exe, version string) error {
	k, err := registry.OpenKey(registry.CURRENT_USER, installerUninstallKey(), registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	defer k.Close()
	loc, _, err := k.GetStringValue("InstallLocation")
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	if !sameInstallDir(loc, filepath.Dir(exe)) {
		return nil
	}
	return k.SetStringValue("DisplayVersion", version)
}
