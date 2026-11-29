// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import (
	"os"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// existeFichier reports whether p names an existing file or folder.
func existeFichier(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// GeometrySearchPathMonde adds to himap.GeometrySearchPath the module of the Forge object
// geometry (the structure of some native maps places Forge catalog objects as instances of its
// sbsp, and their `rtgo` live only there), then the `any` modules of CheminsMateriaux, where
// the tags of the objects the scenario places (`scen`, `mach`, `bloc`, `hlmt`) live. Put last,
// they take precedence over no `pc` geometry. The top-down render keeps himap.GeometrySearchPath.
func GeometrySearchPathMonde(deployRoot, moduleCarte string) ([]string, error) {
	chemins, err := himap.GeometrySearchPath(deployRoot, moduleCarte)
	if err != nil {
		return nil, err
	}
	if p := himap.CheminGeometrieForge(deployRoot); existeFichier(p) {
		chemins = append(chemins, p)
	}
	objets, err := CheminsMateriaux(deployRoot, moduleCarte)
	if err != nil {
		return nil, err
	}
	return append(chemins, objets...), nil
}
