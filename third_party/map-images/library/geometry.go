// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's geometry.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// The geometry of a render model (`mode` tag): from its sections to model-space triangles.
//
//	mode -> Sections (60 bytes per section) -> LOD render data (148 bytes) -> buffer indices
//	     -> descriptors (80 bytes per vertex buffer, 72 per index buffer)
//	     -> bytes in the tag's RESOURCE BLOB -> dequantization by the model's bounding box
//
// The root struct offsets of a `mode` (sections +192, bounding boxes +232) and its section and
// LOD records come from Reclaimer's `RenderModelTag.cs` (Gravemind2401), an implementation
// validated by use; they are checked on the game's own tags by the shape tests below (a block
// that is not a whole number of records is refused).
//
// A Sections field whose struct entry points to no data block (target -1, element count 0) is a
// render model with no geometry of its own: ErrNoSections. Measured 2026-11-21 on 11 of the 6076
// `mode` tags of the installation; those 11 also hold no Mesh Resource Groups (root +324, count 0),
// and the 9 of them the default and Forge modules hold have an empty resource blob: nothing else in
// the tag carries vertices.
//
// Positions are RAW u16 (never i16 + 32768), dequantized between the bounds of the model's first
// BoundingBoxes record, shared by every section of the model. Texture coordinates are two
// normalized u16 per vertex, dequantized between the U and V bounds of their set in the same
// record.
//
// MEASURED 2026-11-21 (census_render_models_gamefiles_test.go, the 5872 `mode` tags and 26 982
// sections of the default and Forge modules; the whole-installation layout is in the header of
// mapextractor/internal/himap/geometry.go): every section decodes and every skin reads. Byte +0x00 of
// an index descriptor is its primitive type: 3 (triangle list) on every kept LOD but those of
// sections 000030d9:0 and 00004833:0, which carry 5 (a triangle strip by Halo's index buffer type
// enum, inferred); triangles() reads every buffer as a list.

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// Root struct fields of a `mode`.
const (
	modeOffSections      = 192
	modeOffBoundingBoxes = 232
)

// Record sizes, established by measurement.
const (
	sectionStride    = 60  // one section of the Sections block
	lodStride        = 148 // one level of detail
	vertexDescStride = 80  // 0x50
	indexDescStride  = 72  // 0x48
)

// Offsets in a LOD render data record.
const (
	lodOffParts         = 0x28
	lodOffVertexBuffers = 0x64
	lodOffIndexBuffer   = 0x8A
)

// A record of a LOD's `parts` block (Reclaimer `SubmeshBlock`, 24 bytes): the index of the
// material in the model's material list, then the range of the index buffer it covers.
const (
	partStride      = 24
	partOffMaterial = 0x00
	partOffStart    = 0x04
	partOffCount    = 0x08
)

// A BoundingBoxes record (84 bytes) holds the interleaved (min, max) pairs of the X, Y and Z axes
// from +4, then the U and V bounds of the three texture coordinate sets from +28 (16 bytes per
// set: u min, u max, v min, v max).
const (
	bboxStride      = 84
	bboxOffBounds   = 4
	bboxOffUVBounds = 28
	bboxUVSetStride = 16
)

// The position buffer is recognized by its usage and its 8-byte stride (u16 x 4, the fourth
// component zero).
const (
	vertexUsagePosition  = 10
	vertexStridePosition = 8
)

// Texture coordinates: the LOD holds 19 buffer indices (Reclaimer `VertexBufferIndexArray`, one
// per use); the three texture coordinate sets are uses 1, 2 and 3, format 9, 4-byte stride.
const (
	// UVSets is the number of texture coordinate sets a render model can carry.
	UVSets         = 3
	lodOffUV0      = lodOffVertexBuffers + 2
	vertexFormatUV = 9
	vertexStrideUV = 4
)

// quantMax: vertices are quantized over the full 16 bits.
const quantMax = 65535.0

// maxTrianglesPerMesh: the finest LOD at or under this many triangles is kept, else the coarsest.
const maxTrianglesPerMesh = 40000

// Visibility declarations Reclaimer applies: the section's `mesh flags` (+20 of a section), and
// a LOD record's `lod flags` (+0x8C, the mask of the detail levels it belongs to) and `lod render
// flags` (+0x8E).
const (
	sectionOffMeshFlags        = 20
	lodOffLodFlags             = 0x8C
	lodOffLodRenderFlags       = 0x8E
	flagMeshCustomShadowCaster = 1 << 3 // `mesh is custom shadow caster`
	flagLODHasShadowProxies    = 1 << 0 // `LOD has shadow proxies`
)

