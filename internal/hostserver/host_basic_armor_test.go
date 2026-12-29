// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/armor"
)

// libraryWith writes a piece library index that holds the given theme core keys, each with one
// helmet region, and returns the library folder.
func libraryWith(t *testing.T, cores ...string) string {
	t.Helper()
	type region struct {
		Region      string `json:"region"`
		Permutation string `json:"permutation"`
	}
	type theme struct {
		Name        string   `json:"name"`
		Permutation string   `json:"permutation"`
		Read        bool     `json:"read"`
		BaseRegions []region `json:"base_regions"`
	}
	doc := struct {
		Schema int     `json:"schema"`
		Themes []theme `json:"themes"`
	}{Schema: 5}
	for _, c := range cores {
		doc.Themes = append(doc.Themes, theme{Name: "t" + c, Permutation: c, Read: true,
			BaseRegions: []region{{"e5f7f02b", c}, {"0d75f26e", c}}})
	}
	dir := t.TempDir()
	body, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), body, 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

// fixedDir is a pieces folder that does not move.
func fixedDir(dir string) func() string { return func() string { return dir } }

// allBasicCores is every core the basics are drawn from.
func allBasicCores() []string {
	out := make([]string, len(basicCores))
	copy(out, basicCores)
	return out
}

func realArmorOf(xuid string) armor.Spartan {
	return armor.Spartan{XUID: xuid, Status: armor.StatusArmor,
		Manifest:       &armor.Manifest{CoreID: "real-" + xuid, ConfigHash: "real-" + xuid, Regions: []armor.Region{}, Attachments: []armor.Attachment{}, Emblems: []armor.Emblem{}},
		WeaponCoatings: []armor.WeaponCoating{{ModelKey: "w", StyleKey: "s"}}}
}

func spartansHandler(players ...armor.Spartan) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, armor.Spartans{MatchID: "m", Players: players})
	})
}

