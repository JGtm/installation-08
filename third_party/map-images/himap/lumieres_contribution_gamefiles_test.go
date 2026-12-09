// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//go:build gamefiles

package himap

import (
	"math"
	"testing"
)

// TestLumieresContributionRecharge (LOCAL-CHANGE (infinite-theater-3d)): the Dimmer, Far Begin,
// Minimum Roughness, area size and the Specular/Diffuse Contribution switches of Recharge's
// lights, with the lamps around the elevator door logged one by one.
func TestLumieresContributionRecharge(t *testing.T) {
	ls, err := LitLumieres(sourcesRecharge(t))
	if err != nil {
		t.Fatal(err)
	}
	spec, diff, gradues := 0, 0, map[float64]int{}
	for _, l := range ls {
		if l.Type == LumiereSoleil {
			continue
		}
		if l.Speculaire {
			spec++
		}
		if l.Diffuse {
			diff++
		}
		gradues[math.Round(l.Gradateur*1000)/1000]++
		if math.Abs(l.Position[0]-4.7) < 0.3 && l.Position[1] > 1 && l.Position[1] < 5.5 && l.Position[2] > 3 && l.Position[2] < 4 {
			t.Logf("pos %.2f %.2f %.2f type %d energy %.3g dimmer %.3g far %.3g farBegin %.3g near %.3g/%.3g minRough %.3g area %.3g/%.3g flags %#x spec %v diff %v",
				l.Position[0], l.Position[1], l.Position[2], l.Type, l.Energie, l.Gradateur, l.Portee, l.DebutLointain,
				l.DebutProche, l.LargeurProche, l.RugositeMin, l.RayonAire, l.LongueurAire, l.DrapeauxAtten, l.Speculaire, l.Diffuse)
		}
	}
	t.Logf("specular on %d, diffuse on %d, dimmers %v", spec, diff, gradues)
	// Measured 2026-12-01: every one of the 112 local lights has both switches on and Dimmer 1.
	if spec != 112 || diff != 112 || gradues[1] != 112 {
		t.Fatalf("specular on %d, diffuse on %d, dimmers %v; want 112, 112, all 1", spec, diff, gradues)
	}
}