// Index buffer types (byte +0x00 of an index descriptor): a triangle list, three indices per
// face, or a triangle strip, one face per index after the first two with alternating winding.
// Measured over every `mode` and `rtgo` of the installation: type 3 everywhere except two
// meshes (`mode` 000030d9 and 00004833), whose index counts (94 and 342) read as strips.
const (
	indexTypeTriangleList  = 3
	indexTypeTriangleStrip = 5
)

// bufferDesc describes a buffer in the resource blob. kind is an index buffer's type (zero for a
// vertex buffer).
type bufferDesc struct {
	kind   int
	usage  uint32
	stride int
	count  int
	offset int
	size   int
}

// renderGeometry is a `mode` tag ready to decode its sections.
type renderGeometry struct {
	info         tagInfo
	blob         []byte
	sections     int // data block of the Sections block
	sectionCount int
	boundsAbs    int // absolute offset of the first BoundingBoxes record
	vertexDescs  []bufferDesc
	indexDescs   []bufferDesc
}

// sectionMesh is a decoded section, in model space.
type sectionMesh struct {
	vertices  [][3]float64
	triangles [][3]int
	// parts splits the triangles by material; a section without a `parts` block has a single
	// one, of material index 0.
	parts []meshPart
	// uv holds the three texture coordinate sets per vertex; a set is nil when the LOD does not
	// carry it readable.
	uv [UVSets][][2]float32
}

// meshPart: the triangles [start, start+count) of a section, drawn with the material of index
// `material` in the model's material list.
type meshPart struct {
	material, start, count int
}

// lodEntry is a level of detail of a section: its buffer indices, its absolute offset in the tag
// (where its visibility flags are read) and its place in its data block (the struct table key of
// its nested `parts` block).
type lodEntry struct{ vertexBuf, indexBuf, abs, block, index int }

// ErrNoSections reports a render model whose Sections block (root +192) is a null block: the
// model carries no geometry of its own and has no resource blob. MEASURED 2026-11-21: 11 of the
// 6076 `mode` tags of the whole installation (9 in the default and Forge modules, 2 only in map
// modules); every other one reads its Sections block. What the game draws for such a model is what
// its model variant attaches (variant_objects.go), when it attaches anything: 3 of the 11 do.
var ErrNoSections = errors.New("library: render model without sections")

// newRenderGeometry reads the sections, the bounding box and the buffer descriptor tables of a
// decompressed `mode` tag; `blob` is the tag's resource blob. The error of the first header
// candidate is kept (ErrNoSections among them).
func newRenderGeometry(tag, blob []byte) (*renderGeometry, error) {
	var first error
	for _, ti := range tagCandidates(tag) {
		g, err := modeGeometry(ti)
		if err != nil {
			if first == nil {
				first = err
			}
			continue
		}
		g.blob = blob
		g.vertexDescs = g.findDescTable(vertexDescStride, decodeVertexDesc)
		g.indexDescs = g.findDescTable(indexDescStride, decodeIndexDesc)
		return g, nil
	}
	if first == nil {
		first = errors.New("no header candidate")
	}
	return nil, fmt.Errorf("library: unreadable %s tag geometry: %w", GroupRenderModel, first)
}

// modeGeometry locates the Sections block and the first BoundingBoxes record of a `mode`.
func modeGeometry(ti tagInfo) (*renderGeometry, error) {
	offs, targets, err := ti.rootBlockRefs()
	if err != nil {
		return nil, err
	}
	byOffset := map[int]int{}
	for i, o := range offs {
		byOffset[o] = targets[i]
	}
	sections, ok := byOffset[modeOffSections]
	if !ok {
		return nil, fmt.Errorf("no Sections block at root field %d (fields seen: %v)", modeOffSections, offs)
	}
	if sections < 0 {
		return nil, ErrNoSections
	}
	absS, sizeS := ti.blockAbs(sections)
	if absS < 0 || sizeS <= 0 || sizeS%sectionStride != 0 || absS+sizeS > len(ti.tag) {
		return nil, fmt.Errorf("Sections block of %d bytes, not a multiple of %d", sizeS, sectionStride)
	}
	// A model without a bounding box cannot be dequantized: it is refused, never guessed.
	boxes, ok := byOffset[modeOffBoundingBoxes]
	if !ok {
		return nil, fmt.Errorf("no BoundingBoxes block at root field %d", modeOffBoundingBoxes)
	}
	absB, sizeB := ti.blockAbs(boxes)
	if absB < 0 || sizeB < bboxStride || sizeB%bboxStride != 0 || absB+bboxStride > len(ti.tag) {
		return nil, fmt.Errorf("BoundingBoxes block of %d bytes, not a multiple of %d", sizeB, bboxStride)
	}
	return &renderGeometry{info: ti, sections: sections, sectionCount: sizeS / sectionStride, boundsAbs: absB}, nil
}

