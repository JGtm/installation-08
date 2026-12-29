// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

// LOCAL-CHANGE: this file is not upstream's. It finds an install outside the default folders (Steam
// from its registry entry, the Xbox app from the file it keeps on each drive), and tells a game
// that Steam is still downloading from an installed one.

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"
)

// gamingRootName is the file the Xbox app keeps at the root of each drive it installs to.
const gamingRootName = ".GamingRoot"

// deployUnderXbox is the game's deploy folder under the Xbox app's install folder.
const deployUnderXbox = "Halo Infinite" + string(os.PathSeparator) + "Content" + string(os.PathSeparator) + "deploy"

// gamingRootFolder reads the install folder a .GamingRoot file names: "RGBX", a uint32 (1), then
// the folder's path on that drive in UTF-16, ended by a zero. "" for anything else.
func gamingRootFolder(raw []byte) string {
	const head = 8
	if len(raw) < head || !bytes.HasPrefix(raw, []byte("RGBX")) {
		return ""
	}
	var units []uint16
	for i := head; i+1 < len(raw); i += 2 {
		u := binary.LittleEndian.Uint16(raw[i:])
		if u == 0 {
			break
		}
		units = append(units, u)
	}
	return strings.Trim(string(utf16.Decode(units)), `\/`)
}

// steamAppID is Halo Infinite's id on Steam.
const steamAppID = "1240440"

// steamFullyInstalled is the bit of a manifest's StateFlags Steam sets once an app's files are
// all there. It stays set while a later update waits or downloads.
const steamFullyInstalled = 4

// StillDownloading reports whether Steam has not finished the first download of the install at
// deployRoot. False for an Xbox install, and whenever Steam's manifest says nothing about it.
func StillDownloading(deployRoot string) bool {
	// <library>/steamapps/common/Halo Infinite/deploy
	apps := filepath.Dir(filepath.Dir(filepath.Dir(deployRoot)))
	raw, err := os.ReadFile(filepath.Join(apps, "appmanifest_"+steamAppID+".acf"))
	if err != nil {
		return false
	}
	flags, ok := manifestStateFlags(raw)
	return ok && flags&steamFullyInstalled == 0
}

// manifestStateFlags reads "StateFlags" from a Steam app manifest.
func manifestStateFlags(raw []byte) (int, bool) {
	for _, line := range strings.Split(string(raw), "\n") {
		parts := strings.Split(strings.TrimSpace(line), `"`)
		if len(parts) == 5 && parts[1] == "StateFlags" {
			flags, err := strconv.Atoi(parts[3])
			return flags, err == nil
		}
	}
	return 0, false
}
