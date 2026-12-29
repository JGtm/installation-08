// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package himap

// LOCAL-CHANGE: this file is not upstream's (see deploy_root_local.go).

func steamRegistryRoots() []string { return nil }
