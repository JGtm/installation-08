package mapvar

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// TestReadLightingAtmosphere (LOCAL-CHANGE (infinite-theater-3d)): root[1][39] read as Forge's
// Light & Atmosphere panel (see the Lighting doc comment), with Solitude's own values: Light
// Bounce 3, Sky Light 5, Sky Rendering 23-30, Atmospheric Fog 31-40, Volumetric 13-17. Absent
// floats default to zero.
func TestReadLightingAtmosphere(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	root := v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{
		0: {Float: 8}, 1: {Int: 74}, 18: {Int: 2},
		3: {Float: 1}, 5: {Float: 5},
		13: {Type: 2, Uint: 1}, 14: {Float: 0.002}, 16: {Float: 1}, 17: {Float: 60},
		23: {Float: 1}, 24: {Float: 1}, 25: {Int: 66}, 26: {Int: 2}, 27: {Float: 1},
		28: {Int: 82}, 29: {Int: 2}, 30: {Float: 10},
		31: {Float: 0.5}, 32: {Float: 6}, 33: {Float: 1}, 34: {Float: 1500}, 35: {Float: 1},
		36: {Float: 0.7}, 37: {Float: 4}, 38: {Float: 0.4}, 39: {Int: 107}, 40: {Int: 2},
	}))})})
	l := readLighting(root)
	if l == nil {
		t.Fatal("nil lighting")
	}
	is := func(p *float64, w float64) bool { return p != nil && *p == w }
	if !is(l.BounceIntensity, 1) || !is(l.SkyLightIntensity, 5) || !is(l.SkyIntensity, 1) || !is(l.SkySunIntensity, 1) ||
		!is(l.SkyTintIntensity, 1) || !is(l.SunTintIntensity, 10) {
		t.Fatalf("intensities %+v", l)
	}
	if l.SkyTint == nil || *l.SkyTint != (ColorPick{66, 2}) || l.SunTint == nil || *l.SunTint != (ColorPick{82, 2}) ||
		l.InscatterTint == nil || *l.InscatterTint != (ColorPick{107, 2}) {
		t.Fatalf("tints %+v %+v %+v", l.SkyTint, l.SunTint, l.InscatterTint)
	}
	f := l.Fog
	if f == nil || !is(f.Offset, 0.5) || !is(f.NearFalloff, 6) || !is(f.Intensity, 1) || !is(f.DepthScale, 1500) ||
		!is(f.FalloffUp, 1) || !is(f.FalloffDown, 0.7) || !is(f.SkyIntensity, 4) || !is(f.Inscatter, 0.4) {
		t.Fatalf("atmospheric fog %+v", f)
	}
	if l.VolumetricEnabled == nil || !*l.VolumetricEnabled || !is(l.VolumetricDensity, 0.002) || !is(l.VolumetricNear, 1) ||
		!is(l.VolumetricFar, 60) {
		t.Fatalf("volumetric %v %v %v %v", l.VolumetricEnabled, l.VolumetricDensity, l.VolumetricNear, l.VolumetricFar)
	}

	// Recharge's absent floats read zero; its wind is yaw 0, pitch 90, speed 1.
	rc := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{
		0: {Float: 9}, 3: {Float: 1}, 5: {Float: 2.2},
		9:  v(map[uint16]Value{1: {Float: 90}}),
		10: {Float: 1}, 13: {Type: 2, Uint: 1}, 14: {Float: 0.02}, 17: {Float: 40},
		32: {Float: 100}, 34: {Float: 120}, 35: {Float: 1}, 36: {Float: 1}, 37: {Float: 10}, 38: {Float: 1},
	}))})}))
	if !is(rc.VolumetricNear, 0) || !is(rc.VolumetricFar, 40) || !is(rc.SkyIntensity, 0) || !is(rc.Fog.Offset, 0) ||
		!is(rc.Fog.Intensity, 0) || !is(rc.Fog.NearFalloff, 100) || !is(rc.Fog.SkyIntensity, 10) {
		t.Fatalf("Recharge %+v fog %+v", rc, rc.Fog)
	}
	if !is(rc.WindYaw, 0) || !is(rc.WindPitch, 90) || !is(rc.WindSpeed, 1) {
		t.Fatalf("Recharge wind %v %v %v", rc.WindYaw, rc.WindPitch, rc.WindSpeed)
	}
	if l.BounceTint != nil {
		t.Fatal("Solitude stores no Bounce Tint")
	}
	if o := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{
		3: {Float: 1.87}, 4: {Int: 6}, 19: {Int: 1},
	}))})})); o.BounceTint == nil || *o.BounceTint != (ColorPick{6, 1}) {
		t.Fatalf("Origin bounce tint %+v", o.BounceTint)
	}
	if rc.SkyTint != nil || rc.SunTint != nil || rc.InscatterTint != nil {
		t.Fatal("absent color picks read as set")
	}

	// An absent Enabled stays nil.
	bare := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{0: {Float: 1}}))})}))
	if bare == nil || bare.VolumetricEnabled != nil || !is(bare.VolumetricDensity, 0) {
		t.Fatalf("bare options: %+v", bare)
	}
}

// TestLightingStoreBounceTint (LOCAL-CHANGE (infinite-theater-3d)) reads root[1][39] from the
// match store's map.mvar of Lattice, Vacancy, Origin and Solitude (read-only; skipped when the
// store is absent) and logs every Lights & Atmosphere field each one stores, with its Bounce Tint
// (field 4 index, field 19 palette).
func TestLightingStoreBounceTint(t *testing.T) {
	store := os.Getenv("IT3D_MATCH_STORE")
	if store == "" {
		t.Skip("IT3D_MATCH_STORE not set")
	}
	for name, id := range map[string]string{
		"Lattice": "5cdb5a55-c344-4a19-a9c3-32956560881f", "Vacancy": "a9f88f0c-c579-4668-90b7-cd4cd26f97ea",
		"Origin": "5a9cd4e8-ebdb-4ab7-8b9c-52e5f1cb2009", "Solitude": "eb7f2f94-3ffc-4049-9899-a276378de1b6",
	} {
		buf, err := os.ReadFile(filepath.Join(store, id, "map.mvar"))
		if err != nil {
			t.Logf("%s: %v", name, err)
			continue
		}
		root, err := DecodeRoot(buf)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		hdr, _ := root.Field(1)
		opts, _ := hdr.Field(39)
		ids := make([]int, 0, len(opts.Fields))
		for k := range opts.Fields {
			ids = append(ids, int(k))
		}
		sort.Ints(ids)
		var line []string
		for _, k := range ids {
			f := opts.Fields[uint16(k)]
			line = append(line, fmt.Sprintf("%d=i%d/u%d/f%g", k, f.Int, f.Uint, f.Float))
		}
		l := readLighting(root)
		t.Logf("%s: bounceTint=%+v fields %s", name, l.BounceTint, strings.Join(line, " "))
	}
}
