// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//go:build gamefiles

package weaponicons

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestPingNavpointsFromGame builds the ping marker from the install: their images in z-order,
// their colors and alphas, the arrow and the distance number. PING_OUT keeps the written files.
func TestPingNavpointsFromGame(t *testing.T) {
	out := os.Getenv("PING_OUT")
	if out == "" {
		out = t.TempDir()
	}
	ix := buildIndex("")
	files, _, err := buildPingNavpoints(ix, out)
	if err != nil {
		t.Fatal(err)
	}
	if files != 6 {
		t.Errorf("%d files written, want 6 (4 images, the arrow, the json)", files)
	}
	raw, err := os.ReadFile(filepath.Join(out, "ping-navpoint.json"))
	if err != nil {
		t.Fatal(err)
	}
	var p PingNavpoints
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	t.Logf("%s", raw)
	roles := func(n PingNavpoint) string {
		s := ""
		for _, l := range n.Layers {
			s += l.Role + ":" + l.Color + " "
		}
		return s
	}
	if got := roles(p.Enemy); got != "fill:enemy inner:black outline:enemy glyph:enemy " {
		t.Errorf("enemy layers %q", got)
	}
	if g := p.Enemy.Layers[3]; g.Role != "glyph" || g.Color2 != "white" {
		t.Errorf("glyph %+v, want its second color white", g)
	}
	if p.Enemy.Layers[0].Alpha < 0.19 || p.Enemy.Layers[0].Alpha > 0.21 || p.Enemy.Layers[0].Width != 128 {
		t.Errorf("enemy fill %+v, want alpha 0.2 width 128", p.Enemy.Layers[0])
	}
	if p.Enemy.DistanceOffsetY != -65 || p.Enemy.DistanceSize != 38 {
		t.Errorf("distance number %v/%d, want -65/38", p.Enemy.DistanceOffsetY, p.Enemy.DistanceSize)
	}
	for _, f := range append(pingFileStems(), "ping-navpoint") {
		name := f + ".png"
		if f == "ping-navpoint" {
			name = f + ".json"
		}
		if _, err := os.Stat(filepath.Join(out, name)); err != nil {
			t.Errorf("missing %s", name)
		}
	}
}
