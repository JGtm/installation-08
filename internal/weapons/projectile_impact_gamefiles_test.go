// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weapons

// projectile_impact_gamefiles_test.go — the impact effects a projectile names itself, counted over
// every `proj` tag of the installed game.

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// TestProjectileOwnImpactsFromGame — of the 290 projectiles 28 name an impact effect of their own, 6
// one for hitting an object and 1 (the Disruptor's child 5cfeef28) one that stays with it, The
// Library's counts (TestProjectileImpactEffects); a reader a few bytes off finds none. The campaign
// chaingun ab8cd22e fires one: its effect is a role, never the shot's surface impact. The gauss turret
// 00412474's is not installed; no other weapon and no grenade of the library fires one (the rest belong
// to turrets, thrown equipment, hardlight coils and child projectiles).
func TestProjectileOwnImpactsFromGame(t *testing.T) {
	root, err := himap.DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	module := filepath.Join(root, "pc", "levels", "multi", "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	if _, err := os.Stat(module); err != nil {
		t.Skip(err)
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	r, done, err := openShotReader(t.Context(), a, root, module, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	n := map[string]int{}
	for _, id := range r.ix.EntreesDuGroupe("proj") {
		raw, err := r.ix.Extract(id)
		if err != nil {
			continue
		}
		p, err := readProjectile(raw)
		if err != nil {
			t.Errorf("%08x: %v", id, err)
			continue
		}
		for _, role := range []string{"impact", "objectImpact", "attachedContinuous"} {
			if p.roles[role] != 0 {
				n[role]++
			}
		}
	}
	if n["impact"] != 28 || n["objectImpact"] != 6 || n["attachedContinuous"] != 1 {
		t.Errorf("projectiles naming an impact effect of their own: %v, want 28, 6 for an object, 1 attached", n)
	}
	const chaingun = "ab8cd22e"
	got, err := readShotEffects(t.Context(), a, root, module, t.TempDir(), []string{chaingun})
	if err != nil {
		t.Fatal(err)
	}
	w := got.Weapons[chaingun]
	if w.Projectile != "5dad2d6f" || w.Roles["impact"] != "52b95a78" || w.Impact == "52b95a78" {
		t.Errorf("chaingun: projectile %s impact %q roles %v", w.Projectile, w.Impact, w.Roles)
	}
}
