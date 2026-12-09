// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, tests camerafx_dwsg.go.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestCameraFxDwsgReadsSolitudeCanvas(t *testing.T) {
	raw := make([]byte, 0x10+cameraFxFinBloc+2)
	a := 0x10
	put := func(off int, v float32) { binary.LittleEndian.PutUint32(raw[a+off:], math.Float32bits(v)) }
	// fo11_blank's dwsg d2a7a22f as stored (Library display-scale.md section 9).
	binary.LittleEndian.PutUint16(raw[a+0x204:], 0x03ff)
	binary.LittleEndian.PutUint32(raw[a+0x208:], 0x3ffff)
	binary.LittleEndian.PutUint16(raw[a+0x210:], 0x0004)
	put(0x214, 0.25)
	put(0x218, 0.1)
	put(0x21C, 1.5)
	put(0x220, -1)
	put(0x224, 1)
	put(0x234, 0.1)
	put(0x23C, 0.5)
	got, ok := litCameraFxDwsg(raw, a)
	if !ok {
		t.Fatal("block not read")
	}
	want := map[string]any{
		"overrideFlags": 0x03ff, "exposureOverrideFlags": 0x3ffff, "flags": 4, "autoTarget": true,
		"exposure": 0.25, "min": -1.0, "max": 1.0, "targetLuminance": 0.0, "blendSpeed": 1.5,
		"sensitivity": 0.5, "sensitivityFlags": 0, "compensationFlags": 0, "lock": 0.0,
	}
	for k, w := range want {
		g := got[k]
		if gf, ok := g.(float64); ok {
			if math.Abs(gf-w.(float64)) > 1e-6 {
				t.Errorf("%s = %v, want %v", k, g, w)
			}
			continue
		}
		if g != w {
			t.Errorf("%s = %v, want %v", k, g, w)
		}
	}
	if _, ok := litCameraFxDwsg(raw[:a+0x200], a); ok {
		t.Fatal("short block read")
	}
	if _, ok := got["grade"]; ok {
		t.Fatal("grade read past the block")
	}
}

func TestCameraFxDwsgReadsStreetsGrade(t *testing.T) {
	a := 0x10
	raw := make([]byte, a+cameraFxFinGrade)
	put := func(off int, v float32) { binary.LittleEndian.PutUint32(raw[a+off:], math.Float32bits(v)) }
	// Streets' dwsg e5149def as stored (`libtool look e5149def`, Library look-audit-exposure.md Q3).
	put(0x36C, 1)
	put(0x374, 0.95)
	put(0x378, 1.04)
	put(0x37C, 0.5)
	put(0x394, 0.04)
	put(0x398, 0.04)
	put(0x39C, 1)
	put(0x3A0, -0.02)
	put(0x3AC, 1)
	got, ok := litCameraFxDwsg(raw, a)
	if !ok {
		t.Fatal("block not read")
	}
	g, ok := got["grade"].(map[string]any)
	if !ok {
		t.Fatal("grade not read")
	}
	near := func(k string, v, w float64) {
		if math.Abs(v-w) > 1e-6 {
			t.Errorf("%s = %v, want %v", k, v, w)
		}
	}
	near("weight", g["weight"].(float64), 1)
	near("saturation", g["saturation"].(float64), 0.95)
	near("contrast", g["contrast"].(float64), 1.04)
	near("contrastMidpoint", g["contrastMidpoint"].(float64), 0.5)
	near("gamma.y", g["gamma"].([]float64)[1], 0.04)
	near("gammaLuma", g["gammaLuma"].(float64), 1)
	near("gain.x", g["gain"].([]float64)[0], -0.02)
	near("gainLuma", g["gainLuma"].(float64), 1)
	near("liftLuma", g["liftLuma"].(float64), 0)
}

