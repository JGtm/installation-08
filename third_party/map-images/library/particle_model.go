// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's particle_model.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// The mesh a mesh particle draws (`pmdf`: the Shock Rifle's electric shell around its housing and
// the bolts that slide along it).
//
// LAYOUT (ported from Installation 08's third_party/map-images/himap, modele_particule.go, measured
// there on the Shock Rifle's particle models 3c8e80bc, 1338bc59 and 1ed87b61; see NOTICE.md). A
// `pmdf` root carries the render geometry struct of a `mode` (geometry.go), 152 bytes earlier:
// Sections at +40, BoundingBoxes at +80. It has no resource of its own: its vertex descriptor table
// (80-byte records) names each buffer through a data field at +36 of the record, the bytes in the
// tag. Those buffers are laid end to end into one blob and the descriptors pointed at it. The
// meshes have no index buffer: the first level of detail's vertices in order, a triangle list or
// a strip as the Section's index buffer type says (sectionOffIndexType). Positions dequantize between the first BoundingBoxes record's bounds, as a `mode`'s.

import (
	"encoding/binary"
	"fmt"
)

// Layout of a particle model (see the header).
const (
	pmdfOffSections      = 40
	pmdfOffBoundingBoxes = 80
	vertexDescOffData    = 36
)

// LOCAL-CHANGE (onyx): sectionOffIndexType is the Section record's index buffer type byte (after
// its flags +0x14, rigid node +0x16, vertex type +0x17 and dual quaternion flag +0x18). Without an
// index buffer, a `pmdf`'s vertices are drawn in order as it says: 3 a triangle list, 5 and 0 (the
// enum's default) a strip. Census of the installation's 486 `pmdf` meshes (onyx, himap
// modele_particule.go): 393 read 3 and are clean lists; the 83 5s and 10 0s close as strips (the
// Frag's flash sphere a16ed9b7: all 540 edges on two faces, 328 open read as a list).
const sectionOffIndexType = 0x19

// particleFaces: the faces of `n` vertices drawn in order as index buffer type `typ`; in a strip, a
// face per vertex after the first two, every other one wound back (as triangles() does), its
// restarts (two vertices at one position, `same`) left out.
func particleFaces(typ byte, n int, same func(i, j int) bool) [][3]int {
	var out [][3]int
	if typ == indexTypeTriangleList {
		for i := 0; i+2 < n; i += 3 {
			out = append(out, [3]int{i, i + 1, i + 2})
		}
		return out
	}
	for f := 0; f+2 < n; f++ {
		t := [3]int{f, f + 1, f + 2}
		if same(t[0], t[1]) || same(t[1], t[2]) || same(t[0], t[2]) {
			continue
		}
		if f%2 == 1 {
			t[1], t[2] = t[2], t[1]
		}
		out = append(out, t)
	}
	return out
}

// ParticleMesh is a particle model's triangles, in its own axes (Halo: X forward, Z up), game
// units: three vertices a triangle, each with its first texture coordinates.
type ParticleMesh struct {
	Positions [][3]float64
	UV        [][2]float32
}

// ReadParticleMesh reads the decompressed `pmdf` tag `tag` (GlobalID id): every section, merged.
func ReadParticleMesh(id uint32, tag []byte) (*ParticleMesh, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: particle model %08x: %w", id, err)
	}
	g, err := pmdfGeometry(n)
	if err != nil {
		return nil, fmt.Errorf("library: particle model %08x: %w", id, err)
	}
	mn, mx, ok := g.bounds()
	if !ok {
		return nil, fmt.Errorf("library: particle model %08x: no valid bounding box", id)
	}
	out := &ParticleMesh{}
	for k := 0; k < g.sectionCount; k++ {
		lods := g.lods(k)
		if len(lods) == 0 || lods[0].vertexBuf >= len(g.vertexDescs) {
			continue
		}
		l := lods[0]
		vd := g.vertexDescs[l.vertexBuf]
		if vd.usage != vertexUsagePosition || vd.stride != vertexStridePosition || vd.offset+vd.size > len(g.blob) {
			continue
		}
		uv := g.uv(l, 0, vd.count)
		sAbs, _ := g.info.blockAbs(g.sections)
		typ := g.info.tag[sAbs+k*sectionStride+sectionOffIndexType]
		raw := func(j int) []byte { return g.blob[vd.offset+j*vertexStridePosition : vd.offset+j*vertexStridePosition+6] }
		same := func(i, j int) bool { return string(raw(i)) == string(raw(j)) }
		for _, f := range particleFaces(typ, vd.count, same) {
			for _, j := range f {
				r := raw(j)
				var p [3]float64
				for ax := 0; ax < 3; ax++ {
					p[ax] = mn[ax] + float64(binary.LittleEndian.Uint16(r[ax*2:]))/quantMax*(mx[ax]-mn[ax])
				}
				out.Positions = append(out.Positions, p)
				var t [2]float32
				if uv != nil {
					t = uv[j]
				}
				out.UV = append(out.UV, t)
			}
		}
	}
	if len(out.Positions) == 0 {
		return nil, fmt.Errorf("library: particle model %08x without a readable triangle", id)
	}
	return out, nil
}

// pmdfGeometry locates a `pmdf`'s Sections and first BoundingBoxes record and builds its blob from
// the buffers its vertex descriptors name in the tag.
func pmdfGeometry(n *tagNavigator) (*renderGeometry, error) {
	root, err := n.root()
	if err != nil {
		return nil, err
	}
	sections := n.tagBlock(root, pmdfOffSections)
	ss := n.bytes(sections)
	if sections < 0 || len(ss) == 0 || len(ss)%sectionStride != 0 {
		return nil, fmt.Errorf("Sections block of %d bytes", len(ss))
	}
	boxes := n.tagBlock(root, pmdfOffBoundingBoxes)
	bb := n.bytes(boxes)
	if boxes < 0 || len(bb) < bboxStride {
		return nil, fmt.Errorf("BoundingBoxes block of %d bytes", len(bb))
	}
	absB, _ := n.ti.blockAbs(boxes)
	g := &renderGeometry{info: n.ti, sections: sections, sectionCount: len(ss) / sectionStride, boundsAbs: absB}
	g.vertexDescs = g.findDescTable(vertexDescStride, decodeVertexDesc)
	// The descriptor table's block: the one whose size is the table's, each record naming its bytes.
	for b := 0; b < n.ti.dataBlocks && len(g.vertexDescs) > 0; b++ {
		if len(n.bytes(b)) != len(g.vertexDescs)*vertexDescStride {
			continue
		}
		data := n.dataFields(b)
		var blob []byte
		descs := append([]bufferDesc(nil), g.vertexDescs...)
		ok := true
		for k := range descs {
			d, has := data[k*vertexDescStride+vertexDescOffData]
			if !has || len(d) != descs[k].size {
				ok = false
				break
			}
			descs[k].offset = len(blob)
			blob = append(blob, d...)
		}
		if ok {
			g.blob, g.vertexDescs = blob, descs
			return g, nil
		}
	}
	return nil, fmt.Errorf("no vertex buffer named in the tag (%d descriptors)", len(g.vertexDescs))
}

// ParticleMesh reads the particle model `id`.
func (gm *Game) ParticleMesh(id uint32) (*ParticleMesh, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupParticleModel {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupParticleModel)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: particle model %08x: %w", id, err)
	}
	return ReadParticleMesh(id, tag)
}
