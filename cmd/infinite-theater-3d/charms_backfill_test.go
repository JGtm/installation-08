// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/haloapi"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// charmBackfillMatch stores a match whose one player equips a BR75 theme naming charmPath,
// with the theme cached and the charm file not, and returns the customization body.
func charmBackfillMatch(t *testing.T, root *store.Root, charmPath string) []byte {
	t.Helper()
	body := []byte(`{"WeaponCores":{"WeaponCores":[{"CoreId":"br","CoreType":"WeaponBR","Themes":[
		{"IsEquipped":true,"ThemePath":"Inventory/Weapon/Themes/br-theme.json","WeaponCharmPath":"` + charmPath + `"}]}]}}`)
	if err := root.WriteFile(filepath.Join(root.MatchesDir(), "5cdb5a55-0000-0000-0000-0000000000c1", "customization", "1.json"), body); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile(gamecmsPath(root, "Inventory/Weapon/Themes/br-theme.json"), []byte(`{"CommonData":{"Title":{"value":"BR75 Battle Rifle"}}}`)); err != nil {
		t.Fatal(err)
	}
	return body
}

// TestBackfillCharms: a stored match naming a charm file the cache lacks gets it from GameCMS
// (the fetch's ProgressionFile call), the spartans route then serves its charm_key, the build's
// scan lists it, and a second backfill asks nothing more.
func TestBackfillCharms(t *testing.T) {
	const charmPath = "Inventory/Weapon/Charms/201-201-382c5bbe.json"
	var hits atomic.Int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/progression/file/"+charmPath {
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		w.Write([]byte(`{"TagId":1120775360,"MeshIndex":0,"CommonData":{"Id":"201-201-382c5bbe","Type":"WeaponCharm"}}`))
	}))
	defer s.Close()
	prev := charmsBackfillClient
	defer func() { charmsBackfillClient = prev }()
	charmsBackfillClient = func(context.Context, *store.Root) (*haloapi.Client, error) {
		return haloapi.New(s.Client(), haloapi.Endpoints{GameCMS: s.URL}, "fake", "fake"), nil
	}
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	body := charmBackfillMatch(t, root, charmPath)
	cat, err := weapons.LoadLabelCatalog()
	if err != nil {
		t.Fatal(err)
	}
	before := weaponCoatingsOf(root, body, cat)
	if len(before) == 0 || before[0].CharmKey != "" {
		t.Fatalf("before the backfill: %+v", before)
	}

	if n := backfillCharms(context.Background(), root); n != 1 {
		t.Fatalf("backfill wrote %d, want 1", n)
	}
	if _, err := os.Stat(gamecmsPath(root, charmPath)); err != nil {
		t.Fatalf("charm file not cached: %v", err)
	}
	after := weaponCoatingsOf(root, body, cat)
	if len(after) == 0 || after[0].CharmKey != "42cdacc0" {
		t.Fatalf("after the backfill: %+v", after)
	}
	if got := weapons.StoredCharmPaths(root.Dir()); len(got) != 1 || got[0] != charmPath {
		t.Fatalf("build scan paths: %v", got)
	}
	n := hits.Load()
	if backfillCharms(context.Background(), root) != 0 || hits.Load() != n {
		t.Fatal("a cached charm was asked again")
	}
}

// TestBackfillCharmsSignedOut: without a client (signed out, offline) nothing is written and
// the route serves no charm_key, as before the backfill.
func TestBackfillCharmsSignedOut(t *testing.T) {
	const charmPath = "Inventory/Weapon/Charms/signed-out.json"
	prev := charmsBackfillClient
	defer func() { charmsBackfillClient = prev }()
	charmsBackfillClient = func(context.Context, *store.Root) (*haloapi.Client, error) {
		return nil, errors.New("signed out")
	}
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	body := charmBackfillMatch(t, root, charmPath)
	if n := backfillCharms(context.Background(), root); n != 0 {
		t.Fatalf("backfill without a client wrote %d", n)
	}
	if _, err := os.Stat(gamecmsPath(root, charmPath)); err == nil {
		t.Fatal("charm file written without a fetch")
	}
	cat, err := weapons.LoadLabelCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if got := weaponCoatingsOf(root, body, cat); len(got) == 0 || got[0].CharmKey != "" {
		t.Fatalf("coatings: %+v", got)
	}
}
