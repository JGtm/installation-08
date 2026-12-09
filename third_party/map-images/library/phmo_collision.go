// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package library

// LOCAL-CHANGE (Installation 08, feat/weapon-charms): ported from infinite-library
// cmd/libtool/phmo_hull.go and phmo.go (same AGPL-3.0 owner, Library 0e8f00ad), trimmed to what a
// charm's swing collides with. Listed in third_party/README.md.
//
// A physics model (`phmo`) carries its rigid bodies and their shapes; each shape record's "Havok
// Shape Data" is a Havok 2022 tagfile (TAG0 container: SDKV, DATA, TYPE, INDX/ITEM) whose ITEM 1
// is an hknpConvexShape (infinite-library docs/research/phmo-physics.md section 10):
//
//	+0x18 u8 type, +0x20 f32 convexRadius,
//	+0x40 hknpConvexHull: six hkRelArrayView{int32 offset from the view, int32 count}: vertices
//	      (x y z f32), planes (normal, d: 4 f32), faces, indices, face links, vertex edges.
//
// Vertices and planes are in the rigid body's node space (Halo axes and units).
//
// LAYOUT (community definition Z-15 phmo.xml, cited, not vendored): the root holds 20-byte tag
// blocks from +0x30 in the order damped spring motors, position motors, phantom types, powered
// chains, node edges, rigid bodies (+0x94), materials, convex hulls (+0xbc), spheres (+0xd0), ...,
// self-collision pairs (+0x1ac). Rigid body (0xc0): +0x0 node i32, +0x1d motion type u8 (1
// keyframed), +0x88 shape type u32 (0 sphere, 4 convex hull: phmo.xml's enum), +0x8c shape index.
// Shape records (spheres, convex hulls): +0x1c the Havok Shape Data reference. Self-collision
// pair: +0 nodeA u8, +1 nodeB u8 (rigid body indices on 60512f87, INFERRED).

import (
	"encoding/binary"
	"fmt"
	"math"
)

const (
	phmoOffRigidBodies = 0x94
	phmoOffConvexHulls = 0xbc
	phmoOffSpheres     = 0xd0
	phmoOffSelfPairs   = 0x1ac
	phmoRigidBodySize  = 0xc0
	phmoBodyOffNode    = 0x0
	phmoBodyOffMotion  = 0x1d
	phmoBodyOffShapeT  = 0x88
	phmoBodyOffShapeI  = 0x8c
	phmoShapeOffHavok  = 0x1c
	phmoShapeSphere    = 0
	phmoShapeHull      = 4
	phmoMotionKeyframe = 1

	// GroupPhysicsModel is the physics model group.
	GroupPhysicsModel = "phmo"
)

// ConvexShape is one decoded hknp convex shape, in its body's node space (Halo axes).
type ConvexShape struct {
	ConvexRadius float64
	Vertices     [][3]float64
	Planes       [][4]float64
}

// PhysicsBody is one rigid body: its node, whether it is keyframed (moves with its node), its
// shape kind (0 sphere, 4 convex hull, others not read) and the decoded shape (nil when not read).
type PhysicsBody struct {
	Node      int
	Keyframed bool
	ShapeType int
	Shape     *ConvexShape
}

// PhysicsModel is the part of a `phmo` a charm's swing collides with.
type PhysicsModel struct {
	ID        uint32
	Bodies    []PhysicsBody
	SelfPairs [][2]int
}

// havokSections lists a Havok tagfile's sections by four-character tag: [payload start, end).
// A section header is a big-endian u32 (bit 30 set: a leaf; low 30 bits: size including the
// header) and the tag; a non-leaf section's payload is its child sections.
func havokSections(b []byte) map[string][2]int {
	out := map[string][2]int{}
	var walk func(start, end int)
	walk = func(start, end int) {
		for p := start; p+8 <= end; {
			h := binary.BigEndian.Uint32(b[p:])
			size := int(h & 0x3fffffff)
			if size < 8 || p+size > end {
				return
			}
			tag := string(b[p+4 : p+8])
			if _, seen := out[tag]; !seen {
				out[tag] = [2]int{p + 8, p + size}
			}
			if h&0x40000000 == 0 {
				walk(p+8, p+size)
			}
			p += size
		}
	}
	walk(0, len(b))
	return out
}

