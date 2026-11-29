// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import (
	"github.com/JGtm/halo-infinite-files-reader/mapvar"
	"github.com/JGtm/halo-infinite-map-images/himap"
)

// InstanceForge builds the placement instance of a `.mvar` object: himap.InstanceForge (an
// orthonormal Forward/Left/Up basis, Left = Up x Forward) with the per-axis scale of the object
// (`Object.Scale`) applied. himap.InstanceForge places objects at scale 1 on purpose: the game
// does not apply the scale alone (it picks the representation, recentres the model on its
// origin and treats telescopic objects apart, see origine_forge.go and telescopage_forge.go),
// and this package reproduces that chain, so the scale is applied here.
func InstanceForge(o mapvar.Object) himap.Instance {
	in := himap.InstanceForge(o)
	if s := o.Scale; s != nil {
		in.Scale = [3]float64{s.X, s.Y, s.Z}
	}
	return in
}
