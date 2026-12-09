// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"testing"

	"golang.org/x/sys/windows"
)

func TestGrowWindowRect(t *testing.T) {
	wa := windows.Rect{Left: 0, Top: 0, Right: 3840, Bottom: 2088}
	cases := []struct {
		name   string
		r      windows.Rect
		dw, dh int32
		want   windows.Rect
	}{
		{"grows in place", windows.Rect{Left: 100, Top: 100, Right: 2065, Bottom: 1354}, 60, 80, windows.Rect{Left: 100, Top: 100, Right: 2125, Bottom: 1434}},
		{"moves left and up to stay on screen", windows.Rect{Left: 3000, Top: 1500, Right: 3800, Bottom: 2000}, 500, 300, windows.Rect{Left: 2540, Top: 1288, Right: 3840, Bottom: 2088}},
		{"clamps to the work area", windows.Rect{Left: 0, Top: 0, Right: 3000, Bottom: 2000}, 2000, 2000, wa},
		{"never shrinks", windows.Rect{Left: 10, Top: 10, Right: 1010, Bottom: 810}, -50, -50, windows.Rect{Left: 10, Top: 10, Right: 1010, Bottom: 810}},
	}
	for _, c := range cases {
		if got := growWindowRect(c.r, wa, c.dw, c.dh); got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}