// findDescTable keeps the data block that is a CONSISTENT array of descriptors: the table is not
// named by a field path, it is recognized by its invariant `size == count * stride` on EVERY
// record; on a tie the largest is kept.
func (g *renderGeometry) findDescTable(stride int, dec func([]byte) (bufferDesc, bool)) []bufferDesc {
	var best []bufferDesc
	for i := 0; i < g.info.dataBlocks; i++ {
		abs, size := g.info.blockAbs(i)
		if size < stride || size%stride != 0 || abs < 0 || abs+size > len(g.info.tag) {
			continue
		}
		n := size / stride
		out := make([]bufferDesc, 0, n)
		ok := true
		for k := 0; k < n; k++ {
			d, valid := dec(g.info.tag[abs+k*stride : abs+(k+1)*stride])
			if !valid {
				ok = false
				break
			}
			out = append(out, d)
		}
		if ok && len(out) > len(best) {
			best = out
		}
	}
	return best
}

func decodeVertexDesc(r []byte) (bufferDesc, bool) {
	d := bufferDesc{
		usage:  binary.LittleEndian.Uint32(r[4:]),
		stride: int(binary.LittleEndian.Uint16(r[8:])),
		count:  int(binary.LittleEndian.Uint32(r[0x0C:])),
		offset: int(binary.LittleEndian.Uint32(r[0x10:])),
		size:   int(binary.LittleEndian.Uint32(r[0x14:])),
	}
	return d, d.stride > 0 && d.count > 0 && d.size == d.count*d.stride
}

func decodeIndexDesc(r []byte) (bufferDesc, bool) {
	d := bufferDesc{
		kind:   int(r[0]),
		stride: int(r[1]),
		count:  int(binary.LittleEndian.Uint32(r[4:])),
		offset: int(binary.LittleEndian.Uint32(r[8:])),
		size:   int(binary.LittleEndian.Uint32(r[0x0C:])),
	}
	return d, (d.stride == 2 || d.stride == 4) && d.count > 0 && d.size == d.count*d.stride
}

// lods returns the levels of detail of section k.
func (g *renderGeometry) lods(k int) []lodEntry {
	target := g.info.subBlockTarget(g.sections, k*sectionStride)
	if target < 0 {
		return nil
	}
	abs, size := g.info.blockAbs(target)
	if abs < 0 || size <= 0 || abs+size > len(g.info.tag) || size%lodStride != 0 {
		return nil
	}
	out := make([]lodEntry, 0, size/lodStride)
	for i := 0; i < size/lodStride; i++ {
		r := g.info.tag[abs+i*lodStride:]
		out = append(out, lodEntry{
			vertexBuf: int(binary.LittleEndian.Uint16(r[lodOffVertexBuffers:])),
			indexBuf:  int(binary.LittleEndian.Uint16(r[lodOffIndexBuffer:])),
			abs:       abs + i*lodStride,
			block:     target,
			index:     i,
		})
	}
	return out
}

// bounds returns the model's dequantization box (first BoundingBoxes record, interleaved min/max
// pairs); ok is false for a NaN or inverted bound, which would invent coordinates.
func (g *renderGeometry) bounds() (mn, mx [3]float64, ok bool) {
	off := g.boundsAbs + bboxOffBounds
	if g.boundsAbs < 0 || off+24 > len(g.info.tag) {
		return mn, mx, false
	}
	for i := 0; i < 3; i++ {
		mn[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(g.info.tag[off+i*8:])))
		mx[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(g.info.tag[off+4+i*8:])))
		if math.IsNaN(mn[i]) || math.IsNaN(mx[i]) || mx[i] < mn[i] {
			return mn, mx, false
		}
	}
	return mn, mx, true
}

// chooseLOD keeps the FINEST level of detail at or under maxTrianglesPerMesh, else the finest of
// all. The list is not guaranteed to run from finest to coarsest, so the choice is by triangle
// count, never by list position.
func (g *renderGeometry) chooseLOD(k int) (lodEntry, bool) {
	return pickLOD(g.lods(k), func(l lodEntry) (int, bool) {
		if l.indexBuf >= len(g.indexDescs) || l.vertexBuf >= len(g.vertexDescs) {
			return 0, false
		}
		return g.indexDescs[l.indexBuf].count / 3, true
	}, maxTrianglesPerMesh)
}

