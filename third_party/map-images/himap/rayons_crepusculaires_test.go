// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d, feat/god-rays): synthetic crepuscular block decoding.
package himap

import (
	"encoding/binary"
	"testing"
)

// TestLightShaftsFoggLayout: Live Fire's fogg a6a053d4 crepuscular block (infinite-library
// livefire-look-audit.md "Sun glare and bloom" item 4) read at +0x16C and exported as is.
func TestLightShaftsFoggLayout(t *testing.T) {
	raw := make([]byte, foggTailleRacine)
	b := foggOffRayons
	binary.LittleEndian.PutUint32(raw[b:], 3)
	for i, v := range []float32{0.315, 0.376, 0.4, 1, 2, 0.8, 0.2, 200, 0.1, 50} {
		putF32(raw, b+rayonsOffTeinte+4*i, v)
	}
	r := litRayonsFogg(raw, 0)
	if !r.Lu || r.Drapeaux != 3 || r.RayonAngulaire != 0 {
		t.Fatalf("read %+v", r)
	}
	near := func(a, b float64) bool { return a-b < 1e-6 && b-a < 1e-6 }
	if !near(r.Teinte[0], 0.315) || !near(r.Teinte[2], 0.4) || r.Intensite != 1 || r.Saturation != 2 ||
		!near(r.Variation, 0.8) || !near(r.Declin, 0.2) || r.DistanceMax != 200 || !near(r.Densite, 0.1) || r.DistanceLanceur != 50 {
		t.Fatalf("values %+v", r)
	}
	scene := extrasEclairage(&MaillageMonde{Brouillard: &Brouillard{Fogg: 0xa6a053d4, Rayons: r}})
	e, ok := scene[CleRayonsGLB].(map[string]any)
	if !ok || e["flags"] != uint32(3) || e["minCasterDistance"] != 50.0 || e["fogg"] != uint32(0xa6a053d4) {
		t.Fatalf("extras %v", scene[CleRayonsGLB])
	}
	// No fogg read: no key; a root too short: nothing read.
	if extrasRayons(&Brouillard{}) != nil || litRayonsFogg(make([]byte, 0x1A0), 0).Lu {
		t.Fatal("expected nothing")
	}
}
