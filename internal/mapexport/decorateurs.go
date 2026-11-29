// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package mapexport — decorateurs.go : the meshes of a `dcrt` (decorator runtime) tag, the grass
// clumps and small plants a terrain scatters.
//
// A `dcrt` carries a render geometry like a `mode` (sections @0x130, bounding boxes @0x158,
// mesh resource groups @0x1B4) and its material list @0x100 (28-byte tag references). It has no
// separate resource: its buffers are the data blocks of the tag's third section, one block per
// buffer, vertex buffers first then index buffers, in descriptor order. Positions are format 13:
// one u32 per vertex, three 10-bit fields (x, y, z) dequantized between the bounding box's bounds.
// Texture coordinates are the usual format 9 (two u16 between the box's UV bounds).
package mapexport

import (
	"encoding/binary"
	"fmt"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

const (
	GroupeDecorateur          = "dcrt"
	dcrtOffMateriaux          = 0x100
	dcrtOffSections           = 0x130
	dcrtOffBoundingBoxes      = 0x158
	dcrtOffMeshResourceGroups = 0x1b4
	vertexFormatPosition10    = 13
	dcrtMax10Bits             = 1023
)

// MaillageDecorateur is one decorator mesh at its finest level of detail, in its local frame
// (Halo units, z up), with the GlobalIDs of the materials its parts name.
type MaillageDecorateur struct {
	Maillage  *himap.Mesh
	Materiaux []uint32
}

func dcrtGeoFromTagInfo(ti himap.TagInfo) (himap.RuntimeGeo, error) {
	offs, targets, err := ti.RootBlockRefs()
	if err != nil {
		return himap.RuntimeGeo{}, err
	}
	par := map[int]int{}
	for i, o := range offs {
		par[o] = targets[i]
	}
	sections, ok := par[dcrtOffSections]
	if !ok {
		return himap.RuntimeGeo{}, fmt.Errorf("himap: dcrt without sections")
	}
	absS, sizeS := ti.BlockAbs(sections)
	if absS < 0 || sizeS <= 0 || sizeS%sectionStride != 0 || absS+sizeS > len(ti.Octets()) {
		return himap.RuntimeGeo{}, fmt.Errorf("himap: dcrt sections of size %d", sizeS)
	}
	absB, err := himap.PremiereBoite(ti, par, dcrtOffBoundingBoxes)
	if err != nil {
		return himap.RuntimeGeo{}, err
	}
	return himap.RuntimeGeo{MeshCount: sizeS / sectionStride, PerMeshAbs: -1, BoundsAbs: absB, SectionsTarget: sections,
		BoundingBoxesTarget: par[dcrtOffBoundingBoxes], ResourceGroupsTarget: par[dcrtOffMeshResourceGroups]}, nil
}

// LitDecorateur decodes the meshes of a `dcrt` tag.
func LitDecorateur(idx *himap.ModuleIndex, id uint32) ([]MaillageDecorateur, error) {
	mod, file, ok := idx.Entree(id)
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
	a, err := himap.NouvelAsset(tag, nil, dcrtGeoFromTagInfo, GroupeDecorateur)
	if err != nil {
		return nil, err
	}
	// The buffers are the third section's blocks in descriptor order: rebuild the blob and the
	// descriptors' offsets from them.
	var blocs [][]byte
	for b := 0; b < a.Tag().NbBlocs(); b++ {
		if u16(tag, a.Tag().PosTableBlocs()+b*blockEntrySize+6) != sectionRessource {
			continue
		}
		abs, size := a.Tag().BlockAbsSection(b)
		if abs < 0 || abs+size > len(tag) {
			return nil, fmt.Errorf("himap: dcrt buffer outside the tag")
		}
		blocs = append(blocs, tag[abs:abs+size])
	}
	if len(blocs) < len(a.VertexDescs())+len(a.IndexDescs()) {
		return nil, fmt.Errorf("himap: dcrt %d buffers for %d descriptors", len(blocs), len(a.VertexDescs())+len(a.IndexDescs()))
	}
	var blob []byte
	place := func(d *himap.BufferDesc, bloc []byte) error {
		if len(bloc) != d.Size {
			return fmt.Errorf("himap: dcrt buffer of %d bytes for %d", len(bloc), d.Size)
		}
		d.Offset = len(blob)
		blob = append(blob, bloc...)
		return nil
	}
	for i := range a.VertexDescs() {
		if err := place(&a.VertexDescs()[i], blocs[i]); err != nil {
			return nil, err
		}
	}
	for j := range a.IndexDescs() {
		if err := place(&a.IndexDescs()[j], blocs[len(a.VertexDescs())+j]); err != nil {
			return nil, err
		}
	}
	a.Remplace(blob, a.VertexDescs())
	materiaux := materiauxDecorateur(a.Tag())
	var out []MaillageDecorateur
	for k := 0; k < a.Geo().MeshCount; k++ {
		if m := maillageDecorateur(a, k, trianglesMaxDecorateur); m != nil {
			out = append(out, MaillageDecorateur{Maillage: m, Materiaux: materiaux})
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

// maillageDecorateur decodes a mesh with 10-bit positions at the finest level of detail with at
// most maxTris triangles.
func maillageDecorateur(a *himap.RuntimeGeoAsset, k, maxTris int) *himap.Mesh {
	lods := a.Lods(k)
	if len(lods) == 0 {
		return nil
	}
	l := lods[len(lods)-1]
	for _, c := range lods {
		if c.IndexBuf >= 0 && c.IndexBuf < len(a.IndexDescs()) && a.IndexDescs()[c.IndexBuf].Count/3 <= maxTris {
			l = c
			break
		}
	}
	if l.VertexBuf < 0 || l.VertexBuf >= len(a.VertexDescs()) || l.IndexBuf < 0 || l.IndexBuf >= len(a.IndexDescs()) {
		return nil
	}
	vd, id := a.VertexDescs()[l.VertexBuf], a.IndexDescs()[l.IndexBuf]
	if vd.Usage != vertexFormatPosition10 || vd.Stride != 4 || vd.Offset+vd.Size > len(a.Blob()) || id.Offset+id.Size > len(a.Blob()) {
		return nil
	}
	mn, mx, ok := a.Bounds(k)
	if !ok {
		return nil
	}
	verts := make([][3]float64, vd.Count)
	for i := range verts {
		v := binary.LittleEndian.Uint32(a.Blob()[vd.Offset+4*i:])
		for ax := 0; ax < 3; ax++ {
			q := float64((v >> (10 * ax)) & dcrtMax10Bits)
			verts[i][ax] = mn[ax] + q/dcrtMax10Bits*(mx[ax]-mn[ax])
		}
	}
	tris, gardes := a.LitTriangles(id, len(verts))
	return &himap.Mesh{Vertices: verts, Triangles: tris, Parts: a.LitParts(l, gardes, len(tris)), UV: a.LitUVs(l, len(verts))}
}

// materiauxDecorateur reads the material list (28-byte tag references).
func materiauxDecorateur(ti himap.TagInfo) []uint32 {
	rb, err := ti.RootBlockIndex()
	if err != nil {
		return nil
	}
	b := ti.SubBlockTarget(rb, dcrtOffMateriaux)
	if b < 0 {
		return nil
	}
	a, n := ti.BlockAbs(b)
	if a < 0 || a+n > len(ti.Octets()) {
		return nil
	}
	var out []uint32
	for o := 0; o+28 <= n; o += 28 {
		out = append(out, idReference(ti.Octets(), a+o))
	}
	return out
}
