//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library
// brouillard_gamefiles_test.go; the menu-hall assertions of the Library test are kept in
// TestBrouillardMenu, and two maps the viewer shows are logged in TestBrouillardMaps.

// brouillard_gamefiles_test.go — the volumetric fog of the levels the viewer shows (brouillard.go):
// the menu hall, whose `fogg` leaves the volumetric fog off and whose `dwsg` overrides it, plus
// two maps, whose fog values are logged for calibration (never measured against the game).
// Read-only.
package himap

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

// TestBrouillardMenu reads the main menu hall's volumetric fog (ui/mainmenu_sn05): its `fogg`
// (89a2d9ac) leaves the volumetric fog off, its `dwsg` (ff89ad0c) overrides every field and turns
// it on (brouillard.go). Values measured 2026-11-22.
//
//	go test -tags gamefiles ./third_party/map-images/himap -run TestBrouillardMenu -count=1 -v
func TestBrouillardMenu(t *testing.T) {
	multi, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	mod := filepath.Join(filepath.Dir(multi), "ui", "mainmenu_sn05", "mainmenu_sn05-rtx-new.module")
	if _, err := os.Stat(mod); err != nil {
		t.Skip("level not installed:", err)
	}
	n, err := LitNiveau(mod)
	if err != nil {
		t.Fatal(err)
	}
	geometrie := moduleGeometrieTest(t, mod)
	for _, st := range n.Structures {
		src, err := SourcesLumiereDe(mod, geometrie, st.BSP)
		if err != nil {
			t.Fatal(err)
		}
		b, err := LitBrouillard(src)
		if err != nil {
			t.Fatalf("sbsp %#08x: %v", st.BSP, err)
		}
		t.Logf("sbsp %#08x: %+v", st.BSP, b)
		near := func(a, w float64) bool { return math.Abs(a-w) < 1e-3 }
		if b.Fogg != 0x89a2d9ac || b.Dwsg != 0xff89ad0c || !b.Remplace || !b.Actif || !near(b.Densite, 0.01) ||
			!near(b.Proche, 0.5) || !near(b.Lointain, 20) || !near(b.Couleur1[0], 0.8469) || !near(b.Couleur2[2], 0.3325) ||
			!near(b.Lumieres, 1) || !near(b.Ambiante, 0) {
			t.Fatalf("sbsp %#08x: fog %+v", st.BSP, b)
		}
	}
}

// TestBrouillardMaps logs the fog read for Recharge (sgh_blueprint) and Solitude (fo11_blank, a
// Forge canvas): values for calibration; the gamefiles test never asserts them.
//
//	go test -tags gamefiles ./third_party/map-images/himap -run TestBrouillardMaps -count=1 -v
func TestBrouillardMaps(t *testing.T) {
	multi, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	for _, nom := range []string{"sgh_blueprint", "fo11_blank"} {
		mod := filepath.Join(multi, nom, nom+"-rtx-new.module")
		if _, err := os.Stat(mod); err != nil {
			t.Logf("module absent (%s)", mod)
			continue
		}
		n, err := LitNiveau(mod)
		if err != nil {
			t.Fatalf("%s: %v", nom, err)
		}
		geometrie := moduleGeometrieTest(t, mod)
		for _, st := range n.Structures {
			src, err := SourcesLumiereDe(mod, geometrie, st.BSP)
			if err != nil {
				t.Logf("%s sbsp %#x: %v", nom, st.BSP, err)
				continue
			}
			b, err := LitBrouillard(src)
			if err != nil {
				t.Logf("%s sbsp %#x: %v", nom, st.BSP, err)
				continue
			}
			t.Logf("%s sbsp %#08x fogg %08x dwsg %08x override %v: enabled %v density %g near %g far %g "+
				"color1 %v color2 %v indirect %g lights %g ambient %g sun %g fade %g..%g",
				nom, st.BSP, b.Fogg, b.Dwsg, b.Remplace, b.Actif, b.Densite, b.Proche, b.Lointain,
				b.Couleur1, b.Couleur2, b.Indirecte, b.Lumieres, b.Ambiante, b.Soleil, b.DebutFondu, b.PlageFondu)
		}
	}
}