// DecodeHavokConvex reads the hknpConvexShape a phmo shape record's Havok Shape Data carries.
func DecodeHavokConvex(blob []byte) (*ConvexShape, error) {
	s := havokSections(blob)
	data, ok := s["DATA"]
	if !ok {
		return nil, fmt.Errorf("no DATA section")
	}
	d := blob[data[0]:data[1]]
	obj := 0
	if it, ok := s["ITEM"]; ok && it[1]-it[0] >= 24 {
		// ITEM entries: {u32 type|flags, u32 offset in DATA, u32 count}; entry 0 is null.
		obj = int(binary.LittleEndian.Uint32(blob[it[0]+16:]))
	}
	if obj < 0 || obj+0x70 > len(d) {
		return nil, fmt.Errorf("shape object at %#x outside DATA (%d bytes)", obj, len(d))
	}
	fl := func(o int) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(d[o:]))) }
	view := func(field, stride int) (int, int, error) {
		off := field + int(int32(binary.LittleEndian.Uint32(d[field:])))
		n := int(int32(binary.LittleEndian.Uint32(d[field+4:])))
		if n < 0 || (n > 0 && (off < 0 || off+n*stride > len(d))) {
			return 0, 0, fmt.Errorf("array view at %#x (offset %#x, %d x %d) outside DATA", field, off, n, stride)
		}
		return off, n, nil
	}
	h := &ConvexShape{ConvexRadius: fl(obj + 0x20)}
	hull := obj + 0x40
	vo, vn, err := view(hull, 12)
	if err != nil {
		return nil, err
	}
	for i := 0; i < vn; i++ {
		h.Vertices = append(h.Vertices, [3]float64{fl(vo + i*12), fl(vo + i*12 + 4), fl(vo + i*12 + 8)})
	}
	po, pn, err := view(hull+8, 16)
	if err != nil {
		return nil, err
	}
	for i := 0; i < pn; i++ {
		h.Planes = append(h.Planes, [4]float64{fl(po + i*16), fl(po + i*16 + 4), fl(po + i*16 + 8), fl(po + i*16 + 12)})
	}
	return h, nil
}

// ReadPhysicsModel reads the decompressed `phmo` tag `tag` (GlobalID id): its rigid bodies, the
// sphere and convex hull shapes they use, and the self-collision pairs.
func ReadPhysicsModel(id uint32, tag []byte) (*PhysicsModel, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x: %w", id, err)
	}
	root, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x: %w", id, err)
	}
	if rb := n.bytes(root); len(rb) < phmoOffSelfPairs+20 {
		return nil, fmt.Errorf("library: physics model %08x: root of %d bytes", id, len(rb))
	}
	bodies, nb, err := n.records(root, phmoOffRigidBodies, phmoRigidBodySize)
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x rigid bodies: %w", id, err)
	}
	shapes := func(field int) ([]*ConvexShape, error) {
		block := n.tagBlock(root, field)
		cnt := n.count(root, field)
		if block < 0 || cnt == 0 {
			return nil, nil
		}
		b := n.bytes(block)
		if len(b)%cnt != 0 {
			return nil, fmt.Errorf("shape block %#x: %d bytes for %d records", field, len(b), cnt)
		}
		stride := len(b) / cnt
		data := n.dataFields(block)
		out := make([]*ConvexShape, cnt)
		for i := 0; i < cnt; i++ {
			blob, ok := data[i*stride+phmoShapeOffHavok]
			if !ok {
				continue
			}
			s, err := DecodeHavokConvex(blob)
			if err != nil {
				return nil, fmt.Errorf("shape block %#x record %d: %w", field, i, err)
			}
			out[i] = s
		}
		return out, nil
	}
	spheres, err := shapes(phmoOffSpheres)
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x spheres: %w", id, err)
	}
	hulls, err := shapes(phmoOffConvexHulls)
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x convex hulls: %w", id, err)
	}
	out := &PhysicsModel{ID: id}
	for i := 0; i < nb; i++ {
		r := bodies[i*phmoRigidBodySize : (i+1)*phmoRigidBodySize]
		bd := PhysicsBody{Node: i32(r, phmoBodyOffNode), Keyframed: r[phmoBodyOffMotion] == phmoMotionKeyframe, ShapeType: u32(r, phmoBodyOffShapeT)}
		si := u32(r, phmoBodyOffShapeI)
		switch bd.ShapeType {
		case phmoShapeSphere:
			if si >= 0 && si < len(spheres) {
				bd.Shape = spheres[si]
			}
		case phmoShapeHull:
			if si >= 0 && si < len(hulls) {
				bd.Shape = hulls[si]
			}
		}
		out.Bodies = append(out.Bodies, bd)
	}
	if block := n.tagBlock(root, phmoOffSelfPairs); block >= 0 {
		cnt := n.count(root, phmoOffSelfPairs)
		b := n.bytes(block)
		if cnt > 0 && len(b)%cnt == 0 && len(b)/cnt >= 2 {
			stride := len(b) / cnt
			for i := 0; i < cnt; i++ {
				out.SelfPairs = append(out.SelfPairs, [2]int{int(b[i*stride]), int(b[i*stride+1])})
			}
		}
	}
	return out, nil
}

// ModelPhysics returns the `phmo` the `hlmt` model names (0 when none): the first tag reference of
// the model's root record whose group is phmo.
func (gm *Game) ModelPhysics(model uint32) uint32 {
	tag, err := gm.idx.Extract(model)
	if err != nil {
		return 0
	}
	root, err := rootRecord(tag)
	if err != nil {
		return 0
	}
	for o := 0; o+tagRefSize <= len(root); o += 4 {
		if id, grp := tagRef(root, o); grp == GroupPhysicsModel {
			if g, _, ok := gm.idx.Lookup(id); ok && g == GroupPhysicsModel {
				return id
			}
		}
	}
	return 0
}

// PhysicsModel reads the physics model `id`.
func (gm *Game) PhysicsModel(id uint32) (*PhysicsModel, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupPhysicsModel {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupPhysicsModel)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: physics model %08x: %w", id, err)
	}
	return ReadPhysicsModel(id, tag)
}
