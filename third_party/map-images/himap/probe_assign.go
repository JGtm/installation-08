// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/probe_assign.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — probe_assign.go: which reflection probe a mesh/material group reflects.
//
// Granularity: one probe per (GroupeMaillage, material GlobalID) pair — the same unit glb.go
// already turns into one glTF primitive — not per triangle. Installation 08's probes3d.ts
// splitByProbe assigns per triangle; doing that here would mean re-chunking every material's own
// index list by spatial region (and re-deriving UVs/normals per chunk), a much bigger rewrite than
// this pass budgets for. A material group's own centroid (the mean of every vertex its index list
// touches, repeats and all — a material drawn over more triangles in one spot pulls its centroid
// there, which is the right bias for a nearest-probe pick) stands in for "where this group is", and
// NearestDecodedProbe picks the probe closest to it. Coarser than per-triangle at a group that
// straddles two probes' territory (the whole group reflects whichever probe is nearest its
// centroid, not a blend), finer than the first pass's one-probe-per-level; documented in
// docs/SOLVED.md "Reflection cube maps".
//
// This is the Library's approximation, not the game's rule. The game blends, per pixel, every probe
// whose volume contains the pixel (reflection_volumes.go, The Library's
// docs/research/reflection-probe-volumes.md); each probe's volume is published beside it in the
// GLB (`levelupReflections[i].volume`) for a renderer that evaluates that per fragment.
package himap

import "math"

// probeForIndices returns the index into probes of the probe nearest the centroid of the vertices
// ix references into g.Sommets (three uint32 per triangle, as GroupeMaillage.Indices stores them),
// or -1 when probes is empty or ix touches no vertex.
func probeForIndices(g *GroupeMaillage, ix []uint32, probes []ProbeReflexion) int {
	if len(probes) == 0 {
		return -1
	}
	var sx, sy, sz float64
	n := 0
	for _, idx := range ix {
		o := int(idx) * 3
		if o+2 >= len(g.Sommets) {
			continue
		}
		sx += float64(g.Sommets[o])
		sy += float64(g.Sommets[o+1])
		sz += float64(g.Sommets[o+2])
		n++
	}
	if n == 0 {
		return -1
	}
	centroid := [3]float64{sx / float64(n), sy / float64(n), sz / float64(n)}
	// LOCAL-CHANGE (infinite-theater-3d, onyx, 2026-11-30): a probe behind the surface cannot see
	// what the surface reflects. For a group that faces one way (its area-weighted face normal,
	// `facing`), the nearest probe on its front side is taken; Recharge's floor 65701def took probe
	// 33, captured in the lit pool room under it, and drew blue. INFERRED rule (the game's own probe
	// pick is not decoded); a group facing no single way, or with no probe in front, keeps the nearest.
	if nrm, ok := facing(g, ix); ok {
		var front [][3]float64
		var rank []int
		for i, pr := range probes {
			d := [3]float64{pr.Position[0] - centroid[0], pr.Position[1] - centroid[1], pr.Position[2] - centroid[2]}
			if d[0]*nrm[0]+d[1]*nrm[1]+d[2]*nrm[2] > 0 {
				front = append(front, pr.Position)
				rank = append(rank, i)
			}
		}
		if k := nearestPosition(front, centroid); k >= 0 {
			return rank[k]
		}
	}
	return NearestDecodedProbe(probes, centroid)
}

// facingRatio: a group faces one way when its summed face normal keeps at least this share of its
// summed face areas (a flat floor keeps all of it, a closed box none). INFERRED threshold.
const facingRatio = 0.5

// facing returns the unit area-weighted face normal of the triangles ix references (three indices
// each), and whether the group faces one way (facingRatio).
func facing(g *GroupeMaillage, ix []uint32) ([3]float64, bool) {
	var sum [3]float64
	area := 0.0
	v := func(i uint32) ([3]float64, bool) {
		o := int(i) * 3
		if o+2 >= len(g.Sommets) {
			return [3]float64{}, false
		}
		return [3]float64{float64(g.Sommets[o]), float64(g.Sommets[o+1]), float64(g.Sommets[o+2])}, true
	}
	for t := 0; t+2 < len(ix); t += 3 {
		a, ok1 := v(ix[t])
		b, ok2 := v(ix[t+1])
		c, ok3 := v(ix[t+2])
		if !ok1 || !ok2 || !ok3 {
			continue
		}
		u := [3]float64{b[0] - a[0], b[1] - a[1], b[2] - a[2]}
		w := [3]float64{c[0] - a[0], c[1] - a[1], c[2] - a[2]}
		x := [3]float64{u[1]*w[2] - u[2]*w[1], u[2]*w[0] - u[0]*w[2], u[0]*w[1] - u[1]*w[0]}
		sum[0], sum[1], sum[2] = sum[0]+x[0], sum[1]+x[1], sum[2]+x[2]
		area += math.Sqrt(x[0]*x[0] + x[1]*x[1] + x[2]*x[2])
	}
	l := math.Sqrt(sum[0]*sum[0] + sum[1]*sum[1] + sum[2]*sum[2])
	if area == 0 || l < facingRatio*area {
		return [3]float64{}, false
	}
	// The winding's side is the vertex normals' when the group has them: they name the lit side.
	if len(g.Normales) == len(g.Sommets) {
		var vn [3]float64
		for _, i := range ix {
			o := int(i) * 3
			if o+2 < len(g.Normales) {
				vn[0], vn[1], vn[2] = vn[0]+float64(g.Normales[o]), vn[1]+float64(g.Normales[o+1]), vn[2]+float64(g.Normales[o+2])
			}
		}
		if vn[0]*sum[0]+vn[1]*sum[1]+vn[2]*sum[2] < 0 {
			l = -l
		}
	}
	return [3]float64{sum[0] / l, sum[1] / l, sum[2] / l}, true
}
