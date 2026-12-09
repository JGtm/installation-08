// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

// The same folder reached another way (Windows): a junction, a symlinked or junctioned parent,
// the \\?\ spelling, an 8.3 short name, a subst drive and the administrative UNC share. Each
// must be refused with every match left whole. A mapped network drive is not created here (it
// needs a share and a logon mapping); it is the UNC case with a letter in front.

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

func junction(t *testing.T, link, target string) {
	t.Helper()
	if out, err := exec.Command("cmd", "/d", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
		t.Fatalf("mklink /J: %v %s", err, out)
	}
	t.Cleanup(func() { _ = os.Remove(link) }) // removes the link, never its target
}

// refusedWhole moves from into to and wants a refusal with every match still whole in from.
func refusedWhole(t *testing.T, from, to string, ids []string) {
	t.Helper()
	p, err := MoveMatches(context.Background(), from, to, nil)
	if err == nil {
		t.Errorf("%s: move into the same store accepted (done %d, kept %v)", to, p.Done, p.Kept)
	}
	if !wholeIn(t, from, ids) {
		t.Fatalf("%s: A MATCH WAS LOST", to)
	}
}

func TestMoveRefusesJunctionToSelf(t *testing.T) {
	from, ids := storeWith(t, 2)
	link := filepath.Join(t.TempDir(), "link")
	junction(t, link, from)
	refusedWhole(t, from, link, ids)
}

func TestMoveRefusesLongPathSpelling(t *testing.T) {
	from, ids := storeWith(t, 2)
	refusedWhole(t, from, `\\?\`+from, ids)
}

func TestMoveRefusesJunctionedParent(t *testing.T) {
	from, ids := storeWith(t, 2)
	link := filepath.Join(t.TempDir(), "parent-link")
	junction(t, link, filepath.Dir(from))
	refusedWhole(t, from, filepath.Join(link, filepath.Base(from)), ids)
}

func TestMoveRefusesSymlinkedParent(t *testing.T) {
	from, ids := storeWith(t, 2)
	link := filepath.Join(t.TempDir(), "parent-symlink")
	if err := os.Symlink(filepath.Dir(from), link); err != nil {
		t.Skipf("symlinks need Developer Mode or admin here: %v", err)
	}
	t.Cleanup(func() { _ = os.Remove(link) })
	refusedWhole(t, from, filepath.Join(link, filepath.Base(from)), ids)
}

func TestMoveRefusesShortName(t *testing.T) {
	from, ids := storeWith(t, 2)
	long, _ := windows.UTF16PtrFromString(from)
	buf := make([]uint16, 1024)
	n, err := windows.GetShortPathName(long, &buf[0], uint32(len(buf)))
	short := windows.UTF16ToString(buf[:n])
	if err != nil || n == 0 || strings.EqualFold(short, from) {
		t.Skipf("no 8.3 name for %s on this volume (%v)", from, err)
	}
	refusedWhole(t, from, short, ids)
}

func TestMoveRefusesUNCShare(t *testing.T) {
	from, ids := storeWith(t, 2)
	vol := filepath.VolumeName(from)
	unc := `\\localhost\` + strings.TrimSuffix(vol, ":") + `$` + from[len(vol):]
	if _, err := os.Stat(unc); err != nil {
		t.Skipf("administrative share not reachable: %v", err)
	}
	refusedWhole(t, from, unc, ids)
}

func TestMoveRefusesSubstDrive(t *testing.T) {
	from, ids := storeWith(t, 2)
	letter := ""
	for c := 'Q'; c <= 'W'; c++ {
		if _, err := os.Stat(string(c) + `:\`); err != nil {
			letter = string(c) + ":"
			break
		}
	}
	if letter == "" {
		t.Skip("no free drive letter Q-W")
	}
	if out, err := exec.Command("subst", letter, filepath.Dir(from)).CombinedOutput(); err != nil {
		t.Skipf("subst: %v %s", err, out)
	}
	t.Cleanup(func() { _ = exec.Command("subst", letter, "/d").Run() })
	refusedWhole(t, from, fmt.Sprintf(`%s\%s`, letter, filepath.Base(from)), ids)
}
