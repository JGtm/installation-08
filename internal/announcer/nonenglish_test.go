// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package announcer

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// writePack writes a fake package file of the given size under root/lang.
func writePack(t *testing.T, root, lang, file string, size int) {
	t.Helper()
	dir := filepath.Join(root, lang)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, file), make([]byte, size), 0o600); err != nil {
		t.Fatal(err)
	}
}

// TestDiscoverLanguageSiblingOnlyEnglish — an English folder holding only a sibling announcer
// package (no base package) must not win over the French folder that holds the base package:
// reading it is what failed the French tester's first line.
func TestDiscoverLanguageSiblingOnlyEnglish(t *testing.T) {
	root := t.TempDir()
	writePack(t, root, "English(US)", "sb_001_vo_mul_mp_announcer_patch.pck", 8)
	writePack(t, root, "French(France)", MainPackage, 8)
	writePack(t, root, "French(France)", "sb_001_vo_mul_mp_announcer_patch.pck", 8)
	name, _, err := DiscoverLanguage(context.Background(), root, "")
	if err != nil || name != "French(France)" {
		t.Fatalf("name %q err %v", name, err)
	}
}

// TestDiscoverLanguagePreferredWins — the game's own language setting wins over English when both
// folders hold the base package, and loses to a complete folder when it has none.
func TestDiscoverLanguagePreferredWins(t *testing.T) {
	root := t.TempDir()
	writePack(t, root, "English(US)", MainPackage, 8)
	writePack(t, root, "French(France)", MainPackage, 8)
	writePack(t, root, "German", "sb_001_vo_ai_mp_announcer_kothcy21q4.pck", 8)
	if name, _, err := DiscoverLanguage(context.Background(), root, "French(France)"); err != nil || name != "French(France)" {
		t.Fatalf("preferred French: %q %v", name, err)
	}
	if name, _, err := DiscoverLanguage(context.Background(), root, "German"); err != nil || name != "English(US)" {
		t.Fatalf("preferred German without base package: %q %v", name, err)
	}
}

// TestDiscoverLanguageNoBasePackageLargest — with no base package anywhere, the folder with the
// most announcer bytes is read (its lines build, the rest are skipped).
func TestDiscoverLanguageNoBasePackageLargest(t *testing.T) {
	root := t.TempDir()
	writePack(t, root, "English(US)", "sb_001_vo_mul_mp_announcer_patch.pck", 8)
	writePack(t, root, "French(France)", "sb_001_vo_ai_mp_announcerstacker.pck", 64)
	if name, _, err := DiscoverLanguage(context.Background(), root, ""); err != nil || name != "French(France)" {
		t.Fatalf("name %q err %v", name, err)
	}
}

// TestSteamLanguageFolder — the Steam app manifest's language maps to the game's sound folder,
// read only from a Steam library layout.
func TestSteamLanguageFolder(t *testing.T) {
	lib := t.TempDir()
	deploy := filepath.Join(lib, "steamapps", "common", "Halo Infinite", "deploy")
	if err := os.MkdirAll(deploy, 0o750); err != nil {
		t.Fatal(err)
	}
	if got := SteamLanguageFolder(deploy); got != "" {
		t.Fatalf("no manifest: %q", got)
	}
	acf := "\"AppState\"\n{\n\t\"appid\"\t\t\"1240440\"\n\t\"UserConfig\"\n\t{\n\t\t\"language\"\t\t\"french\"\n\t}\n}\n"
	if err := os.WriteFile(filepath.Join(lib, "steamapps", "appmanifest_1240440.acf"), []byte(acf), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := SteamLanguageFolder(deploy); got != "French(France)" {
		t.Fatalf("french manifest: %q", got)
	}
	if got := SteamLanguageFolder(filepath.Join(lib, "XboxGames", "Halo Infinite", "Content", "deploy")); got != "" {
		t.Fatalf("xbox layout: %q", got)
	}
	if got := steamLanguageFolderOf([]byte(`"language" "klingon"`)); got != "" {
		t.Fatalf("unknown language: %q", got)
	}
}

// TestExtractSkipsLineWithMissingMedia — a line whose media no package or bank holds is skipped
// and reported, the extraction succeeds, and the manifest is written without it.
func TestExtractSkipsLineWithMissingMedia(t *testing.T) {
	c := &Catalog{Lines: map[uint32]Line{
		StringID("10seconds"): {Vocalization: StringID("10seconds"), Takes: []Take{{Bank: "sb_001_vo_ai_mp_announcer", Event: 1, MediaIDs: []uint32{570394152}}}},
	}, embedded: map[uint32][]byte{}}
	out := t.TempDir()
	res, err := Extract(context.Background(), c, ExtractOptions{Names: []string{"10seconds", "doublekill"}, OutDir: out, Language: "fr", GameLanguage: "French(France)"})
	if err != nil {
		t.Fatalf("a missing media failed the extraction: %v", err)
	}
	if len(res.Skipped) != 1 || res.Skipped[0] != "10seconds" {
		t.Fatalf("skipped %v", res.Skipped)
	}
	if len(res.Missing) != 1 || res.Missing[0] != "doublekill" {
		t.Fatalf("missing %v", res.Missing)
	}
	raw, err := os.ReadFile(filepath.Join(out, ManifestName))
	if err != nil {
		t.Fatal(err)
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	if _, ok := m.Lines["10seconds"]; ok || m.Version != ManifestVersion {
		t.Fatalf("manifest %+v", m)
	}
}
