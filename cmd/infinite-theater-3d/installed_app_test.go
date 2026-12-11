// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"runtime"
	"testing"
)

func TestSameInstallDir(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows paths")
	}
	cases := []struct {
		loc, dir string
		want     bool
	}{
		{`C:\Users\a\AppData\Local\Programs\Hindsight\`, `C:\Users\a\AppData\Local\Programs\Hindsight`, true},
		{`c:\users\a\appdata\local\programs\hindsight`, `C:\Users\a\AppData\Local\Programs\Hindsight`, true},
		{`C:\Users\a\AppData\Local\Programs\Hindsight\`, `C:\Users\a\AppData\Local\infinite-theater-3d\bin`, false},
		{``, `C:\x`, false},
		{`C:\x\`, ``, false},
	}
	for _, c := range cases {
		if got := sameInstallDir(c.loc, c.dir); got != c.want {
			t.Errorf("sameInstallDir(%q, %q) = %v, want %v", c.loc, c.dir, got, c.want)
		}
	}
}