// TestCameraFxDwsgReadsLiveFireBloom: Live Fire's dwsg 2a914ee0 Bloom fields as stored (`libtool
// look sgh_interlock`, Library livefire-look-audit.md "Sun glare and bloom" item 1).
func TestCameraFxDwsgReadsLiveFireBloom(t *testing.T) {
	a := 0x10
	raw := make([]byte, a+cameraFxFinGrade)
	put := func(off int, v float32) { binary.LittleEndian.PutUint32(raw[a+off:], math.Float32bits(v)) }
	for _, o := range dwsgBloomBlocs {
		binary.LittleEndian.PutUint16(raw[a+o:], 0x0010)
	}
	binary.LittleEndian.PutUint16(raw[a+0x2DC:], 0x0011) // one "use default" block, to see the flags go out
	put(0x29C, 0.1)
	put(0x2A8, 1)
	put(0x2B0, 1)
	put(0x2D0, 0.2)
	put(0x2E0, 0.3)
	put(0x2E4, 0.5)
	put(0x2E8, 0.4)
	put(0x2F8, 0.333)
	put(0x2FC, 0.568)
	put(0x300, 1)
	got, ok := litCameraFxDwsg(raw, a)
	if !ok {
		t.Fatal("block not read")
	}
	b, ok := got["bloom"].(map[string]any)
	if !ok {
		t.Fatal("bloom not read")
	}
	near := func(k string, v, w float64) {
		if math.Abs(v-w) > 1e-6 {
			t.Errorf("%s = %v, want %v", k, v, w)
		}
	}
	near("highlight", b["highlight"].(float64), 0.1)
	near("highlightOffset", b["highlightOffset"].(float64), 1)
	near("threshold", b["threshold"].(float64), 1)
	near("ambient", b["ambient"].(float64), 0)
	near("intensity", b["intensity"].(float64), 0.2)
	near("layers.z", b["layers"].([]float64)[2], 0.4)
	near("tint.y", b["tint"].([]float64)[1], 0.568)
	if f := b["blockFlags"].([]int); f[0] != 0x10 || f[4] != 0x11 || len(f) != 6 {
		t.Errorf("blockFlags = %v", f)
	}
}

// TestCameraFxDwsgRechargeExportedOnNativeMap: a native map (no Forge lighting) exports its dwsg
// Camera FX block under levelupSky.cameraFx, the block the game meters on for every map (the sred
// Enable DWS bit; Library look-audit-exposure.md Q1). Recharge's dwsg c4e7ef16 as stored: flags
// 0x0004, E 1.75 in [0, 3], max change 0.1, blend speed 1.5, sensitivity 0.5.
func TestCameraFxDwsgRechargeExportedOnNativeMap(t *testing.T) {
	raw := make([]byte, 0x10+cameraFxFinBloc+2)
	a := 0x10
	put := func(off int, v float32) { binary.LittleEndian.PutUint32(raw[a+off:], math.Float32bits(v)) }
	binary.LittleEndian.PutUint16(raw[a+0x204:], 0x03ff)
	binary.LittleEndian.PutUint32(raw[a+0x208:], 0x3ffff)
	binary.LittleEndian.PutUint16(raw[a+0x210:], 0x0004)
	put(0x214, 1.75)
	put(0x218, 0.1)
	put(0x21C, 1.5)
	put(0x220, 0)
	put(0x224, 3)
	put(0x234, 0.1)
	put(0x23C, 0.5)
	cfx, ok := litCameraFxDwsg(raw, a)
	if !ok {
		t.Fatal("block not read")
	}
	scene := extrasEclairage(&MaillageMonde{CielDwsg: &CielDwsg{CameraFx: cfx}})
	sky, ok := scene[CleCielGLB].(map[string]any)
	if !ok {
		t.Fatalf("no %s on a native map: %v", CleCielGLB, scene)
	}
	got, ok := sky["cameraFx"].(map[string]any)
	if !ok {
		t.Fatalf("no cameraFx under %s: %v", CleCielGLB, sky)
	}
	for k, w := range map[string]float64{"exposure": 1.75, "min": 0, "max": 3, "maxChange": 0.1, "blendSpeed": 1.5, "sensitivity": 0.5} {
		if g, _ := got[k].(float64); math.Abs(g-w) > 1e-6 {
			t.Errorf("%s = %v, want %v", k, got[k], w)
		}
	}
	if got["autoTarget"] != true {
		t.Errorf("autoTarget = %v, want true", got["autoTarget"])
	}
}
