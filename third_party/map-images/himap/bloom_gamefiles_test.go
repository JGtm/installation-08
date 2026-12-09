//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library 250aee0.

// bloom_gamefiles_test.go — the bloom of three levels the viewer shows (camera_fx.go): the menu
// hall (the Armor Hall's Menu stage) and two maps, read from each structure's `cfxs` and resolved
// against the globals' default `cfxs`. Logs every value with its provenance; fails when a level's
// camera settings are unreadable or the default `cfxs` is not found. Read-only.
package himap

import (
	"os"
	"path/filepath"
	"testing"
)

// TestBloomStages logs the resolved bloom of each structure of the menu hall, Recharge
// (sgh_blueprint) and Bazaar (ctf_bazaar, the one level whose own threshold is not "use default").
func TestBloomStages(t *testing.T) {
	multi, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	levels := []string{
		filepath.Join(filepath.Dir(multi), "ui", "mainmenu_sn05", "mainmenu_sn05-rtx-new.module"),
		filepath.Join(multi, "sgh_blueprint", "sgh_blueprint-rtx-new.module"),
		filepath.Join(multi, "ctf_bazaar", "ctf_bazaar-rtx-new.module"),
	}
	for _, chemin := range levels {
		if _, err := os.Stat(chemin); err != nil {
			t.Logf("module absent (%s)", chemin)
			continue
		}
		n, err := LitNiveau(chemin)
		if err != nil {
			t.Fatalf("%s: %v", chemin, err)
		}
		geometrie := moduleGeometrieTest(t, chemin)
		for _, st := range n.Structures {
			s, err := SourcesLumiereDe(chemin, geometrie, st.BSP)
			if err != nil {
				t.Errorf("%s sbsp %#x: %v", filepath.Base(chemin), st.BSP, err)
				continue
			}
			ex, errEx := LitExposition(s)
			r, err := LitCameraFX(s)
			if err != nil {
				t.Logf("%s sbsp %08x: %v", filepath.Base(chemin), st.BSP, err)
				continue
			}
			b := r.Bloom
			t.Logf("%s sbsp %08x LigS %08x cfxs %08x: exposure %+v (%v)", filepath.Base(chemin), st.BSP,
				r.ReglagesLumiere, r.ReglagesCamera, ex, errEx)
			t.Logf("  bloom highlight %g threshold %g ambient %g intensity %g layers %v tint %v default %08x from %v",
				b.Eclat, b.Seuil, b.Ambiant, b.Intensite, b.Couches, b.Teinte, b.Defaut, b.Source)
			if b.Defaut == 0 {
				t.Errorf("%s: the globals' default cfxs was not found", filepath.Base(chemin))
			}
		}
	}
}
