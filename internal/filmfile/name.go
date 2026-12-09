// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package filmfile

import (
	"path/filepath"
	"regexp"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/refdata"
)

// A server names its film `asq_<mode>-<variant>_<module>_<build>_<guid>.temp`, for example
// `asq_Slayer-Default_ctf_bazaar_6.10026.19225.0_bd8aaaf8-e00c-4c3e-8306-3100f3e22e77.film`
// (read on the server's autosave folder, 2026-12-04). The film's header carries no map asset id
// and no match id (the Library's film-format research, section 3), so both come from the name.

var guidSuffix = regexp.MustCompile(`_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$`)

// MatchIDOfName returns the GUID at the end of a server film name, lowercased; "" when the name
// does not end with a whole GUID (a renamed copy).
func MatchIDOfName(name string) string {
	stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
	m := guidSuffix.FindStringSubmatch(stem)
	if m == nil {
		return ""
	}
	return strings.ToLower(m[1])
}

// MapOfName returns the display name of the native map whose module key appears in the film name
// between underscores (the identity table has one native map per module). The longest module
// found wins, so `ctf_bazaar` beats a shorter key it contains. False when none appears.
func MapOfName(name string) (mapName, module string, ok bool) {
	stem := "_" + strings.TrimSuffix(filepath.Base(name), filepath.Ext(name)) + "_"
	for _, id := range refdata.AllMapIdentities() {
		if id.Module == "" || id.Canvas != "" {
			continue
		}
		if strings.Contains(stem, "_"+id.Module+"_") && len(id.Module) > len(module) {
			mapName, module, ok = id.Name, id.Module, true
		}
	}
	return mapName, module, ok
}
