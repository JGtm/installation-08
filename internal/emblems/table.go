// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package emblems

// Ported from the Library: P:\software\infinite-library\internal\viewer\nameplate_table.txt and
// the table reader of server_armor_nameplate_game.go.
//
// A player's appearance names a Spartan emblem item; its ThemeName is the key of the square emblem
// in the `embl` tag (HashName(<name>+"_emblem")). The nameplate is another record of that tag,
// keyed HashName(<name>+"_nameplate"), and the item does not carry the name, so the table pairs
// each square emblem key with its nameplate key: "<square key> <nameplate key>", 8 hex digits
// each, one pair per line. The Library built it once from the game files and the item cache (a
// pair is named, or, for an emblem no name reaches, the record that follows the square emblem in
// the tag when it is a nameplate no named emblem claims). Halo Infinite's content no longer
// changes, so the table does not go stale.

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"
)

//go:embed nameplate_table.txt
var nameplateTableText string

// parseNameplateTable reads the pairs; blank lines and lines starting with '#' are skipped.
func parseNameplateTable(text string) (map[uint32]uint32, error) {
	out := map[uint32]uint32{}
	for n, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		f := strings.Fields(line)
		if len(f) != 2 {
			return nil, fmt.Errorf("emblems: nameplate table line %d: %q", n+1, line)
		}
		sq, err1 := strconv.ParseUint(f[0], 16, 32)
		np, err2 := strconv.ParseUint(f[1], 16, 32)
		if err1 != nil || err2 != nil {
			return nil, fmt.Errorf("emblems: nameplate table line %d: %q", n+1, line)
		}
		out[uint32(sq)] = uint32(np)
	}
	return out, nil
}
