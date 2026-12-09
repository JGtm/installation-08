// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package soundtags

import (
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

func TestFalloffOfGameAuxAndScaling(t *testing.T) {
	pts := []wwise.CurvePoint{{Distance: 0, Value: -0.44, Interp: 9}, {Distance: 14, Value: -0.44, Interp: 4}, {Distance: 20, Value: -1, Interp: 9}}
	a := wwise.Attenuation{Uses: [7]int{0, 1, -1, -1, -1, -1, -1}, Curves: []wwise.Curve{
		{Scaling: wwise.ScalingDB, Points: pts[:1]},
		{Scaling: wwise.ScalingDB, Points: pts},
	}}
	f, ok := FalloffOf(a)
	if !ok || f.VolumeScaling != nil || len(f.GameAux) != 3 || f.GameAuxScaling != nil {
		t.Fatalf("scaling 2 with a game aux curve: %+v %v", f, ok)
	}
	// A scaling-0 (dB) dry curve is kept, with its scaling; no game aux curve leaves GameAux empty.
	a = wwise.Attenuation{Uses: [7]int{0, -1, -1, -1, -1, -1, -1}, Curves: []wwise.Curve{{Scaling: wwise.ScalingNone, Points: pts}}}
	f, ok = FalloffOf(a)
	if !ok || f.VolumeScaling == nil || *f.VolumeScaling != 0 || f.GameAux != nil {
		t.Fatalf("scaling 0: %+v %v", f, ok)
	}
	// Any other scaling is not a volume law: no falloff.
	a.Curves[0].Scaling = 3
	if _, ok := FalloffOf(a); ok {
		t.Fatal("scaling 3 read as a volume curve")
	}
}
