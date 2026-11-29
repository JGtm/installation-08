// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

import (
	"math"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// instanceNormaleMonde turns a model-space normal into the instance's world space: the inverse
// transpose of the placement (axes and per-axis scale), normalized. A mirrored placement keeps
// the normal on the side the face's (reversed) winding faces.
func instanceNormaleMonde(in himap.Instance, n [3]float32) [3]float32 {
	var a, b, c [3]float64
	for k := 0; k < 3; k++ {
		a[k] = in.Forward[k] * in.Scale[0]
		b[k] = in.Left[k] * in.Scale[1]
		c[k] = in.Up[k] * in.Scale[2]
	}
	bc, ca, ab := produitVectoriel(b, c), produitVectoriel(c, a), produitVectoriel(a, b)
	det := a[0]*bc[0] + a[1]*bc[1] + a[2]*bc[2]
	var w [3]float64
	l := 0.0
	for k := 0; k < 3; k++ {
		w[k] = float64(n[0])*bc[k] + float64(n[1])*ca[k] + float64(n[2])*ab[k]
		if det < 0 {
			w[k] = -w[k]
		}
		l += w[k] * w[k]
	}
	if l == 0 || math.IsNaN(l) || math.IsInf(l, 0) {
		return n
	}
	l = math.Sqrt(l)
	return [3]float32{float32(w[0] / l), float32(w[1] / l), float32(w[2] / l)}
}

func produitVectoriel(u, v [3]float64) [3]float64 {
	return [3]float64{u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]}
}

// ajouteNormales appends the normals of `m`'s vertices (placed by `in`) to the group, whose
// vertices before `m` number `base`. The group keeps normals only while every mesh it holds
// carries them: a mesh without normals (or a group that already lacks them) drops them all, and
// the writer then writes none (ajouteNormalesGLB) rather than misaligned ones.
func (g *GroupeMaillage) ajouteNormales(m *himap.Mesh, in himap.Instance, base int) {
	aligne := len(g.Normales) == 3*base
	if len(m.Normales) != len(m.Vertices) || !aligne {
		g.Normales = nil
		return
	}
	for _, n := range m.Normales {
		w := instanceNormaleMonde(in, n)
		g.Normales = append(g.Normales, w[0], w[1], w[2])
	}
}
