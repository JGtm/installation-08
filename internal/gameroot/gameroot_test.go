// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package gameroot

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// TestDeployRootEnvironmentWins: the environment variable names the installation, and a value
// that points at nothing is an error, never a fallback to a detected install.
func TestDeployRootEnvironmentWins(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(himap.DeployRootEnv, dir)
	got, err := DeployRoot()
	if err != nil || got != dir {
		t.Fatalf("DeployRoot() = %q, %v; want %q", got, err, dir)
	}
	t.Setenv(himap.DeployRootEnv, filepath.Join(dir, "absent"))
	if got, err := DeployRoot(); err == nil {
		t.Fatalf("DeployRoot() = %q, nil; want an error for a missing folder", got)
	}
}

// fakeDisk drives deployRoot without a disk: only the declared deploy folders validate.
type fakeDisk struct {
	env        string
	valid      map[string]bool
	candidates map[himap.Boutique][]string
	drives     []string
	fallback   string
}

func (f fakeDisk) sources() sources {
	return sources{
		env: func(string) string { return f.env },
		validate: func(p string) error {
			if f.valid[p] {
				return nil
			}
			return himap.ErrDeployInvalide
		},
		candidates: func(b himap.Boutique) ([]string, error) { return f.candidates[b], nil },
		drives:     func() []string { return f.drives },
		fallback: func() (string, error) {
			if f.fallback == "" {
				return "", himap.ErrNoDeployRoot
			}
			return f.fallback, nil
		},
	}
}

// TestDeployRootDriveScan: a Steam library or an Xbox install on a drive the brick does not list
// (not in libraryfolders.vdf, or a non-fixed drive) is found by the drive scan.
func TestDeployRootDriveScan(t *testing.T) {
	steam := filepath.Join(`F:\`, driveSteamSuffix)
	xbox := filepath.Join(`G:\`, driveXboxSuffix)
	for name, want := range map[string]string{"steam": steam, "xbox": xbox} {
		t.Run(name, func(t *testing.T) {
			got, err := deployRoot(fakeDisk{
				valid:  map[string]bool{want: true},
				drives: []string{`C:\`, `F:\`, `G:\`},
			}.sources())
			if err != nil || got != want {
				t.Fatalf("deployRoot() = %q, %v; want %q", got, err, want)
			}
		})
	}
}

// TestDeployRootOrder: the brick's candidates win over the drive scan, which wins over the
// known locations; an install that does not validate is skipped; nothing found is the brick's error.
func TestDeployRootOrder(t *testing.T) {
	brick := `E:\Lib\deploy`
	scan := filepath.Join(`F:\`, driveSteamSuffix)
	known := `C:\known\deploy`
	d := fakeDisk{
		valid:      map[string]bool{brick: true, scan: true},
		candidates: map[himap.Boutique][]string{himap.BoutiqueSteam: {`E:\Gone\deploy`, brick}},
		drives:     []string{`F:\`},
		fallback:   known,
	}
	if got, err := deployRoot(d.sources()); err != nil || got != brick {
		t.Fatalf("brick candidate: deployRoot() = %q, %v; want %q", got, err, brick)
	}
	d.valid = map[string]bool{scan: true}
	if got, err := deployRoot(d.sources()); err != nil || got != scan {
		t.Fatalf("drive scan: deployRoot() = %q, %v; want %q", got, err, scan)
	}
	d.valid = nil
	if got, err := deployRoot(d.sources()); err != nil || got != known {
		t.Fatalf("known locations: deployRoot() = %q, %v; want %q", got, err, known)
	}
	d.fallback = ""
	if _, err := deployRoot(d.sources()); !errors.Is(err, himap.ErrNoDeployRoot) {
		t.Fatalf("nothing found: err = %v; want ErrNoDeployRoot", err)
	}
}
