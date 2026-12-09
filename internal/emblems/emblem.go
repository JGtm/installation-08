// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package emblems

// Ported from the Library: P:\software\infinite-library\emblem.go (the `embl` and `vart` readers)
// and textures\swatch_variant.go + textures\layouts.go readMaterialSwatch (a `mwsw` color variant).
//
// The game's one `embl` tag lists every emblem and every emblem palette:
//
//	embl root: emblems TagBlock +0x24 (92 bytes each), palettes TagBlock +0x4c (40 bytes each)
//	emblem   : theme StringID +0x00, `vart` reference +0x3c
//	palette  : configuration id +0x00, text color linear RGB f32 x3 +0x08, slots TagBlock +0x14
//	           (52 bytes each)
//	slot     : `mwsw` swatch reference +0x00, color variant StringID +0x1c
//
//	vart root: vertices TagBlock +0x10 (28 bytes each), indices TagBlock +0x24 (u16 each),
//	           layers TagBlock +0x38 (8 bytes each), width f32 +0x60
//	vertex   : x f32 +0, y f32 +4, palette slot u32 +8
//	layer    : vertex start u16 +2, index start u16 +4, index count u16 +6
//
//	mwsw root: color variants TagBlock +0x94 (0x30 each: name StringID +0, top RGB +0x04,
//	           mid +0x10, bottom +0x1C, linear)

import "fmt"

// Tag groups.
const (
	GroupEmblemList     = "embl"
	GroupVectorArt      = "vart"
	GroupMaterialSwatch = "mwsw"
)

const (
	emblOffEmblems    = 0x24
	emblOffPalettes   = 0x4c
	emblemStride      = 92
	emblemOffArt      = 0x3c
	paletteStride     = 40
	paletteOffText    = 0x08
	paletteOffSlots   = 0x14
	paletteSlotStride = 52
	slotOffVariant    = 0x1c

	vartOffVertices = 0x10
	vartOffIndices  = 0x24
	vartOffLayers   = 0x38
	vartOffWidth    = 0x60
	vartRootMinSize = vartOffWidth + 4
	vartVertexSize  = 28
	vartIndexSize   = 2
	vartLayerSize   = 8
	vertexOffSlot   = 8
	layerOffVertex  = 2
	layerOffIndex   = 4
	layerOffCount   = 6

	swatchOffVariants = 0x94
	swatchVariantSize = 0x30
	variantOffTop     = 0x04
)

// emblem is one emblem record of the `embl` tag.
type emblem struct {
	theme     uint32
	vectorArt uint32 // GlobalID of its `vart` tag, 0 when none
}

// palette is one emblem palette: the colors of an emblem's slots and the nameplate text color.
type palette struct {
	id    uint32
	text  [3]float32 // linear RGB of the gamertag drawn over a nameplate
	slots []paletteSlot
}

// paletteSlot is a color variant of a material swatch.
type paletteSlot struct {
	swatch  uint32 // GlobalID of the `mwsw` tag, 0 for an empty slot
	variant uint32 // name StringID of the swatch's color variant
}

// emblemList is a read `embl` tag.
type emblemList struct {
	emblems  map[uint32]emblem
	palettes map[uint32]palette
}

// readEmblemList reads an `embl` tag. A key listed twice keeps its first record.
func readEmblemList(tag []byte) (l *emblemList, err error) {
	defer guard("embl", &err)
	ti, err := bestTagInfo(tag)
	if err != nil {
		return nil, fmt.Errorf("emblems: embl header: %w", err)
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return nil, fmt.Errorf("emblems: embl: %w", err)
	}
	l = &emblemList{emblems: map[uint32]emblem{}, palettes: map[uint32]palette{}}
	recs, n, err := strideRecords(ti, root, emblOffEmblems, emblemStride, "embl emblems")
	if err != nil {
		return nil, err
	}
	for i := 0; i < n; i++ {
		r := recs[i*emblemStride:]
		e := emblem{theme: uint32(u32(r, 0))}
		if id, g := tagRef(r, emblemOffArt); g == GroupVectorArt {
			e.vectorArt = id
		}
		if _, dup := l.emblems[e.theme]; !dup {
			l.emblems[e.theme] = e
		}
	}
	pals, n, err := strideRecords(ti, root, emblOffPalettes, paletteStride, "embl palettes")
	if err != nil {
		return nil, err
	}
	palBlock := ti.subBlockTarget(root, emblOffPalettes)
	for i := 0; i < n; i++ {
		pr := pals[i*paletteStride:]
		p := palette{id: uint32(u32(pr, 0))}
		for c := range p.text {
			p.text[c] = f32(pr, paletteOffText+4*c)
		}
		slots, ns, err := strideRecords(ti, palBlock, i*paletteStride+paletteOffSlots, paletteSlotStride, "embl palette slots")
		if err != nil {
			return nil, err
		}
		for k := 0; k < ns; k++ {
			s := slots[k*paletteSlotStride:]
			sw, _ := tagRef(s, 0)
			p.slots = append(p.slots, paletteSlot{swatch: sw, variant: uint32(u32(s, slotOffVariant))})
		}
		if _, dup := l.palettes[p.id]; !dup {
			l.palettes[p.id] = p
		}
	}
	return l, nil
}

