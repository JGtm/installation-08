// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d, onyx): synthetic CVW Light Controls decoding (cvw_dwsg.go).
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

// TestCvwDwsgLit: a synthetic dwsg root carrying Live Fire's CVW values (Library
// indirect-scale.md Round 2 table) at the documented offsets reads back by key, and goes out under
// levelupSky.cvw.
func TestCvwDwsgLit(t *testing.T) {
	racine := cielRacineSynth(cielReference)
	ecrire := func(o int, v float64) { binary.LittleEndian.PutUint32(racine[o:], math.Float32bits(float32(v))) }
	binary.LittleEndian.PutUint32(racine[0x17B4:], 1)
	binary.LittleEndian.PutUint32(racine[0x17B8:], 1)
	ecrire(0x17BC, 0.25)
	ecrire(0x17C0, -0.5)
	ecrire(0x17C4, 0.75)
	ecrire(0x17D8, 2)
	ecrire(0x17EC, 1.5)
	ecrire(0x17F0, 1.5)
	ecrire(0x17F4, 5)
	ecrire(0x17F8, 30)
	ecrire(0x17FC, 3)
	ecrire(0x1800, 15)
	ecrire(0x1804, 0.98)
	binary.LittleEndian.PutUint16(racine[0x1808:], 2)
	c, ok, err := litCielDwsg(synthTagHimap([][]byte{racine}))
	if err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	if c.CVW == nil {
		t.Fatal("CVW not read")
	}
	f := func(k string) float64 { return c.CVW[k].(float64) }
	for k, want := range map[string]float64{"skyScalar": 1.5, "bounceScalar": 1.5, "indirectNear": 5, "indirectFar": 30,
		"indirectNearAmount": 3, "indirectFarAmount": 15, "bounceShaping": float64(float32(0.98)), "directIntensityFirstPerson": 2} {
		if got := f(k); got != want {
			t.Errorf("%s = %v, want %v", k, got, want)
		}
	}
	if d := c.CVW["lightDirection"].([]float64); d[0] != 0.25 || d[1] != -0.5 || d[2] != 0.75 {
		t.Errorf("lightDirection %v", d)
	}
	if c.CVW["enabled"] != 1 || c.CVW["firstPerson"] != 1 || c.CVW["teamOverride"] != 2 {
		t.Errorf("enabled %v firstPerson %v teamOverride %v", c.CVW["enabled"], c.CVW["firstPerson"], c.CVW["teamOverride"])
	}
	if e := extrasCiel(&c); e["cvw"] == nil {
		t.Fatal("levelupSky.cvw absent")
	}
}

// TestCvwDwsgCourt: a root too short for the block reads no CVW and leaves no cvw key.
func TestCvwDwsgCourt(t *testing.T) {
	if _, ok := litCvwDwsg(make([]byte, 0x1800), 0); ok {
		t.Fatal("a short root read a CVW block")
	}
	c := cielReference
	if e := extrasCiel(&c); e["cvw"] != nil {
		t.Fatal("cvw exported without a read block")
	}
}
