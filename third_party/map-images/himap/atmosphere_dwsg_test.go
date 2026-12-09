// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, tests atmosphere_dwsg.go.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestAtmosphereDwsgReadsVacancyValues(t *testing.T) {
	raw := make([]byte, 0x10+atmosphereFinBloc)
	a := 0x10
	put := func(off int, v float32) { binary.LittleEndian.PutUint32(raw[a+off:], math.Float32bits(v)) }
	// Vacancy's canvas fo09_academy (Library dwsg-sky-atmosphere.md).
	put(0x16C, 5)
	put(0x174, 0.6)
	put(0x17C, 40)
	put(0x188, 0.223)
	put(0x790, 500)
	put(0x794, 0.8)
	put(0x7C4, 18)
	put(0x7DC, 0.120)
	put(0x7E4, 0.687)
	put(0x7D8, float32(math.NaN()))
	got, ok := litAtmosphereDwsg(raw, a)
	if !ok {
		t.Fatal("block not read")
	}
	at, sf := got.Atmosphere, got.BrouillardDiffusion
	near := func(v any, w float64) bool { f, _ := v.(float64); return math.Abs(f-w) < 1e-5 }
	if !near(at["atmosphereDensity"], 5) || !near(at["ozone"], 0.6) || !near(at["rayleighScale"], 40) {
		t.Fatalf("atmosphere %v", at)
	}
	if c := at["rayleighMultTint"].([]float64); math.Abs(c[0]-0.223) > 1e-5 {
		t.Fatalf("tint %v", c)
	}
	if !near(sf["depthScale"], 500) || !near(sf["brunetonIntensity"], 0.8) || !near(sf["rayleighStrength"], 18) {
		t.Fatalf("scattering fog %v", sf)
	}
	if c := sf["fakeInscatteringColor"].([]float64); math.Abs(c[2]-0.687) > 1e-5 {
		t.Fatalf("fake color %v", c)
	}
	if !near(sf["fakeInscatteringExtinction"], 0) {
		t.Fatal("a NaN field must go out as 0")
	}
	if _, ok := litAtmosphereDwsg(raw[:a+0x100], a); ok {
		t.Fatal("a short block must not read")
	}
}

// TestAtmosphereDwsgNebula: Nebula Intensity goes out only under the Dynamic Vista anchor (flags
// 0x00ff at +0x180c), as on Outlook's dwsg f2abcd63 (Nebula 1, Library vista.go).
func TestAtmosphereDwsgNebula(t *testing.T) {
	raw := make([]byte, 0x10+0x1830)
	a := 0x10
	binary.LittleEndian.PutUint32(raw[a+0x1820:], math.Float32bits(1))
	got, _ := litAtmosphereDwsg(raw, a)
	if _, ok := got.Atmosphere["nebulaIntensity"]; ok {
		t.Fatal("nebulaIntensity published without the flags anchor")
	}
	binary.LittleEndian.PutUint16(raw[a+0x180c:], 0x00ff)
	got, _ = litAtmosphereDwsg(raw, a)
	if n, _ := got.Atmosphere["nebulaIntensity"].(float64); n != 1 {
		t.Fatalf("nebulaIntensity = %v, want 1", got.Atmosphere["nebulaIntensity"])
	}
	short := make([]byte, 0x10+atmosphereFinBloc)
	if got, _ := litAtmosphereDwsg(short, a); got.Atmosphere["nebulaIntensity"] != nil {
		t.Fatal("nebulaIntensity read past a short root")
	}
}
