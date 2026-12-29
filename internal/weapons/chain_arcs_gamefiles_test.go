// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weapons

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// TestShockRifleArcsFromGame — the Shock Rifle's two arcs by the damage they deal, their range and
// the effect both draw: beam generators the view can run from one end to the other.
func TestShockRifleArcsFromGame(t *testing.T) {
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
	got, err := readShotEffects(t.Context(), a, root, module, t.TempDir(), []string{shockKey})
	if err != nil {
		t.Fatal(err)
	}
	for k, c := range got.Chains {
		t.Logf("damage %s: %+v", k, c)
	}
	for damage, want := range map[string]ChainArc{
		"1ae38096": {Projectile: "232cea71", Effect: "b76936d8", Range: 3.5},
		"d8cea1aa": {Projectile: "c489908c", Effect: "b76936d8", Range: 5},
	} {
		c := got.Chains[damage]
		if c.Projectile != want.Projectile || c.Effect != want.Effect || c.Range != want.Range {
			t.Errorf("damage %s: %+v, want %+v", damage, c, want)
		}
		// The rifle's own projectile spawns it, by the damage a direct hit deals, and it chains on.
		for from, deals := range map[string]string{"96555d72": "7ff0849c", want.Projectile: damage} {
			if !slices.ContainsFunc(c.From, func(p ChainParent) bool { return p.Projectile == from && slices.Contains(p.Damages, deals) }) {
				t.Errorf("damage %s: not from %s dealing %s: %+v", damage, from, deals, c.From)
			}
		}
	}
	fx := got.Effects["b76936d8"]
	beams := 0
	for i, g := range fx.Generators {
		t.Logf("generator %d kind %s shader %s camera %d location %q to %q duration %v delay %v", i, g.Kind, g.Shader, g.Camera, g.Location, g.SecondaryLocation, g.Duration, g.Delay)
		if g.Kind == "beam" && g.Beam != nil {
			beams++
		}
	}
	for i, s := range fx.Systems {
		t.Logf("system %d particle %s location %s event %d duration %v camera %d", i, s.Particle, s.Location, s.Event, s.EventDuration, s.CameraMode)
	}
	t.Logf("lights %d, death delay %v", len(fx.Lights), fx.DeathDelay)
	if beams == 0 {
		t.Errorf("the arc's effect has no beam: %+v", fx)
	}
}
