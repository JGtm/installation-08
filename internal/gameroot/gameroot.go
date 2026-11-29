// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package gameroot finds the `deploy` folder of the local Halo Infinite installation, the root
// every game-file reader of the application starts from.
package gameroot

import (
	"log/slog"
	"os"
	"strings"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// DeployRoot returns the `deploy` folder of an installation of Halo Infinite.
//
// The environment variable himap.DeployRootEnv wins and stays an error when it points at
// nothing (it declares an installation). Without it, the first installation that
// himap.ValideDeploy accepts wins: the Steam libraries (the Steam folder of the registry and each
// library of its libraryfolders.vdf), then the Xbox app folders of the fixed drives, then the known
// locations himap.DeployRoot tries. himap.ErrNoDeployRoot when none exists.
func DeployRoot() (string, error) {
	if strings.TrimSpace(os.Getenv(himap.DeployRootEnv)) != "" {
		return himap.DeployRoot()
	}
	for _, boutique := range []himap.Boutique{himap.BoutiqueSteam, himap.BoutiqueXbox} {
		candidats, err := himap.CandidatsInstallation(boutique)
		if err != nil {
			slog.Warn("install candidates partly unreadable", "store", string(boutique), "err", err)
		}
		for _, c := range candidats {
			if himap.ValideDeploy(c) == nil {
				return c, nil
			}
		}
	}
	return himap.DeployRoot()
}
