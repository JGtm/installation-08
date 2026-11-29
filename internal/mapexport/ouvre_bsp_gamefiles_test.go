// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package mapexport

import (
	"fmt"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// ouvreBSPRetenu opens the geometry index of a native map and returns the bsp its anchors pick
// (himap.OuvreBSP on himap.GeometrySearchPath), as the probes of the installed maps read it.
func ouvreBSPRetenu(b *himap.BilanCuisson, opts himap.OptionsCuisson) (*himap.ModuleIndex, himap.BSPInstances, error) {
	chemins, err := himap.GeometrySearchPath(opts.RacineDeploy, opts.CheminModule)
	if err != nil {
		return nil, himap.BSPInstances{}, fmt.Errorf("geometry paths: %w", err)
	}
	return ouvreBSPDans(b, opts, chemins)
}

// ouvreBSPDans is ouvreBSPRetenu on a given search order.
func ouvreBSPDans(b *himap.BilanCuisson, opts himap.OptionsCuisson, chemins []string) (*himap.ModuleIndex, himap.BSPInstances, error) {
	idx, bsp, _, err := himap.OuvreBSP(b, opts, chemins)
	return idx, bsp, err
}
