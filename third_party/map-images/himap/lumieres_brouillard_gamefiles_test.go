//go:build gamefiles

// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//
// lumieres_brouillard_gamefiles_test.go — "Fog Intensity" of the placed lights the viewer shows
// (lumieres.go +0x108): Recharge's lights with a nonzero value, logged for calibration (never
// measured against the game). Read-only.
package himap

import (
	"os"
	"path/filepath"
	"testing"
)

// TestLumieresBrouillardCartes logs Recharge's (sgh_blueprint) placed lights whose "Fog
// Intensity" is not 0, per structure. Calibration log only: the gamefiles test never asserts
// these values.
//
//	go test -tags gamefiles ./third_party/map-images/himap -run TestLumieresBrouillardCartes -count=1 -v
func TestLumieresBrouillardCartes(t *testing.T) {
	multi, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	nom := "sgh_blueprint"
	mod := filepath.Join(multi, nom, nom+"-rtx-new.module")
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
			t.Fatalf("sbsp %#08x: %v", st.BSP, err)
		}
		ls, err := LitLumieres(src)
		if err != nil {
			t.Fatalf("sbsp %#08x: %v", st.BSP, err)
		}
		for i, l := range ls {
			if l.Brouillard == 0 {
				continue
			}
			t.Logf("%s sbsp %#08x light %d: type %d position %v energy %g range %g cone %g/%g fogIntensity %g",
				nom, st.BSP, i, l.Type, l.Position, l.Energie, l.Portee, l.ConeInterieur, l.ConeExterieur, l.Brouillard)
		}
		t.Logf("%s sbsp %#08x: %d lights, %d with a nonzero Fog Intensity", nom, st.BSP, len(ls), compteBrouillard(ls))
	}
}

func compteBrouillard(ls []Lumiere) (n int) {
	for _, l := range ls {
		if l.Brouillard != 0 {
			n++
		}
	}
	return
}
