// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"runtime"
	"testing"
)

func TestInstallerUninstallKey(t *testing.T) {
	// The default build's key, as it was before the id became a packaging-set variable.
	saved := InstallerAppID
	InstallerAppID = "9B6C1F2E-4D7A-4E3B-9C58-2A0D6E7F4C11"
	if got, want := installerUninstallKey(), `Software\Microsoft\Windows\CurrentVersion\Uninstall\{9B6C1F2E-4D7A-4E3B-9C58-2A0D6E7F4C11}_is1`; got != want {
		t.Errorf("installerUninstallKey() = %q, want %q", got, want)
	}
	// A variant build's package sets its own id; the key follows it.
	InstallerAppID = "11111111-2222-3333-4444-555555555555"
	if got, want := installerUninstallKey(), `Software\Microsoft\Windows\CurrentVersion\Uninstall\{11111111-2222-3333-4444-555555555555}_is1`; got != want {
		t.Errorf("installerUninstallKey() = %q, want %q", got, want)
	}
	InstallerAppID = saved
}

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
