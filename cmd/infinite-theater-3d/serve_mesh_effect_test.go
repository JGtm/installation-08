// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"testing"
)

// TestForgeEffectsForMode: a placement absent in the match's mode key is left out; the rest of the
// index is kept as written.
func TestForgeEffectsForMode(t *testing.T) {
	raw := []byte(`{"effects":{"53467df6":{}},"loops":{"x":1},"placements":[{"effect":"53467df6","absentIn":["","koth"]},{"effect":"be3a4833"}]}`)
	for _, c := range []struct {
		mode string
		want int
	}{{"", 1}, {"ctf", 2}, {"koth", 1}} {
		out, err := forgeEffectsForMode(raw, c.mode)
		if err != nil {
			t.Fatal(err)
		}
		var doc struct {
			Effects    map[string]json.RawMessage `json:"effects"`
			Loops      map[string]int             `json:"loops"`
			Placements []struct {
				Effect string `json:"effect"`
			} `json:"placements"`
		}
		if err := json.Unmarshal(out, &doc); err != nil {
			t.Fatal(err)
		}
		if len(doc.Placements) != c.want || len(doc.Effects) != 1 || doc.Loops["x"] != 1 {
			t.Fatalf("mode %q: %s", c.mode, out)
		}
	}
}
