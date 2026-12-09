// LOCAL-CHANGE (infinite-theater-3d, onyx): textures_natives.go — on a High map build, the layer
// textures stretched thin over large surfaces keep the game's own size instead of the High cap
// (Jordan, 2026-11-24 asked for it; 2026-11-30 picked 64 texels per meter from the census of
// Live Fire, Recharge and Streets: +60, +32 and +8 MiB of GPU memory).
package himap

import "math"

const (
	// NatifTexelsMin, NatifTexelsMax: a layer texture whose lowest texel density at the cap (texels
	// per meter over the surfaces it covers) lies in [min, max) is read at its native size. Under
	// the minimum the surface is km-scale far geometry, where native size shows nothing.
	NatifTexelsMin = 8.0
	NatifTexelsMax = 64.0
	// natifSurfaceMin: a material counts toward a texture's density only from this world area
	// (m²); a sliver says nothing about how a texture looks.
	natifSurfaceMin = 1.0
	// coteNative: the read size that keeps a bitmap's base level.
	coteNative = 1 << 16
)

// tailleNative gives a bitmap's base size from its tag; ok false when it cannot be read.
type tailleNative func(id uint32) (w, h int, ok bool)

// tailleBitmap reads bitmap `id`'s base size from its tag header in `idx`.
func tailleBitmap(idx *ModuleIndex, id uint32) (int, int, bool) {
	m, f, ok := idx.entree(id)
	if !ok || f.Group != GroupeBitmap {
		return 0, 0, false
	}
	brut, err := m.Extract(f)
	if err != nil {
		return 0, 0, false
	}
	tag := brut
	if n := f.HeaderSize + f.TagDataSize; n > 0 && n <= len(brut) {
		tag = brut[:n]
	}
	e, err := litEnteteBitmap(tag)
	if err != nil {
		return 0, 0, false
	}
	return e.larg, e.haut, true
}

// coteAuPlafond is the size a bitmap of base w x h is read at under cap `cote`: its largest mip
// level whose larger side fits (lisNiveaux, decodeNiveau).
func coteAuPlafond(w, h, cote int) (int, int) {
	for max(w, h) > cote && w > 1 && h > 1 {
		w, h = max(w/2, 1), max(h/2, 1)
	}
	return w, h
}

// texturesNatives chooses the layer textures (color, normal, control, detail) that keep their
// native size under cap `cote`: for each one, the lowest density at the cap over the materials it
// covers (each material's world area and UV area on its layer set, the layer's tiling applied;
// materials under natifSurfaceMin or with collapsed layer UVs left out), kept when it lies in
// [NatifTexelsMin, NatifTexelsMax) and the cap cuts the texture below native.
func (m *MaillageMonde) texturesNatives(natif tailleNative, cote int) (map[uint32]bool, int64) {
	// uvParMetre[bitmap]: the lowest UV units per meter (sqrt of tiled UV area / world area).
	uvParMetre := map[uint32]float64{}
	groupes := []*GroupeMaillage{&m.Structure, &m.Decor, &m.Terrain}
	for id, mat := range m.Materiaux {
		c := mat.Couches
		if c == nil || c.JeuUV < 0 || c.JeuUV >= NJeuxUV {
			continue
		}
		monde, uv := airesMateriau(groupes, id, c.JeuUV)
		pm, pu := m.airesPlantes(id, c.JeuUV) // LOCAL-CHANGE (infinite-theater-3d, onyx)
		monde, uv = monde+pm, uv+pu
		if monde < natifSurfaceMin || uv <= 0 {
			continue
		}
		prend := func(bitmap uint32, tr Transfo) {
			if bitmap == 0 {
				return
			}
			d := math.Sqrt(uv * math.Abs(float64(tr.Echelle[0])*float64(tr.Echelle[1])) / monde)
			if d <= 0 {
				return
			}
			if v, ok := uvParMetre[bitmap]; !ok || d < v {
				uvParMetre[bitmap] = d
			}
		}
		for _, k := range c.Couches {
			prend(k.Bitmap, k.Transfo)
			prend(k.Normale, k.TransfoNormale)
			prend(k.Controle, k.TransfoControle)
		}
		if d := c.Detail; d != nil {
			prend(d.Bitmap, d.Transfo)
		}
	}
	out := map[uint32]bool{}
	var ajout int64 // texels added over the capped reads, base levels only
	for bitmap, d := range uvParMetre {
		w, h, ok := natif(bitmap)
		if !ok {
			continue
		}
		cw, ch := coteAuPlafond(w, h, cote)
		if cw*ch >= w*h {
			continue // the cap does not cut it
		}
		texels := math.Sqrt(float64(cw*ch)) * d
		if texels >= NatifTexelsMin && texels < NatifTexelsMax {
			out[bitmap] = true
			ajout += int64(w*h - cw*ch)
		}
	}
	return out, ajout
}

// airesPlantes is airesMateriau over the instanced groups (plantes_instanciees.go), counted as the
// merged map baked them: once per placement, the world area scaled by the placement's area factor
// (exact for a uniform scale, the placements' usual pose). LOCAL-CHANGE (infinite-theater-3d, onyx).
func (m *MaillageMonde) airesPlantes(id uint32, jeu int) (monde, uv float64) {
	for i := range m.Plantes {
		p := &m.Plantes[i]
		a, u := airesMateriau([]*GroupeMaillage{&p.Maillage}, id, jeu)
		if a == 0 && u == 0 {
			continue
		}
		for _, pose := range p.poses {
			s := pose.Scale
			monde += a * math.Pow(math.Abs(s[0]*s[1]*s[2]), 2.0/3)
		}
		uv += u * float64(len(p.poses))
	}
	return monde, uv
}

// airesMateriau sums the world area of material `id`'s triangles in `groupes` and their area on UV
// set `jeu` (a triangle whose UVs are out of the set's array adds none).
func airesMateriau(groupes []*GroupeMaillage, id uint32, jeu int) (monde, uv float64) {
	for _, g := range groupes {
		ix := g.Indices[id]
		uvs := g.UV[jeu]
		for t := 0; t+2 < len(ix); t += 3 {
			a, b, d := ix[t], ix[t+1], ix[t+2]
			if int(3*max(a, b, d)+2) >= len(g.Sommets) {
				continue
			}
			p := func(i uint32) [3]float64 {
				return [3]float64{float64(g.Sommets[3*i]), float64(g.Sommets[3*i+1]), float64(g.Sommets[3*i+2])}
			}
			p0, p1, p2 := p(a), p(b), p(d)
			u := [3]float64{p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]}
			v := [3]float64{p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]}
			x := [3]float64{u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]}
			monde += math.Sqrt(x[0]*x[0]+x[1]*x[1]+x[2]*x[2]) / 2
			if int(2*max(a, b, d)+1) >= len(uvs) {
				continue
			}
			q := func(i uint32) [2]float64 { return [2]float64{float64(uvs[2*i]), float64(uvs[2*i+1])} }
			q0, q1, q2 := q(a), q(b), q(d)
			uv += math.Abs((q1[0]-q0[0])*(q2[1]-q0[1])-(q2[0]-q0[0])*(q1[1]-q0[1])) / 2
		}
	}
	return monde, uv
}
