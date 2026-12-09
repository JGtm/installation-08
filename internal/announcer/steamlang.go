// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package announcer

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// SteamAppID is Halo Infinite's Steam app id (the install's steam_appid.txt and
// appmanifest_1240440.acf).
const SteamAppID = "1240440"

// steamLanguageFolders maps Steam's language codes to the game's sound language folders. The
// folder names are the ones an install carries under Sound\win (confirmed on an English Steam
// install: all twelve are present); the Steam codes are Steam's own API language codes.
var steamLanguageFolders = map[string]string{
	"english": "English(US)", "french": "French(France)", "german": "German", "italian": "Italian",
	"spanish": "Spanish(Spain)", "latam": "Spanish(Mexico)", "brazilian": "Portuguese(Brazil)",
	"russian": "Russian", "japanese": "Japanese", "koreana": "Korean",
	"schinese": "Chinese(PRC)", "tchinese": "Chinese(Taiwan)",
}

var steamLanguageField = regexp.MustCompile(`"language"\s+"([A-Za-z]+)"`)

// SteamLanguageFolder returns the sound language folder of the game's language setting in a
// Steam install (the app manifest's "language" field, e.g. "french" -> "French(France)"), or ""
// when the install is not Steam's, the manifest is unreadable, or the language has no folder.
// deployRoot is <library>/steamapps/common/Halo Infinite/deploy.
func SteamLanguageFolder(deployRoot string) string {
	common := filepath.Dir(filepath.Dir(deployRoot))
	if !strings.EqualFold(filepath.Base(common), "common") {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(common), "appmanifest_"+SteamAppID+".acf"))
	if err != nil {
		return ""
	}
	return steamLanguageFolderOf(raw)
}

// steamLanguageFolderOf reads the first "language" field of an app manifest.
func steamLanguageFolderOf(manifest []byte) string {
	m := steamLanguageField.FindSubmatch(manifest)
	if m == nil {
		return ""
	}
	return steamLanguageFolders[strings.ToLower(string(m[1]))]
}
