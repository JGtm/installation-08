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

import (
	"cmp"
	"maps"
	"math"
	"slices"
)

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
	nrm, ok := facing(g, ix)
	return probeFor([3]float64{sx / float64(n), sy / float64(n), sz / float64(n)}, nrm, ok, probes)
}

// probeFor returns the index into probes of the probe a group reflects, of its centroid and, when
// `facesOneWay`, the side `nrm` it faces (`facing`).
func probeFor(centroid, nrm [3]float64, facesOneWay bool, probes []ProbeReflexion) int {
	// LOCAL-CHANGE (infinite-theater-3d, onyx, 2026-11-30): a probe behind the surface cannot see
	// what the surface reflects. For a group that faces one way (its area-weighted face normal,
	// `facing`), the nearest probe on its front side is taken; Recharge's floor 65701def took probe
	// 33, captured in the lit pool room under it, and drew blue. INFERRED rule (the game's own probe
	// pick is not decoded); a group facing no single way, or with no probe in front, keeps the nearest.
	if facesOneWay {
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

// facesSum sums triangles: their area-weighted normals and their areas, each doubled.
type facesSum struct {
	normal [3]float64
	area   float64
}

func (s *facesSum) add(a, b, c [3]float64) {
	u := [3]float64{b[0] - a[0], b[1] - a[1], b[2] - a[2]}
	w := [3]float64{c[0] - a[0], c[1] - a[1], c[2] - a[2]}
	x := [3]float64{u[1]*w[2] - u[2]*w[1], u[2]*w[0] - u[0]*w[2], u[0]*w[1] - u[1]*w[0]}
	s.normal[0], s.normal[1], s.normal[2] = s.normal[0]+x[0], s.normal[1]+x[1], s.normal[2]+x[2]
	s.area += math.Sqrt(x[0]*x[0] + x[1]*x[1] + x[2]*x[2])
}

// side returns the triangles' unit summed normal, and whether they face one way (facingRatio).
func (s *facesSum) side() ([3]float64, bool) {
	n := s.normal
	l := math.Sqrt(n[0]*n[0] + n[1]*n[1] + n[2]*n[2])
	if s.area == 0 || l < facingRatio*s.area {
		return [3]float64{}, false
	}
	return [3]float64{n[0] / l, n[1] / l, n[2] / l}, true
}

// facing returns the unit area-weighted face normal of the triangles ix references (three indices
// each), and whether the group faces one way (facingRatio).
func facing(g *GroupeMaillage, ix []uint32) ([3]float64, bool) {
	var sum facesSum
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
		if ok1 && ok2 && ok3 {
			sum.add(a, b, c)
		}
	}
	nrm, ok := sum.side()
	// The winding's side is the vertex normals' when the group has them: they name the lit side.
	if ok && len(g.Normales) == len(g.Sommets) {
		var vn [3]float64
		for _, i := range ix {
			o := int(i) * 3
			if o+2 < len(g.Normales) {
				vn[0], vn[1], vn[2] = vn[0]+float64(g.Normales[o]), vn[1]+float64(g.Normales[o+1]), vn[2]+float64(g.Normales[o+2])
			}
		}
		if vn[0]*sum.normal[0]+vn[1]*sum.normal[1]+vn[2]*sum.normal[2] < 0 {
			nrm = [3]float64{-nrm[0], -nrm[1], -nrm[2]}
		}
	}
	return nrm, ok
}

// drawnSum gathers a probe pick's centroid and side from a group's triangles, vertex after vertex, for
// a caller that places them as it goes (glb_plantes.go).
type drawnSum struct {
	sum   [3]float64
	n     int
	open  [3][3]float64 // the vertices of the triangle under way
	faces facesSum
}

func (s *drawnSum) add(x, y, z float32) {
	v := [3]float64{float64(x), float64(y), float64(z)}
	s.sum[0], s.sum[1], s.sum[2] = s.sum[0]+v[0], s.sum[1]+v[1], s.sum[2]+v[2]
	s.open[s.n%3] = v
	s.n++
	if s.n%3 == 0 {
		s.faces.add(s.open[0], s.open[1], s.open[2])
	}
}

// probe returns the index into probes of the group's probe (probeFor), -1 for a group of no vertex.
func (s *drawnSum) probe(probes []ProbeReflexion) int {
	if s.n == 0 {
		return -1
	}
	n := float64(s.n)
	nrm, ok := s.faces.side()
	return probeFor([3]float64{s.sum[0] / n, s.sum[1] / n, s.sum[2] / n}, nrm, ok, probes)
}

// probesOfGroup returns the probe of each material g draws: the one `plants` holds for it
// (sondesAvecPlantes), else that of its own triangles.
func probesOfGroup(g *GroupeMaillage, plants map[uint32]int, probes []ProbeReflexion) map[uint32]int {
	ids := slices.Collect(maps.Keys(g.Indices))
	slices.SortFunc(ids, func(a, b uint32) int { return cmp.Compare(len(g.Indices[b]), len(g.Indices[a])) })
	picks := make([]int, len(ids))
	enParallele(len(ids), func(i int) {
		p, ok := plants[ids[i]]
		if !ok {
			p = probeForIndices(g, g.Indices[ids[i]], probes)
		}
		picks[i] = p
	})
	out := make(map[uint32]int, len(ids))
	for i, id := range ids {
		out[id] = picks[i]
	}
	return out
}