// pickLOD returns the readable LOD with the most triangles at or under limit, else the readable
// LOD with the most triangles; false when none is readable.
// LOCAL CHANGE (infinite-theater-3d): the fallback was the last list entry, which is not the
// coarsest or the finest by any rule (himap geometry.go choisitLOD, BuildFormat 93).
func pickLOD(lods []lodEntry, triangles func(lodEntry) (int, bool), limit int) (lodEntry, bool) {
	choice, best := -1, -1
	finest, most := -1, -1
	for i, l := range lods {
		n, ok := triangles(l)
		if !ok {
			continue
		}
		if n <= limit && n > best {
			best, choice = n, i
		}
		if n > most {
			most, finest = n, i
		}
	}
	if choice < 0 {
		choice = finest
	}
	if choice < 0 {
		return lodEntry{}, false
	}
	return lods[choice], true
}

// mesh decodes section k in model space; nil when it cannot be used (no LOD, no position buffer,
// a descriptor outside the blob, an invalid bounding box). That is a normal case, counted by the
// caller.
func (g *renderGeometry) mesh(k int) *sectionMesh {
	l, ok := g.chooseLOD(k)
	if !ok {
		return nil
	}
	vd, id := g.vertexDescs[l.vertexBuf], g.indexDescs[l.indexBuf]
	if vd.usage != vertexUsagePosition || vd.stride != vertexStridePosition {
		return nil
	}
	if vd.offset < 0 || vd.offset+vd.size > len(g.blob) || id.offset < 0 || id.offset+id.size > len(g.blob) {
		return nil
	}
	mn, mx, ok := g.bounds()
	if !ok {
		return nil
	}
	verts := make([][3]float64, vd.count)
	for i := range verts {
		r := g.blob[vd.offset+i*vertexStridePosition:]
		for ax := 0; ax < 3; ax++ {
			verts[i][ax] = mn[ax] + float64(binary.LittleEndian.Uint16(r[ax*2:]))/quantMax*(mx[ax]-mn[ax])
		}
	}
	tris, kept := g.triangles(id, len(verts))
	return &sectionMesh{vertices: verts, triangles: tris, parts: g.parts(l, id.kind, kept, len(tris)), uv: g.uvs(l, len(verts))}
}

// triangles reads the index buffer, as a list or a strip (its kind), and returns the faces whose
// three vertices exist, with the running count of kept faces (kept[f] = faces kept before face f,
// len = faces+1). A face whose index runs past the vertex buffer is DROPPED, not repaired: it
// signals a wrong LOD / buffer pairing, and drawing it would invent geometry. A strip's degenerate
// faces (two equal indices, how strips restart) are dropped the same way.
func (g *renderGeometry) triangles(id bufferDesc, nVerts int) ([][3]int, []int) {
	strip := id.kind == indexTypeTriangleStrip
	step, faces := 3, id.count/3
	if strip {
		step, faces = 1, max(id.count-2, 0)
	}
	out := make([][3]int, 0, faces)
	kept := make([]int, 0, faces+1)
	for f := 0; f < faces; f++ {
		kept = append(kept, len(out))
		t, ok := g.face(id, f*step, nVerts)
		if !ok {
			continue
		}
		if strip {
			if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
				continue
			}
			if f%2 == 1 {
				t[1], t[2] = t[2], t[1]
			}
		}
		out = append(out, t)
	}
	return out, append(kept, len(out))
}

// face reads the three indices from index position i; false when one runs past the vertices.
func (g *renderGeometry) face(id bufferDesc, i, nVerts int) ([3]int, bool) {
	var t [3]int
	for c := 0; c < 3; c++ {
		var v int
		if id.stride == 2 {
			v = int(binary.LittleEndian.Uint16(g.blob[id.offset+(i+c)*2:]))
		} else {
			v = int(binary.LittleEndian.Uint32(g.blob[id.offset+(i+c)*4:]))
		}
		if v >= nVerts {
			return t, false
		}
		t[c] = v
	}
	return t, true
}

// partFaces turns a part's range of indices into its range of faces [f0, f1): three indices per
// face in a list, one face per index after the first two in a strip.
func partFaces(kind, start, count int) (int, int) {
	if kind == indexTypeTriangleStrip {
		return start, start + max(count-2, 0)
	}
	return start / 3, start/3 + count/3
}

