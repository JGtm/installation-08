// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. The region permutations a weapon's sight
// draws on its model over the model variant's (Arsenal.ForceRegions), for the third-person model
// (objetVariante) and the first-person rig (modeleDeLArme, ModeleArmePremierePersonne).

package himap

import "sort"

// ForceRegions makes weapon `weap` draw, in each region of `regions`, the permutation named there
// instead of its variant's, where its model's region has that permutation (a region without it
// keeps the variant's). Set before the build; not safe alongside a running build.
func (a *Arsenal) ForceRegions(weap uint32, regions VarianteModele) {
	if len(regions) == 0 {
		return
	}
	if a.regionsForcees == nil {
		a.regionsForcees = map[uint32]VarianteModele{}
	}
	a.regionsForcees[weap] = regions
}

// ExtraitTag returns the decompressed tag `id` of the geometry modules (the readers of a weapon's
// sight chain: weap -> sofd -> sofa -> west).
func (a *Arsenal) ExtraitTag(id uint32) ([]byte, error) {
	return a.geo.Extract(id)
}

// avecRegionsForcees returns variant `v` with the permutations of `force` drawn over it, each only
// where render model `mode` (the decompressed `mode` tag) has that permutation in that region. `v`
// is not modified.
func avecRegionsForcees(mode []byte, v VarianteModele, force VarianteModele) VarianteModele {
	regions, err := ModeRegions(mode)
	if err != nil {
		return v
	}
	out := VarianteModele{}
	for r, p := range v {
		out[r] = p
	}
	// A region absent from the variant keeps its first permutation (permutationDeLaRegion).
	for _, r := range regions {
		p, ok := force[r.Name]
		if !ok {
			continue
		}
		for _, perm := range r.Permutations {
			if perm.Name == p {
				out[r.Name] = p
				break
			}
		}
	}
	return out
}

// empreinteForcees folds a weapon's forced regions into one number for the rig memo's identity
// (0: none).
func empreinteForcees(force VarianteModele) uint64 {
	if len(force) == 0 {
		return 0
	}
	keys := make([]uint32, 0, len(force))
	for r := range force {
		keys = append(keys, r)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	h := uint64(1469598103934665603)
	for _, r := range keys {
		h = (h ^ uint64(r)) * 1099511628211
		h = (h ^ uint64(force[r])) * 1099511628211
	}
	return h
}
