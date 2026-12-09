// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx, fix/look-audit): new file. Pins the Sky Light tint,
// the six directional sky tints and the volumetric fog color (fields 6/20, 7/21, 15/22) and
// their override bits (6, 7, 22).

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// TestReadSkyLightTints: each pick applies only under its bit; the directional lists pair index
// and palette in list order.
func TestReadSkyLightTints(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	list := func(xs ...int) Value {
		var items []Value
		for _, x := range xs {
			items = append(items, Value{Int: int64(x)})
		}
		return Value{Items: items}
	}
	fields := func() map[uint16]Value {
		return map[uint16]Value{
			6: {Int: 104}, 20: {Int: 1},
			7: list(3, 254, 9, 70, 254, 12), 21: list(1, 0, 2, 2, 0, 1),
			15: {Int: 111}, 22: {Int: 1},
		}
	}
	l := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(fields()))})}))
	if l.SkyLightTint == nil || *l.SkyLightTint != (ColorPick{104, 1}) {
		t.Fatalf("sky light tint %+v", l.SkyLightTint)
	}
	if l.VolumetricColor == nil || *l.VolumetricColor != (ColorPick{111, 1}) {
		t.Fatalf("volumetric color %+v", l.VolumetricColor)
	}
	want := []ColorPick{{3, 1}, {254, 0}, {9, 2}, {70, 2}, {254, 0}, {12, 1}}
	if len(l.SkyDirectionalTint) != len(want) {
		t.Fatalf("directional %d entries", len(l.SkyDirectionalTint))
	}
	for i, w := range want {
		if l.SkyDirectionalTint[i] == nil || *l.SkyDirectionalTint[i] != w {
			t.Fatalf("directional[%d] %+v, want %+v", i, l.SkyDirectionalTint[i], w)
		}
	}

	// No override bit: none of the three applies, whatever is stored.
	f := fields()
	f[11] = overrideSet(0, 6)
	l = readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(f)})}))
	if l.SkyLightTint != nil || l.SkyDirectionalTint != nil || l.VolumetricColor != nil {
		t.Fatalf("clear bits applied: %+v %+v %+v", l.SkyLightTint, l.SkyDirectionalTint, l.VolumetricColor)
	}
}

// TestStoredSkyLightTints logs the three picks and the override mask of stored variants
// (MAPVAR_SKY_TINT_MVARS, paths separated by ';'; skipped without it), for the look audit.
func TestStoredSkyLightTints(t *testing.T) {
	paths := os.Getenv("MAPVAR_SKY_TINT_MVARS")
	if paths == "" {
		t.Skip("MAPVAR_SKY_TINT_MVARS not set")
	}
	for _, p := range strings.Split(paths, ";") {
		buf, err := os.ReadFile(p) //nolint:gosec // test input
		if err != nil {
			t.Fatal(err)
		}
		root, err := DecodeRoot(buf)
		if err != nil {
			t.Fatal(err)
		}
		vr, err := Parse(buf)
		if err != nil {
			t.Fatal(err)
		}
		hdr, _ := root.Field(1)
		opts, _ := hdr.Field(39)
		l := vr.Lighting
		if l == nil {
			t.Logf("%s: no lighting", p)
			continue
		}
		var dir []string
		for _, c := range l.SkyDirectionalTint {
			if c == nil {
				dir = append(dir, "nil")
				continue
			}
			dir = append(dir, fmt.Sprintf("%d/%d", c.Index, c.Palette))
		}
		t.Logf("%s: bits %#x skyLightTint %+v directional [%s] volumetricColor %+v", p, OverrideBits(opts), l.SkyLightTint, strings.Join(dir, " "), l.VolumetricColor)
	}
}
