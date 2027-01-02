// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// storeCharm stores a match whose player `xuid` equips `charm`.
func storeCharm(t *testing.T, dataDir, match, xuid, charm string) {
	t.Helper()
	dir := filepath.Join(dataDir, "matches", match, "customization")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	body := `{"WeaponCores":{"WeaponCores":[{"CoreId":"br","CoreType":"WeaponBR","Themes":[
		{"IsEquipped":true,"ThemePath":"t.json","WeaponCharmPath":"` + charm + `"}]}]}}`
	if err := os.WriteFile(filepath.Join(dir, xuid+".json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

// TestCharmWearersLimitTheCharms: with a rule, only the accepted players' charms are listed, each
// player is asked about once, and the returned function puts the previous rule back.
func TestCharmWearersLimitTheCharms(t *testing.T) {
	dir := t.TempDir()
	storeCharm(t, dir, "m1", "1", "mine.json")
	storeCharm(t, dir, "m1", "2", "stranger.json")
	storeCharm(t, dir, "m2", "1", "mine-too.json")
	storeCharm(t, dir, "m2", "2", "stranger.json")
	every := []string{"mine-too.json", "mine.json", "stranger.json"}
	if got := StoredCharmPaths(dir); !slices.Equal(got, every) {
		t.Fatalf("no rule: %v, want %v", got, every)
	}
	asked := map[string]int{}
	restore := SetCharmWearers(func(xuid string) bool { asked[xuid]++; return xuid == "1" })
	defer restore()
	if got, want := StoredCharmPaths(dir), []string{"mine-too.json", "mine.json"}; !slices.Equal(got, want) {
		t.Errorf("with a rule: %v, want %v", got, want)
	}
	if asked["1"] != 1 || asked["2"] != 1 {
		t.Errorf("asked %v, want each player once", asked)
	}
	restore()
	if got := StoredCharmPaths(dir); !slices.Equal(got, every) {
		t.Errorf("rule put back: %v, want %v", got, every)
	}
}
