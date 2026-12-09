// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//go:build gamefiles

package weaponicons

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestObjectiveNavpointFromGame builds the objective waypoint from the install and checks what the
// Library decoded (docs/research/objective-navpoint.md): the diamond for neutral and enemy, the
// circle for friendly, their colors, the flag and ball glyphs, the distance 80 units below.
// OBJECTIVE_OUT keeps the written files.
func TestObjectiveNavpointFromGame(t *testing.T) {
	out := os.Getenv("OBJECTIVE_OUT")
	if out == "" {
		out = t.TempDir()
	}
	ix := buildIndex("")
	files, _, err := buildObjectiveNavpoint(ix, out)
	if err != nil {
		t.Fatal(err)
	}
	if files != 27 {
		t.Errorf("%d files written, want 27 (9 waypoint images, 8 carrier images, 7 zone glyphs, 2 zone meters, the json)", files)
	}
	raw, err := os.ReadFile(filepath.Join(out, objectiveNavpointFile))
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%s", raw)
	var o ObjectiveNavpoint
	if err := json.Unmarshal(raw, &o); err != nil {
		t.Fatal(err)
	}
	for s, want := range map[string][3]any{"neutral": {2, 3, "white"}, "enemy": {2, 3, "enemy"}, "friendly": {5, 6, "friendly"}} {
		st := o.States[s]
		if st.Fill.Frame != want[0] || st.Outline.Frame != want[1] || st.Fill.Color != want[2] || st.Outline.Color != want[2] || st.DistanceColor != want[2] {
			t.Errorf("%s: %+v, want frames %v/%v in %v", s, st, want[0], want[1], want[2])
		}
		if st.Fill.Z != 1 || st.Outline.Z != 2 || st.Fill.Width != 116 {
			t.Errorf("%s: z %d/%d width %v, want 1/2 and 116", s, st.Fill.Z, st.Outline.Z, st.Fill.Width)
		}
	}
	if g := o.Glyphs["flag"]; g.Frame != 8 || g.Color != "white" || g.Z != 5 {
		t.Errorf("flag glyph %+v, want frame 8 white z 5", g)
	}
	if g := o.Glyphs["ball"]; g.Frame != 15 || g.Color != "white" {
		t.Errorf("ball glyph %+v, want frame 15 white", g)
	}
	if o.DistanceOffsetY != 80 || o.DistanceSize != 32 {
		t.Errorf("distance %v/%d, want 80/32", o.DistanceOffsetY, o.DistanceSize)
	}
	if o.Arrow.Frame != 1 || o.Arrow.Color != "white" {
		t.Errorf("arrow %+v, want frame 1 white", o.Arrow)
	}
	if f, b := o.Objects["flag"], o.Objects["ball"]; f.ID != "2a392328" || f.NavpointOffset != 0 || f.ScriptOffset != 0 || b.ID != "0017592c" || b.NavpointOffset != -0.25 || b.ScriptOffset != 0.1 {
		t.Errorf("objects %+v, want the flag 2a392328 at 0 / 0 and the ball 0017592c at -0.25 / 0.1", o.Objects)
	}
	if o.NavpointOffsetScale != 0.328084 {
		t.Errorf("navpoint offset scale %v, want 0.328084", o.NavpointOffsetScale)
	}
	// The carrier's navpoint: the player template's group 91c00165, 125 above its anchor.
	c := o.Carrier
	if c == nil {
		t.Fatal("no carrier navpoint")
	}
	if c.OffsetX != 0 || c.OffsetY != -125 || c.ZOffset != 0.3 || c.HeadClamp != 0.125 {
		t.Errorf("carrier offset (%v, %v) z %v clamp %v, want (0, -125) 0.3 0.125", c.OffsetX, c.OffsetY, c.ZOffset, c.HeadClamp)
	}
	for s, want := range map[string][3]any{"neutral": {2, 3, "white"}, "enemy": {2, 3, "enemy"}, "friendly": {5, 6, "friendly"}} {
		st := c.States[s]
		if st.Fill.Frame != want[0] || st.Outline.Frame != want[1] || st.Ring.Frame != want[1] || st.Fill.Color != want[2] || st.Outline.Color != want[2] || st.Ring.Color != want[2] {
			t.Errorf("carrier %s: %+v, want frames %v/%v in %v", s, st, want[0], want[1], want[2])
		}
		if st.Fill.Z != 1 || st.Outline.Z != 2 || st.Ring.Z != 2 || st.Fill.Width != 116 || st.Ring.File != st.Outline.File {
			t.Errorf("carrier %s: z %d/%d/%d width %v ring file %q, want 1/2/2, 116 and the outline's", s, st.Fill.Z, st.Outline.Z, st.Ring.Z, st.Fill.Width, st.Ring.File)
		}
	}
	if g := c.Glyphs["flag"]; g.Frame != 8 || g.Color != "" || g.Z != 5 || g.Width != 96 {
		t.Errorf("carrier flag glyph %+v, want frame 8, no color, z 5, 96 wide", g)
	}
	if g := c.Glyphs["ball"]; g.Frame != 15 || g.Color != "" {
		t.Errorf("carrier ball glyph %+v, want frame 15, no color", g)
	}
	for _, f := range objectiveFileStems() {
		if _, err := os.Stat(filepath.Join(out, f+".png")); err != nil {
			t.Errorf("missing %s.png", f)
		}
	}
}
