// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

// LOCAL-CHANGE: this file is not upstream's (see deploy_root_local.go).

import (
	"os"
	"path/filepath"
	"testing"
)

// gamingRootOf is a .GamingRoot file naming folder, as the Xbox app writes it.
func gamingRootOf(folder string) []byte {
	raw := []byte{'R', 'G', 'B', 'X', 1, 0, 0, 0}
	for _, r := range folder {
		raw = append(raw, byte(r), 0)
	}
	return append(raw, 0, 0)
}

func TestGamingRootFolder(t *testing.T) {
	for want, raw := range map[string][]byte{
		"XboxGames":   gamingRootOf("XboxGames"),
		"Games\\Xbox": gamingRootOf("\\Games\\Xbox"),
		"":            []byte("RGBY\x01\x00\x00\x00X\x00"),
	} {
		if got := gamingRootFolder(raw); got != want {
			t.Errorf("gamingRootFolder(%q) = %q, want %q", raw, got, want)
		}
	}
	if got := gamingRootFolder(nil); got != "" {
		t.Errorf("no file: %q", got)
	}
}

// TestDeployRootInCustomFolders: Steam outside Program Files is found through its registry folder
// (the game beside it, or in a library its list names), and an Xbox install through .GamingRoot.
func TestDeployRootInCustomFolders(t *testing.T) {
	const steam = "D:\\Apps\\Steam"
	beside := filepath.Join(steam, deploySuffixSteam)
	library := filepath.Join("E:\\Lib", deploySuffixSteam)
	xbox := filepath.Join("F:\\", "Games", deployUnderXbox)
	vdf := []byte("\t\t\"path\"\t\t\"E:\\\\Lib\"\n")
	for name, c := range map[string]struct {
		disk fauxDisque
		want string
	}{
		"beside Steam":   {fauxDisque{existants: map[string]bool{beside: true}}, beside},
		"in its library": {fauxDisque{existants: map[string]bool{library: true}, fichiers: map[string][]byte{filepath.Join(steam, vdfRelDepot): vdf}}, library},
		"Xbox app, F:":   {fauxDisque{existants: map[string]bool{xbox: true}, lecteurs: []string{"F:\\"}, fichiers: map[string][]byte{filepath.Join("F:\\", gamingRootName): gamingRootOf("Games")}}, xbox},
	} {
		got, err := chercheDeployRoot(c.disk.envSimule, c.disk.existeSimule, c.disk.lectureSimule, c.disk.lecteursSimule, steam)
		if err != nil || got != c.want {
			t.Errorf("%s: %q, %v, want %q", name, got, err, c.want)
		}
	}
}

// TestStillDownloading: Steam's manifest says when the first download has not ended; an update of
// an installed game (6) and an install without a manifest (the Xbox app) do not count.
func TestStillDownloading(t *testing.T) {
	lib := t.TempDir()
	deploy := filepath.Join(lib, deploySuffixSteam)
	manifest := filepath.Join(lib, "steamapps", "appmanifest_"+steamAppID+".acf")
	if StillDownloading(deploy) {
		t.Error("no manifest: still downloading")
	}
	if err := os.MkdirAll(filepath.Dir(manifest), 0o755); err != nil {
		t.Fatal(err)
	}
	for flags, want := range map[string]bool{"1026": true, "4": false, "6": false, "": false} {
		text := "\"AppState\"\n{\n\t\"appid\"\t\t\"1240440\"\n\t\"StateFlags\"\t\t\"" + flags + "\"\n}\n"
		if err := os.WriteFile(manifest, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := StillDownloading(deploy); got != want {
			t.Errorf("StateFlags %q: %v, want %v", flags, got, want)
		}
	}
}