// parts reads the `parts` block of the LOD and turns each range of INDICES (in an index buffer of
// the given kind) into a range of KEPT triangles (see triangles); a dropped face counts in no part.
func (g *renderGeometry) parts(l lodEntry, kind int, kept []int, nTris int) []meshPart {
	whole := []meshPart{{material: 0, start: 0, count: nTris}}
	target := g.info.subBlockTarget(l.block, l.index*lodStride+lodOffParts)
	if target < 0 {
		return whole
	}
	abs, size := g.info.blockAbs(target)
	if abs < 0 || size <= 0 || abs+size > len(g.info.tag) || size%partStride != 0 {
		return whole
	}
	faces := len(kept) - 1
	out := make([]meshPart, 0, size/partStride)
	for k := 0; k < size/partStride; k++ {
		r := abs + k*partStride
		s, e := partFaces(kind, u32(g.info.tag, r+partOffStart), u32(g.info.tag, r+partOffCount))
		f0 := min(max(s, 0), faces)
		f1 := min(max(e, f0), faces)
		if kept[f1] > kept[f0] {
			out = append(out, meshPart{
				material: int(int16(u16(g.info.tag, r+partOffMaterial))),
				start:    kept[f0],
				count:    kept[f1] - kept[f0],
			})
		}
	}
	return out
}

// uvs reads the three texture coordinate sets of the LOD.
func (g *renderGeometry) uvs(l lodEntry, nVerts int) [UVSets][][2]float32 {
	var out [UVSets][][2]float32
	for j := range out {
		out[j] = g.uv(l, j, nVerts)
	}
	return out
}

// uv reads texture coordinate set `set` of the LOD; nil when its slot is empty, of another format,
// of another vertex count than the positions, or without bounds.
func (g *renderGeometry) uv(l lodEntry, set, nVerts int) [][2]float32 {
	k := int(int16(binary.LittleEndian.Uint16(g.info.tag[l.abs+lodOffUV0+2*set:])))
	if k < 0 || k >= len(g.vertexDescs) {
		return nil
	}
	d := g.vertexDescs[k]
	if d.usage != vertexFormatUV || d.stride != vertexStrideUV || d.count != nVerts || d.offset < 0 || d.offset+d.size > len(g.blob) {
		return nil
	}
	b, ok := g.uvBounds(set)
	if !ok {
		return nil
	}
	out := make([][2]float32, nVerts)
	for i := range out {
		r := g.blob[d.offset+i*vertexStrideUV:]
		for c := 0; c < 2; c++ {
			q := float32(binary.LittleEndian.Uint16(r[2*c:])) / quantMax
			out[i][c] = b[2*c] + q*(b[2*c+1]-b[2*c])
		}
	}
	return out
}

// uvBounds returns (u min, u max, v min, v max) of set `set` in the first BoundingBoxes record.
func (g *renderGeometry) uvBounds(set int) ([4]float32, bool) {
	var b [4]float32
	off := g.boundsAbs + bboxOffUVBounds + bboxUVSetStride*set
	if g.boundsAbs < 0 || off+16 > len(g.info.tag) {
		return b, false
	}
	for i := range b {
		v := math.Float32frombits(binary.LittleEndian.Uint32(g.info.tag[off+4*i:]))
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return b, false
		}
		b[i] = v
	}
	return b, true
}

// hiddenFromView reports that the game does not draw section k on screen: a shadow caster
// section, a kept LOD that carries shadow proxies, or no LOD record of detail level 0 (the three
// criteria Reclaimer applies). A section whose record cannot be read is kept.
func (g *renderGeometry) hiddenFromView(k int) bool {
	absS, _ := g.info.blockAbs(g.sections)
	o := absS + k*sectionStride + sectionOffMeshFlags
	if k < 0 || k >= g.sectionCount || o+2 > len(g.info.tag) {
		return false
	}
	if u16(g.info.tag, o)&flagMeshCustomShadowCaster != 0 {
		return true
	}
	if l, ok := g.chooseLOD(k); ok && l.abs+lodStride <= len(g.info.tag) &&
		u16(g.info.tag, l.abs+lodOffLodRenderFlags)&flagLODHasShadowProxies != 0 {
		return true
	}
	return !g.hasLOD0(k)
}

// hasLOD0 reports whether section k has at least one LOD record that belongs to detail level 0.
// A section without LOD records, or whose `lod flags` are zero, counts as present at every level:
// an empty field is not a refusal.
func (g *renderGeometry) hasLOD0(k int) bool {
	var flags []uint16
	for _, l := range g.lods(k) {
		if l.abs >= 0 && l.abs+lodStride <= len(g.info.tag) {
			flags = append(flags, u16(g.info.tag, l.abs+lodOffLodFlags))
		}
	}
	if len(flags) == 0 {
		return true
	}
	for _, f := range flags {
		if f == 0 || f&1 != 0 {
			return true
		}
	}
	return false
}
