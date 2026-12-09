// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package displaylut

import (
	"math"
	"testing"
)

// TestCubeSampleTrilinear: the identity cube samples back its coordinate (the half-texel rule maps
// 0 and 1 onto the end texels' centers), and a value between grid points interpolates.
func TestCubeSampleTrilinear(t *testing.T) {
	const n = 3
	c := Cube{Size: n, RGBA: make([]float32, n*n*n*4)}
	for z := 0; z < n; z++ {
		for y := 0; y < n; y++ {
			for x := 0; x < n; x++ {
				i := ((z*n+y)*n + x) * 4
				c.RGBA[i], c.RGBA[i+1], c.RGBA[i+2], c.RGBA[i+3] = float32(x)/(n-1), float32(y)/(n-1), float32(z)/(n-1), 1
			}
		}
	}
	for _, v := range [][3]float64{{0, 0, 0}, {1, 1, 1}, {0.25, 0.6, 0.9}, {1.5, -1, 0.5}} {
		got := c.Sample(v[0], v[1], v[2])
		for k := range 3 {
			want := min(max(v[k], 0), 1)
			if math.Abs(got[k]-want) > 1e-6 {
				t.Fatalf("Sample%v = %v, want channel %d %v", v, got, k, want)
			}
		}
	}
}