// vectorArt is a read `vart` tag: triangulated vector art in layers.
type vectorArt struct {
	width    float32 // the card's aspect (width over height): 1 on square emblems, ~5.33 on nameplates
	vertices []vectorVertex
	indices  []uint16
	layers   []vectorLayer
}

// vectorVertex is one vertex: its position (0..1, y down) and its palette slot.
type vectorVertex struct {
	x, y float32
	slot int
}

// vectorLayer is one layer: indexCount indices from indexStart, each counting from vertexStart.
type vectorLayer struct {
	vertexStart, indexStart, indexCount int
}

// readVectorArt reads a `vart` tag; every layer's triangles are checked to stay in range.
func readVectorArt(tag []byte) (art *vectorArt, err error) {
	defer guard("vart", &err)
	ti, err := bestTagInfo(tag)
	if err != nil {
		return nil, fmt.Errorf("emblems: vart header: %w", err)
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return nil, fmt.Errorf("emblems: vart: %w", err)
	}
	rb := ti.blockBytes(root)
	if len(rb) < vartRootMinSize {
		return nil, fmt.Errorf("emblems: vart root of %d bytes, %d expected", len(rb), vartRootMinSize)
	}
	art = &vectorArt{width: f32(rb, vartOffWidth)}
	vb, nv, err := strideRecords(ti, root, vartOffVertices, vartVertexSize, "vart vertices")
	if err != nil {
		return nil, err
	}
	for i := 0; i < nv; i++ {
		v := vb[i*vartVertexSize:]
		art.vertices = append(art.vertices, vectorVertex{x: f32(v, 0), y: f32(v, 4), slot: u32(v, vertexOffSlot)})
	}
	ib, ni, err := strideRecords(ti, root, vartOffIndices, vartIndexSize, "vart indices")
	if err != nil {
		return nil, err
	}
	art.indices = make([]uint16, ni)
	for i := range art.indices {
		art.indices[i] = u16(ib, i*vartIndexSize)
	}
	lb, nl, err := strideRecords(ti, root, vartOffLayers, vartLayerSize, "vart layers")
	if err != nil {
		return nil, err
	}
	for i := 0; i < nl; i++ {
		e := lb[i*vartLayerSize:]
		l := vectorLayer{vertexStart: int(u16(e, layerOffVertex)), indexStart: int(u16(e, layerOffIndex)), indexCount: int(u16(e, layerOffCount))}
		if err := art.checkLayer(l); err != nil {
			return nil, fmt.Errorf("emblems: vart layer %d: %w", i, err)
		}
		art.layers = append(art.layers, l)
	}
	return art, nil
}

// checkLayer refuses a layer whose triangles leave the vertices or the indices.
func (a *vectorArt) checkLayer(l vectorLayer) error {
	if l.indexCount%3 != 0 || l.indexStart+l.indexCount > len(a.indices) {
		return fmt.Errorf("indices %d+%d of %d", l.indexStart, l.indexCount, len(a.indices))
	}
	for _, ix := range a.indices[l.indexStart : l.indexStart+l.indexCount] {
		if l.vertexStart+int(ix) >= len(a.vertices) {
			return fmt.Errorf("vertex %d+%d of %d", l.vertexStart, ix, len(a.vertices))
		}
	}
	return nil
}

// triangle returns the three vertices of triangle t of layer l.
func (a *vectorArt) triangle(l vectorLayer, t int) [3]vectorVertex {
	i := l.indexStart + 3*t
	return [3]vectorVertex{
		a.vertices[l.vertexStart+int(a.indices[i])],
		a.vertices[l.vertexStart+int(a.indices[i+1])],
		a.vertices[l.vertexStart+int(a.indices[i+2])],
	}
}

// readSwatchVariantTop reads the top gradient stop (linear RGB) of the color variant named
// variant of a `mwsw` tag. A variant the swatch does not list is an error.
func readSwatchVariantTop(tag []byte, variant uint32) (top [3]float32, err error) {
	defer guard("mwsw", &err)
	ti, err := bestTagInfo(tag)
	if err != nil {
		return top, fmt.Errorf("emblems: mwsw header: %w", err)
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return top, fmt.Errorf("emblems: mwsw: %w", err)
	}
	vars, n, err := strideRecords(ti, root, swatchOffVariants, swatchVariantSize, "mwsw color variants")
	if err != nil {
		return top, err
	}
	for i := 0; i < n; i++ {
		v := vars[i*swatchVariantSize:]
		if uint32(u32(v, 0)) != variant {
			continue
		}
		for c := range top {
			top[c] = f32(v, variantOffTop+4*c)
		}
		return top, nil
	}
	return top, fmt.Errorf("emblems: mwsw: no color variant %08x among its %d", variant, n)
}
