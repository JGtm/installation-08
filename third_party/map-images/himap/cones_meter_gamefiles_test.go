// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//go:build gamefiles

package himap

import (
	"os"
	"path/filepath"
	"testing"
)

// TestConesMeterFlagsGamefiles is the census of the light cone materials' meter and exposure
// constants (writeLightingIntensity, manualExposure, exposureAmount) over every level's placed
// cones: one line per map and `licn`. It fails only when a placed cone's `licn` does not decode.
func TestConesMeterFlagsGamefiles(t *testing.T) {
	dir, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	cartes, err := os.ReadDir(dir)
	if err != nil {
		t.Skip(err)
	}
	for _, e := range cartes {
		if !e.IsDir() {
			continue
		}
		modules, _ := filepath.Glob(filepath.Join(dir, e.Name(), "*.module"))
		for _, chemin := range modules {
			cs, err := LitConesLumiere(chemin)
			if err != nil || len(cs) == 0 {
				continue
			}
			dec, echecs, err := LitDefinitionsCones(chemin, cs, 4)
			if err != nil {
				t.Fatalf("%s: %v", e.Name(), err)
			}
			if echecs > 0 {
				t.Errorf("%s: %d failed decodes", e.Name(), echecs)
			}
			n := map[uint32]int{}
			for _, c := range cs {
				n[c.Licn]++
			}
			for id, d := range dec.Definitions {
				t.Logf("%s %s licn %08x cones %d writeLightingIntensity %v manualExposure %v exposureAmount %g",
					e.Name(), filepath.Base(chemin), id, n[id], d.EcritIntensite, d.ExpositionManuelle, d.Exposition)
			}
			break
		}
	}
}
