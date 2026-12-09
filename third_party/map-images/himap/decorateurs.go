// Package himap — decorateurs.go : the meshes of a `dcrt` (decorator runtime) tag, the grass
// clumps and small plants a terrain scatters (LOCAL-CHANGE (infinite-theater-3d)).
//
// A `dcrt` carries a render geometry like a `mode` (sections @0x130, bounding boxes @0x158,
// mesh resource groups @0x1B4) and its material list @0x100 (28-byte tag references). It has no
// separate resource: its buffers are the data blocks of the tag's third section, one block per
// buffer, vertex buffers first then index buffers, in descriptor order. Positions are format 13:
// one u32 per vertex, three 10-bit fields (x, y, z) dequantized between the bounding box's bounds.
// Texture coordinates are the usual format 9 (two u16 between the box's UV bounds).
//
// LOCAL-CHANGE (infinite-library 276b8a40): the vertex frame. LOD slot 5 is format 16, one u32 per
// vertex, a tangent-frame quaternion whose four bytes b0..b3 are x, y, z, w, each b x 2/255 - 1,
// normalized (the clump vertex program bd7bb1c4_1bd827a8, lines 705-719 and 887-895). The normal is
// its Z axis and the tangent its X axis (lines 2380-2408; the game then turns both by the clump's
// rotation, which the GLB's instancing carries). The bitangent sign is the position u32's top two
// bits read as R10G10B10A2 alpha: below 0.5 (bits 0 or 1) it is -1 (lines 676-684, 879-880).
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"encoding/binary"
	"fmt"
	"math"
)

const (
	GroupeDecorateur          = "dcrt"
	dcrtOffMateriaux          = 0x100
	dcrtOffSections           = 0x130
	dcrtOffBoundingBoxes      = 0x158
	dcrtOffMeshResourceGroups = 0x1b4
	vertexFormatPosition10    = 13
	dcrtMax10Bits             = 1023
	// vertexFormatRepere / lodSlotRepere (LOCAL-CHANGE, infinite-library 276b8a40): the
	// per-vertex tangent-frame quaternion stream.
	vertexFormatRepere = 16
	lodSlotRepere      = 5
)

// MaillageDecorateur is one decorator mesh at its finest level of detail, in its local frame
// (Halo units, z up), with the GlobalIDs of the materials its parts name.
type MaillageDecorateur struct {
	Maillage  *Mesh
	Materiaux []uint32
	// Normales, Tangentes (LOCAL-CHANGE, infinite-library 276b8a40): the per-vertex frame (Halo
	// axes, the mesh's own frame) from the LOD's quaternion stream; a tangent's w is the bitangent
	// sign (B = w x cross(N, T), glTF's rule). Nil when the LOD carries no readable stream.
	Normales  [][3]float32
	Tangentes [][4]float32
}

// repereQuaternion (LOCAL-CHANGE, infinite-library 276b8a40) decodes one vertex's frame: the
// packed quaternion `q` (bytes x, y, z, w) and the position u32 `pos` whose top two bits give the
// bitangent sign. A null quaternion gives the identity frame.
func repereQuaternion(q, pos uint32) (n [3]float32, t [4]float32) {
	var c [4]float64
	for i := range c {
		c[i] = float64((q>>(8*i))&0xff)*2/255 - 1
	}
	l := math.Sqrt(c[0]*c[0] + c[1]*c[1] + c[2]*c[2] + c[3]*c[3])
	x, y, z, w := 0.0, 0.0, 0.0, 1.0
	if l > 0 {
		x, y, z, w = c[0]/l, c[1]/l, c[2]/l, c[3]/l
	}
	n = [3]float32{float32(2 * (x*z + w*y)), float32(2 * (y*z - w*x)), float32(1 - 2*(x*x+y*y))}
	s := float32(1)
	if float64(pos>>30)/3 < 0.5 {
		s = -1
	}
	t = [4]float32{float32(1 - 2*(y*y+z*z)), float32(2 * (x*y + w*z)), float32(2 * (x*z - w*y)), s}
	return n, t
}

