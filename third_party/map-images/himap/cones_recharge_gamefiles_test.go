//go:build gamefiles

package himap

import (
	"os"
	"path/filepath"
	"testing"
)

// TestConesRechargeGamefiles reads Recharge's (sgh_blueprint) placed light cones: 24, all the
// same `licn` (a7b63f8a, "Light Rays [Static]"), cone 0's intensity, length and width read off
// the installed game.
func TestConesRechargeGamefiles(t *testing.T) {
	dir, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	chemin := filepath.Join(dir, "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	if _, err := os.Stat(chemin); err != nil {
		t.Skipf("module absent (%s)", chemin)
	}
	cs, err := LitConesLumiere(chemin)
	if err != nil {
		t.Fatal(err)
	}
	if len(cs) != 24 {
		t.Fatalf("%d cones, want 24", len(cs))
	}
	c := cs[0]
	near := func(a, b float64) bool {
		d := a - b
		return d > -1e-5 && d < 1e-5
	}
	if c.Licn != 0xa7b63f8a || !near(c.Intensite, 0.065) || !near(c.Longueur, 9.5) || !near(c.Largeur, 3) {
		t.Fatalf("cone 0 = %+v, want licn a7b63f8a, intensity 0.065, length 9.5, width 3", c)
	}
}
