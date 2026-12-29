// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

// LOCAL-CHANGE: this file is not upstream's (see deploy_root_local.go).

import (
	"path/filepath"

	"golang.org/x/sys/windows/registry"
)

// steamRegistryRoots is Steam's install folder as Steam records it in the registry; empty when
// Steam is not installed.
func steamRegistryRoots() []string {
	var roots []string
	for _, at := range []struct {
		key         registry.Key
		path, value string
	}{
		{registry.CURRENT_USER, `Software\Valve\Steam`, "SteamPath"},
		{registry.LOCAL_MACHINE, `SOFTWARE\WOW6432Node\Valve\Steam`, "InstallPath"},
	} {
		k, err := registry.OpenKey(at.key, at.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		if dir, _, err := k.GetStringValue(at.value); err == nil && dir != "" {
			roots = append(roots, filepath.Clean(dir))
		}
		k.Close()
	}
	return roots
}