func dcrtGeoFromTagInfo(ti tagInfo) (RuntimeGeo, error) {
	offs, targets, err := ti.rootBlockRefs()
	if err != nil {
		return RuntimeGeo{}, err
	}
	par := map[int]int{}
	for i, o := range offs {
		par[o] = targets[i]
	}
	sections, ok := par[dcrtOffSections]
	if !ok {
		return RuntimeGeo{}, fmt.Errorf("himap: dcrt without sections")
	}
	absS, sizeS := ti.blockAbs(sections)
	if absS < 0 || sizeS <= 0 || sizeS%sectionStride != 0 || absS+sizeS > len(ti.tag) {
		return RuntimeGeo{}, fmt.Errorf("himap: dcrt sections of size %d", sizeS)
	}
	absB, err := premiereBoite(ti, par, dcrtOffBoundingBoxes)
	if err != nil {
		return RuntimeGeo{}, err
	}
	return RuntimeGeo{MeshCount: sizeS / sectionStride, PerMeshAbs: -1, BoundsAbs: absB, SectionsTarget: sections,
		BoundingBoxesTarget: par[dcrtOffBoundingBoxes], ResourceGroupsTarget: par[dcrtOffMeshResourceGroups]}, nil
}

// LitDecorateur decodes the meshes of a `dcrt` tag.
func LitDecorateur(idx *ModuleIndex, id uint32) ([]MaillageDecorateur, error) {
	mod, file, ok := idx.entree(id)
	if !ok || file.Group != GroupeDecorateur {
		return nil, fmt.Errorf("himap: decorator %08x absent", id)
	}
	tag, err := mod.Extract(file)
	if err != nil {
		return nil, err
	}
	return decodeDecorateur(tag)
}

