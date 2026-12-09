// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package audiomix

import (
	"context"
	"math"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
)

// TestBuildFromTheInstalledGame reads the installed game's init bank and checks the Library's
// census (docs/research/audio-settings-mix.md, 2026-12-07): dynamic_range on both master buses'
// BypassFX1 and on 13 trim buses with their stored values, the sfx fader on 151 buses, vo on 45,
// ambience on 25, and the reverb group bus 14ba04a5 parenting the five zone aux buses under the
// world master 44148a3c.
func TestBuildFromTheInstalledGame(t *testing.T) {
	ctx := context.Background()
	root, module, err := firstperson.ResolveModule(ctx, firstperson.Options{})
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	res, err := Build(ctx, Options{GameRoot: root, Module: module, OutDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	m := res.Manifest
	t.Logf("%d buses", len(m.Buses))
	count := map[string]int{}
	trims := map[string]float64{}
	byID := map[string]Bus{}
	for _, b := range m.Buses {
		byID[b.ID] = b
		for _, r := range b.RTPCs {
			count[r.Param]++
			if r.Param == "dynamic_range" && r.Property != "bypass_fx1" {
				trims[b.ID] = r.Points[len(r.Points)-1][1]
			}
			if r.Param == "dynamic_range" && r.Property == "bypass_fx1" {
				if r.PropertyID != 0x1e || !b.IsMaster {
					t.Errorf("dynamic_range bypass on %s: %+v", b.ID, r)
				}
			}
		}
	}
	for _, id := range []string{"44148a3c", "624ab2d3"} {
		b := byID[id]
		found := false
		for _, r := range b.RTPCs {
			if r.Param == "dynamic_range" && r.PropertyID == 0x1e {
				found = true
			}
		}
		if !found || !b.IsMaster {
			t.Errorf("master %s: %+v", id, b)
		}
	}
	for want, n := range map[string]int{"audiooptions_sfx_volume": 151, "audiooptions_vo_volume": 45, "audiooptions_ambience_volume": 25, "audiooptions_master_volume": 2, "audiooptions_music_volume": 3, "audiooptions_hitdetection_volume": 4} {
		if count[want] != n {
			t.Errorf("%s binds %d buses, want %d", want, count[want], n)
		}
	}
	wantTrims := map[string]float64{
		"1cea0912": -0.1087, "5257a5c1": -0.1087, "5e95850f": -0.1087, "9366a476": -0.1087, "e28ad051": -0.1087,
		"395ebec8": -0.2057, "41c67740": -0.2057, "5a880943": -0.2921, "61123be5": -0.2921,
		"3e1d9e26": 0.1087, "599cd8bd": 0.1087, "dab704a5": 0.1087, "f4a33b44": 0.1087,
	}
	if len(trims) != len(wantTrims) {
		t.Errorf("dynamic_range trims %d buses: %v", len(trims), trims)
	}
	for id, v := range wantTrims {
		if got, ok := trims[id]; !ok || math.Abs(got-v) > 1e-3 {
			t.Errorf("trim %s = %v (%v), want about %v", id, got, ok, v)
		}
	}
	// The zone reverb aux buses (each shares its id with its FX share set: read by (type, id)), the
	// Library's raw HIRC walk of init bank 50c63a23: six under 14ba04a5, each with its namesake
	// Convolution Reverb share set (plugin 007f0003) in slot 0; bc2c0be9 holds 83e9fb8e.
	children := 0
	wantAux := map[string]string{"24bc3475": "24bc3475", "8edcdd1d": "8edcdd1d", "580566dd": "580566dd", "63794ecd": "63794ecd", "7685f6ca": "7685f6ca", "bc2c0be9": "83e9fb8e"}
	for _, b := range m.Buses {
		if b.Parent == "14ba04a5" && b.Aux {
			children++
		}
	}
	for id, fx := range wantAux {
		b := byID[id]
		if !b.Aux || b.Parent != "14ba04a5" || len(b.FX) != 1 || b.FX[0].Index != 0 || b.FX[0].ID != fx || b.FX[0].Plugin != "007f0003" {
			t.Errorf("reverb aux bus %s: %+v", id, b)
		}
	}
	if children != 6 || byID["14ba04a5"].Parent != "44148a3c" {
		t.Errorf("reverb group: %d aux children, parent %q", children, byID["14ba04a5"].Parent)
	}
	t.Logf("reverb group aux children here: %d", children)
	for _, id := range []string{"41c67740", "44148a3c", "14ba04a5"} {
		t.Logf("bus %s: %+v", id, byID[id])
	}
	for _, p := range m.Params {
		t.Logf("param %s %s default %v (%v)", p.Name, p.ID, p.Default, p.HasDefault)
	}
}
