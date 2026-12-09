// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package displaylut

import (
	"math"
	"testing"
)

// pq is ST.2084 of a value in units of 10000 nits (postFx3d PQ_GLSL).
func pq(c float64) float64 {
	t := math.Pow(max(c, 0), 0.1593017578125)
	return math.Pow((18.8515625*t+0.8359375)/(1+18.6875*t), 78.84375)
}

// TestHDROutputLUTDiagonal reads `ad580ea4` from the install and checks its grey diagonal against
// the Library's `libtool lut ad580ea4` (grey PQ 0.125 to 0.0968, 0.25 to 0.2190, 0.5 to 0.4995,
// 1 to 0.7517): read as 8-bit (the old decode) these come out wrong. It logs the cube's output for
// the PQ codes of grey 0.02 and 0.05 (scene x exposure, paper white 200, before the DWS grade).
func TestHDROutputLUTDiagonal(t *testing.T) {
	c, err := ReadHDROutput("")
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	if c.Size != 33 {
		t.Fatalf("size %d, want 33", c.Size)
	}
	for _, w := range []struct{ in, out float64 }{{0.125, 0.0968}, {0.25, 0.2190}, {0.5, 0.4995}, {1, 0.7517}} {
		got := c.Sample(w.in, w.in, w.in)
		for k := range 3 {
			if math.Abs(got[k]-w.out) > 0.0006 {
				t.Fatalf("grey %v -> %v, want %v", w.in, got, w.out)
			}
		}
	}
	for _, grey := range []float64{0.02, 0.05} {
		p := pq(grey * 200e-4)
		t.Logf("grey %.2f: PQ %.4f -> %.4f", grey, p, c.Sample(p, p, p)[1])
	}
}
