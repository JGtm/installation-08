// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package gameroot finds the `deploy` folder of the local Halo Infinite installation, the root
// every game-file reader of the application starts from.
package gameroot

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// Folder layouts the brick does not list: a Steam library created at the root of a drive and
// not declared in libraryfolders.vdf, and the Xbox app folder on any drive.
var (
	driveSteamSuffix = filepath.Join("SteamLibrary", "steamapps", "common", "Halo Infinite", "deploy")
	driveXboxSuffix  = filepath.Join("XboxGames", "Halo Infinite", "Content", "deploy")
)

// sources are the system reads of deployRoot, injected so the search is tested without a disk.
type sources struct {
	env        func(string) string
	validate   func(string) error
	candidates func(himap.Boutique) ([]string, error)
	drives     func() []string
	fallback   func() (string, error)
}

// DeployRoot returns the `deploy` folder of an installation of Halo Infinite.
//
// The environment variable himap.DeployRootEnv wins and stays an error when it points at
// nothing (it declares an installation). Without it, the first folder that himap.ValideDeploy
// accepts wins, in this order:
//
//  1. the Steam libraries (the Steam folder of the registry and each library of its
//     libraryfolders.vdf), then the Xbox app folders of the fixed drives
//     (himap.CandidatsInstallation);
//  2. every existing drive C..Z, `<drive>\SteamLibrary\...` then `<drive>\XboxGames\...`;
//  3. the known locations himap.DeployRoot tries, which also returns himap.ErrNoDeployRoot when
//     none exists.
func DeployRoot() (string, error) {
	return deployRoot(sources{
		env:        os.Getenv,
		validate:   himap.ValideDeploy,
		candidates: himap.CandidatsInstallation,
		drives:     existingDrives,
		fallback:   himap.DeployRoot,
	})
}

func deployRoot(s sources) (string, error) {
	if strings.TrimSpace(s.env(himap.DeployRootEnv)) != "" {
		return s.fallback()
	}
	for _, store := range []himap.Boutique{himap.BoutiqueSteam, himap.BoutiqueXbox} {
		cands, err := s.candidates(store)
		if err != nil {
			slog.Warn("install candidates partly unreadable", "store", string(store), "err", err)
		}
		for _, c := range cands {
			if s.validate(c) == nil {
				return c, nil
			}
		}
	}
	for _, drive := range s.drives() {
		for _, suffix := range []string{driveSteamSuffix, driveXboxSuffix} {
			if c := filepath.Join(drive, suffix); s.validate(c) == nil {
				return c, nil
			}
		}
	}
	return s.fallback()
}

// existingDrives returns the root of every existing drive C..Z (`C:\`, `D:\`, ...); a missing
// drive is skipped.
func existingDrives() []string {
	var drives []string
	for c := 'C'; c <= 'Z'; c++ {
		root := string(c) + ":" + string(os.PathSeparator)
		if _, err := os.Stat(root); err == nil {
			drives = append(drives, root)
		}
	}
	return drives
}
