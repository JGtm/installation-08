// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// game_install.go — whether the installed game can be built from, and the words when it cannot.

import (
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"

	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// gameProblem is why nothing can be built from the game install, in the setup screen's words, or
// "" when it can. game is the --game folder ("" finds the install).
func gameProblem(game string) string {
	if !weaponicons.GameRootFound(game) {
		return "Halo Infinite not found: install it with Steam or the Xbox app, then Retry"
	}
	root := game
	if root == "" {
		root, _ = himap.DeployRoot()
	}
	if himap.StillDownloading(root) {
		return "Halo Infinite is still downloading in Steam: Retry once it is done"
	}
	return ""
}