func spartansOf(t *testing.T, h http.Handler) armor.Spartans {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/matches/m/spartans", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var out armor.Spartans
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestBasicArmorDressedPlayerKeepsRealArmor(t *testing.T) {
	inner := spartansHandler(realArmorOf("1"))
	h := withBasicArmor(fixedDir(libraryWith(t, allBasicCores()...)), func(x string) bool { return x == "1" }, inner)
	got := spartansOf(t, h).Players[0]
	if got.Manifest == nil || got.Manifest.CoreID != "real-1" || len(got.WeaponCoatings) != 1 {
		t.Fatalf("a dressed player lost their armor: %+v", got)
	}
}

func TestBasicArmorStrangerGetsABasicWithoutWeaponCoatings(t *testing.T) {
	h := withBasicArmor(fixedDir(libraryWith(t, allBasicCores()...)), func(string) bool { return false }, spartansHandler(realArmorOf("42")))
	got := spartansOf(t, h).Players[0]
	if got.Status != armor.StatusArmor || got.Manifest == nil || got.XUID != "42" {
		t.Fatalf("a stranger got no basic: %+v", got)
	}
	if got.Manifest.CoreID == "real-42" || len(got.WeaponCoatings) != 0 || got.Manifest.Coating != nil || got.Manifest.Visor != nil {
		t.Fatalf("a stranger kept something of their own: %+v", got)
	}
	if len(got.Manifest.Regions) == 0 || got.Manifest.Attachments == nil || got.Manifest.Emblems == nil {
		t.Fatalf("a basic must list its regions and carry empty (not null) lists: %+v", got.Manifest)
	}
	for _, r := range got.Manifest.Regions {
		if r.Source != "theme" || r.RegionKey == "" || r.PermutationKey == "" {
			t.Fatalf("region %+v is not a theme base region", r)
		}
	}
}

func TestBasicArmorIsStablePerXuidAndSpreadOverTheSet(t *testing.T) {
	dir := libraryWith(t, allBasicCores()...)
	players := make([]armor.Spartan, 0, 300)
	for i := 0; i < 300; i++ {
		players = append(players, realArmorOf(fmt.Sprintf("%d", 2000000000000000+i*7919)))
	}
	none := func(string) bool { return false }
	first := spartansOf(t, withBasicArmor(fixedDir(dir), none, spartansHandler(players...)))
	again := spartansOf(t, withBasicArmor(fixedDir(dir), none, spartansHandler(players...)))
	seen := map[string]int{}
	for i, p := range first.Players {
		if p.Manifest.ConfigHash != again.Players[i].Manifest.ConfigHash {
			t.Fatalf("player %s changed basic between two requests", p.XUID)
		}
		seen[p.Manifest.ConfigHash]++
	}
	if len(seen) != len(basicCores) {
		t.Fatalf("basics used: %d of %d (%v)", len(seen), len(basicCores), seen)
	}
	for hash, n := range seen {
		if n < 300/len(basicCores)/3 {
			t.Errorf("basic %s is badly under-used: %d of 300", hash, n)
		}
	}
	if n := len(basicCores); n < 4 || n > 6 {
		t.Errorf("the basic set holds %d armors, want 4 to 6", n)
	}
}

func TestBasicArmorNilFunctionChangesNothing(t *testing.T) {
	inner := spartansHandler(realArmorOf("9"))
	h := withBasicArmor(fixedDir(libraryWith(t, allBasicCores()...)), nil, inner)
	got := spartansOf(t, h).Players[0]
	if got.Manifest == nil || got.Manifest.CoreID != "real-9" || len(got.WeaponCoatings) != 1 {
		t.Fatalf("a nil function must leave the armor alone: %+v", got)
	}
}

func TestBasicArmorBotsAndExistingFallbackStayDefault(t *testing.T) {
	bot := armor.Spartan{Status: armor.StatusDefault, Reason: armor.ReasonBot}
	failed := armor.Spartan{XUID: "5", Status: armor.StatusDefault, Reason: armor.ReasonAPIError}
	h := withBasicArmor(fixedDir(libraryWith(t, allBasicCores()...)), func(string) bool { return false }, spartansHandler(bot, failed))
	got := spartansOf(t, h)
	if got.Players[0].Status != armor.StatusDefault || got.Players[0].Reason != armor.ReasonBot || got.Players[0].Manifest != nil {
		t.Errorf("bot changed: %+v", got.Players[0])
	}
	if got.Players[1].Status != armor.StatusDefault || got.Players[1].Reason != armor.ReasonAPIError || got.Players[1].Manifest != nil {
		t.Errorf("existing fallback changed: %+v", got.Players[1])
	}
}

func TestBasicArmorWithoutLibraryStrangerWearsTheDefaultArmor(t *testing.T) {
	h := withBasicArmor(fixedDir(t.TempDir()), func(string) bool { return false }, spartansHandler(realArmorOf("7")))
	got := spartansOf(t, h).Players[0]
	if got.Status != armor.StatusDefault || got.Manifest != nil || len(got.WeaponCoatings) != 0 || got.Reason == "" {
		t.Fatalf("a stranger must wear the default armor when no basic exists: %+v", got)
	}
}

func TestBasicArmorFollowsTheLibraryWhenItChanges(t *testing.T) {
	dir := libraryWith(t, basicCores[0])
	none := func(string) bool { return false }
	h := withBasicArmor(fixedDir(dir), none, spartansHandler(realArmorOf("8")))
	if got := spartansOf(t, h).Players[0]; got.Manifest == nil || got.Manifest.CoreID != "basic-"+basicCores[0] {
		t.Fatalf("one-basic library: %+v", got)
	}
	if err := os.Remove(filepath.Join(dir, "index.json")); err != nil {
		t.Fatal(err)
	}
	if got := spartansOf(t, h).Players[0]; got.Status != armor.StatusDefault {
		t.Fatalf("library gone, stranger must be default: %+v", got)
	}
}

func TestBasicArmorOtherRoutesPassUntouched(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusTeapot, map[string]string{"p": r.URL.Path})
	})
	h := withBasicArmor(fixedDir(libraryWith(t)), func(string) bool { return false }, inner)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/matches/m/other", nil))
	if rec.Code != http.StatusTeapot {
		t.Fatalf("status %d", rec.Code)
	}
}

func TestBasicArmorErrorAnswerIsForwarded(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "match_not_found"})
	})
	h := withBasicArmor(fixedDir(libraryWith(t, allBasicCores()...)), func(string) bool { return false }, inner)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/matches/m/spartans", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
}

// The pieces folder is resolved at each read: a library built after the server opened, in another
// folder, is the one read.
func TestBasicArmorFollowsTheFolderTheLibraryMovesTo(t *testing.T) {
	old, built := libraryWith(t, basicCores[0]), libraryWith(t, basicCores[1])
	dir := old
	h := withBasicArmor(func() string { return dir }, func(string) bool { return false }, spartansHandler(realArmorOf("8")))
	if got := spartansOf(t, h).Players[0]; got.Manifest == nil || got.Manifest.CoreID != "basic-"+basicCores[0] {
		t.Fatalf("old folder: %+v", got)
	}
	dir = built
	if got := spartansOf(t, h).Players[0]; got.Manifest == nil || got.Manifest.CoreID != "basic-"+basicCores[1] {
		t.Fatalf("after the library moved: %+v", got)
	}
}