func decodeDecorateur(tag []byte) ([]MaillageDecorateur, error) {
	a, err := nouvelAsset(tag, nil, dcrtGeoFromTagInfo, GroupeDecorateur)
	if err != nil {
		return nil, err
	}
	// The buffers are the third section's blocks in descriptor order: rebuild the blob and the
	// descriptors' offsets from them.
	var blocs [][]byte
	for b := 0; b < a.info.dataBlocks; b++ {
		if u16(tag, a.info.blockTab+b*blockEntrySize+6) != sectionRessource {
			continue
		}
		abs, size := a.info.blockAbsSection(b)
		if abs < 0 || abs+size > len(tag) {
			return nil, fmt.Errorf("himap: dcrt buffer outside the tag")
		}
		blocs = append(blocs, tag[abs:abs+size])
	}
	if len(blocs) < len(a.vertexDescs)+len(a.indexDescs) {
		return nil, fmt.Errorf("himap: dcrt %d buffers for %d descriptors", len(blocs), len(a.vertexDescs)+len(a.indexDescs))
	}
	var blob []byte
	place := func(d *bufferDesc, bloc []byte) error {
		if len(bloc) != d.Size {
			return fmt.Errorf("himap: dcrt buffer of %d bytes for %d", len(bloc), d.Size)
		}
		d.Offset = len(blob)
		blob = append(blob, bloc...)
		return nil
	}
	for i := range a.vertexDescs {
		if err := place(&a.vertexDescs[i], blocs[i]); err != nil {
			return nil, err
		}
	}
	for j := range a.indexDescs {
		if err := place(&a.indexDescs[j], blocs[len(a.vertexDescs)+j]); err != nil {
			return nil, err
		}
	}
	a.blob = blob
	materiaux := a.info.materiauxDecorateur()
	var out []MaillageDecorateur
	for k := 0; k < a.geo.MeshCount; k++ {
		// LOCAL-CHANGE (infinite-library 276b8a40): read the LOD's per-vertex frame.
		if m, l := a.maillageDecorateur(k, trianglesMaxDecorateur); m != nil {
			n, t := a.repereDecorateur(l, len(m.Vertices))
			out = append(out, MaillageDecorateur{Maillage: m, Materiaux: materiaux, Normales: n, Tangentes: t})
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("himap: dcrt without a readable mesh")
	}
	return out, nil
}

// trianglesMaxDecorateur : a scattered clump is drawn tens of thousands of times; the finest
// level of detail at or under this many triangles is kept (the coarsest when none is).
const trianglesMaxDecorateur = 48

// repereDecorateur (LOCAL-CHANGE, infinite-library 276b8a40) reads the LOD's per-vertex frame
// (repereQuaternion); nil when its quaternion stream is absent, of another format, or of another
// vertex count.
func (a *RuntimeGeoAsset) repereDecorateur(l lodEntry, nVerts int) ([][3]float32, [][4]float32) {
	slot := func(s int) (bufferDesc, bool) {
		k := int(int16(binary.LittleEndian.Uint16(a.info.tag[l.abs+lodOffVertexBuffer+2*s:])))
		if k < 0 || k >= len(a.vertexDescs) {
			return bufferDesc{}, false
		}
		d := a.vertexDescs[k]
		return d, d.Stride == 4 && d.Count == nVerts && d.Offset >= 0 && d.Offset+d.Size <= len(a.blob)
	}
	q, okQ := slot(lodSlotRepere)
	p, okP := slot(0)
	if !okQ || !okP || q.Usage != vertexFormatRepere || p.Usage != vertexFormatPosition10 {
		return nil, nil
	}
	ns, ts := make([][3]float32, nVerts), make([][4]float32, nVerts)
	for i := range ns {
		ns[i], ts[i] = repereQuaternion(binary.LittleEndian.Uint32(a.blob[q.Offset+4*i:]), binary.LittleEndian.Uint32(a.blob[p.Offset+4*i:]))
	}
	return ns, ts
}

// maillageDecorateur decodes a mesh with 10-bit positions at the finest level of detail with at
// most maxTris triangles, and the LOD it read (LOCAL-CHANGE, infinite-library 276b8a40: the LOD
// carries the vertex-frame stream repereDecorateur reads).
func (a *RuntimeGeoAsset) maillageDecorateur(k, maxTris int) (*Mesh, lodEntry) {
	lods := a.lods(k)
	if len(lods) == 0 {
		return nil, lodEntry{}
	}
	l := lods[len(lods)-1]
	for _, c := range lods {
		if c.indexBuf >= 0 && c.indexBuf < len(a.indexDescs) && a.indexDescs[c.indexBuf].Count/3 <= maxTris {
			l = c
			break
		}
	}
	if l.vertexBuf < 0 || l.vertexBuf >= len(a.vertexDescs) || l.indexBuf < 0 || l.indexBuf >= len(a.indexDescs) {
		return nil, l
	}
	vd, id := a.vertexDescs[l.vertexBuf], a.indexDescs[l.indexBuf]
	if vd.Usage != vertexFormatPosition10 || vd.Stride != 4 || vd.Offset+vd.Size > len(a.blob) || id.Offset+id.Size > len(a.blob) {
		return nil, l
	}
	mn, mx, ok := a.bounds(k)
	if !ok {
		return nil, l
	}
	verts := make([][3]float64, vd.Count)
	for i := range verts {
		v := binary.LittleEndian.Uint32(a.blob[vd.Offset+4*i:])
		for ax := 0; ax < 3; ax++ {
			q := float64((v >> (10 * ax)) & dcrtMax10Bits)
			verts[i][ax] = mn[ax] + q/dcrtMax10Bits*(mx[ax]-mn[ax])
		}
	}
	tris, gardes := a.triangles(id, len(verts))
	return &Mesh{Vertices: verts, Triangles: tris, Parts: a.parts(l, gardes, len(tris)), UV: a.uvs(l, len(verts))}, l
}

// materiauxDecorateur reads the material list (28-byte tag references).
func (ti tagInfo) materiauxDecorateur() []uint32 {
	rb, err := ti.rootBlockIndex()
	if err != nil {
		return nil
	}
	b := ti.subBlockTarget(rb, dcrtOffMateriaux)
	if b < 0 {
		return nil
	}
	a, n := ti.blockAbs(b)
	if a < 0 || a+n > len(ti.tag) {
		return nil
	}
	var out []uint32
	for o := 0; o+28 <= n; o += 28 {
		out = append(out, idReference(ti.tag, a+o))
	}
	return out
}
