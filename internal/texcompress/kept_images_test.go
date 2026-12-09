// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import "testing"

// TestKeptImages: reflection strips, color-grade LUT, light cone maps and spot gobos stay PNG; a
// material map does not.
func TestKeptImages(t *testing.T) {
	doc := map[string]any{
		"textures": []any{
			map[string]any{"source": 0.0},
			map[string]any{"source": 1.0},
			map[string]any{"source": 2.0},
			map[string]any{"source": 3.0},
			map[string]any{"source": 4.0},
			map[string]any{"source": 5.0},
		},
		"scenes": []any{map[string]any{"extras": map[string]any{
			"levelupReflections": []any{map[string]any{"texture": 1.0}},
			"levelupGrade":       map[string]any{"lut1": map[string]any{"texture": 2.0}},
			"levelupLightCones":  map[string]any{"kinds": []any{map[string]any{"base": 3.0, "detail": 4.0}}},
			"levelupLights":      []any{map[string]any{"type": "spot", "texture": 5.0}, map[string]any{"type": "omni"}},
		}}},
	}
	got := keptImages(doc)
	if len(got) != 5 || !got[1] || !got[2] || !got[3] || !got[4] || !got[5] || got[0] {
		t.Fatalf("keptImages = %v, want images 1, 2, 3, 4, 5", got)
	}
}
