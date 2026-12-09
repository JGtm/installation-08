// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestLevelEffectsIndexShape(t *testing.T) {
	index := LevelEffects{Effects: map[string]ShotEffect{"52dcca45": {Effect: "52dcca45", Systems: []IdleSystem{}}}, Placements: []LevelPlacement{{Effect: "52dcca45", Position: [3]float64{1, 2, 3}, Orientation: [3]float64{4, 5, 6}, Flags: 0x21}}}
	b, err := json.Marshal(index)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"effects":{"52dcca45"`, `"systems":[]`, `"placements":[`, `"position":[1,2,3]`, `"orientation":[4,5,6]`, `"flags":33`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("missing %s in %s", want, b)
		}
	}
	for _, unwanted := range []string{`"lensFlares"`, `"lensPlacements"`} {
		if strings.Contains(string(b), unwanted) {
			t.Errorf("unwanted %s in %s (a map without placed lens flares must omit them)", unwanted, b)
		}
	}
}

// TestLevelEffectsLensFlareShape checks the sidecar's placed-lens-flare fields: a LevelLensFlare
// decoded like the pad glow's PadFlare (pad_glow.go), keyed by its lens tag id, plus the
// placements list referencing that key by position and orientation.
func TestLevelEffectsLensFlareShape(t *testing.T) {
	index := LevelEffects{
		Effects:    map[string]ShotEffect{},
		Placements: []LevelPlacement{},
		LensFlares: map[string]LevelLensFlare{
			"11223344": {
				Flags:    1,
				Falloff:  [2]float32{0.1, 0.2},
				FarFade:  [2]float32{10, 20},
				NearFade: [2]float32{1, 2},
				Reflections: []PadReflection{{Texture: "fx-55667788.png", SRGB: true}},
			},
		},
		LensPlacements: []LevelLensPlacement{
			{Lens: "11223344", Position: [3]float64{1, 2, 3}, Orientation: [3]float64{0, 1.5707964, 0}},
		},
	}
	b, err := json.Marshal(index)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`"lensFlares":{"11223344"`, `"falloff":[0.1,0.2]`, `"farFade":[10,20]`, `"nearFade":[1,2]`,
		`"texture":"fx-55667788.png"`, `"srgb":true`,
		`"lensPlacements":[{"lens":"11223344","position":[1,2,3],"orientation":[0,1.5707964,0]}]`,
	} {
		if !strings.Contains(string(b), want) {
			t.Errorf("missing %s in %s", want, b)
		}
	}
}
