// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package main

// readHostSystem: no registry outside Windows; records carry the page's half only.
func readHostSystem() hostSystem { return hostSystem{} }
