// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

// host_gamefolder.go - the game files the generated routes read on demand, read from the host's
// game folder only. Written by hand: tools/genhostserver never touches it.

import "github.com/llampwall/infinite-theater-3d/internal/displaylut"

// readHDROutput is displaylut.ReadHDROutput; a variable so a test can see what it is asked.
var readHDROutput = displaylut.ReadHDROutput

// bindGameReads makes the display LUT's read one of game, and none without a game: an empty folder
// would otherwise look for an installed game. The returned function puts the app's read back.
func bindGameReads(game string) func() {
	old := displayLUTRead
	forget := func() {
		displayLUTCache.Lock()
		defer displayLUTCache.Unlock()
		displayLUTCache.body, displayLUTCache.size = nil, 0
	}
	forget() // the process keeps the cube: another host's game may have filled it
	displayLUTRead = func() (displaylut.Cube, error) {
		if game == "" {
			return displaylut.Cube{}, errGameUnavailable
		}
		return readHDROutput(game)
	}
	return func() { displayLUTRead = old; forget() }
}
