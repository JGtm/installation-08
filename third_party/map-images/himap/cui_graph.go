// LOCAL-CHANGE (infinite-theater-3d, onyx/nit-reticles): new file, ported from the infinite-library's
// mapextractor/internal/himap (see third_party/README.md).
// Package himap — cui_graph.go: the two tags around CUI screens. A UI node graph (`ngst`) is a
// set of graphs of nodes, each node a layer the game shows (a screen, its loading mode, its
// transitions to other nodes); a CUI resource table (`cure`) holds the named values screens take
// a property from ("prop_tint_color @hud_wires": the screen names the resource, the table holds
// the value).
//
// LAYOUTS (community definitions Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/ngst.xml and
// cure.xml, https://github.com/Z-15/Halo-Infinite-Tag-Editor; field sizes from that repository's
// TagLayouts.cs; no license, cited and not vendored). Offsets are the walked sums of the sizes:
//
//	ngst root (0x40)      +0x10 name, +0x14 transform method, +0x18 projection method, +0x1c
//	                      render mode, +0x20 marker name, +0x24 scale, +0x28 loading mode, +0x2c
//	                      node graphs block
//	node graph (0x1c)     +0x00 name, +0x04 initial node, +0x08 nodes block
//	node (0x8c)           +0x00 name, +0x04 placement node name, +0x08 transitions block, +0x1c
//	                      screen wrapper, +0x20 screen reference, +0x3c fui screen reference, +0x58
//	                      uri name, +0x5c SLAMS node type, +0x60 loading mode, +0x64 child stacks
//	                      block, +0x78 state flags, +0x7c..+0x88 editor position, flags and shape
//	transition (0x22c)    +0x00 event, +0x04 target node, +0x08 out and +0x108 in animation names
//	                      (256-byte strings), +0x208 flags, +0x20c eight editor floats
//	child stack (0x1c)    +0x00 child stack reference
//	cure root (0xb0)      +0x10 the eight property blocks of a CUI property set (cui_screen.go)
//
// MEASURED (census_hud_gamefiles_test.go, 2026-11-21): 32 node graphs and 11 resource tables, each
// root and every block the transcribed size on every tag of the installation, 0 unknowns. The
// in-game HUD is graph ee17b867: its nodes, child stacks and nested graphs reach 100 screens.
package himap

// Groups of the UI node graph and the CUI resource table.
const (
	GroupeGrapheUI     = "ngst"
	GroupeRessourceCUI = "cure"
)

// Root sizes the census checks the transcribed layouts against.
const (
	ngstRootSize = 0x40
	cureRootSize = 0xb0
)

// ngstScreenWrappers are the values of a node's "screen wrapper" enum.
var ngstScreenWrappers = []string{"guess from screen tag", "none", "WPF", "CUI", "NodeGraph", "SharedNodeGraph",
	"ADSWeaponNode", "VehicleNode", "FUI", "SLAMS"}

// ngstLoadingModes are the values of a "loading mode" enum.
var ngstLoadingModes = []string{"LoadWhenActive", "Preload"}

// ngstLayout is the root of a UI node graph.
var ngstLayout = newLayout(GroupeGrapheUI,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fVal("name", 4),
	fEnum("transform method", 4, []string{"Default 2D", "Object Marker 3D", "Primary Weapon Marker 3D",
		"Primary Weapon Marker 2D", "Inherited", "Weapon Reticle"}),
	fEnum("projection method", 4, []string{"Default 2D", "Player View", "Inherited"}),
	fEnum("render mode", 4, []string{"2D", "3D In World"}),
	fVal("markerName", 4), fVal("scale", 4),
	fEnum("loading mode", 4, ngstLoadingModes),
	fBlock(newLayout("node graphs",
		fVal("name", 4), fVal("initial node", 4),
		fBlock(newLayout("nodes",
			fVal("name", 4), fVal("Placement Node name", 4),
			fBlock(newLayout("transitions",
				fVal("event", 4), fVal("target node", 4),
				fVal("out animation name", 256), fVal("in animation name", 256),
				fFlags("flags", 4, "Override Default"),
				fVal("editor from angle", 4), fVal("editor to angle", 4),
				fVal("editor bezier from x", 4), fVal("editor bezier from y", 4),
				fVal("editor bezier to x", 4), fVal("editor bezier to y", 4),
				fVal("editor caption x", 4), fVal("editor caption y", 4))),
			fEnum("screen wrapper", 4, ngstScreenWrappers),
			fRef("screen reference"), fRef("fui screen reference"),
			fVal("uri name", 4),
			fEnum("SLAMS node type", 4, []string{"Overlay", "Content"}),
			fEnum("loading mode", 4, ngstLoadingModes),
			fBlock(newLayout("child stacks", fRef("child stack reference"))),
			fFlags("state flags", 4, "Allow Input Fall Through", "Matchmaking status should appear on top of this",
				"Allow Input Fall Through Even When Handled",
				"Fixed size screen which loads at the default canvas size, for eg. screens in world space",
				"Does not suspend when the hud is suspended"),
			fVal("editor pos x", 4), fVal("editor pos y", 4),
			fFlags("editor flags", 4, "locked"),
			fEnum("editor shape", 4, []string{"rectangle", "hexagon", "trapezoid", "circle", "diamond"}))))))

// cureLayout is the root of a CUI resource table.
var cureLayout = newLayout(GroupeRessourceCUI, concatFields(
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4)),
	concatFields(cuscPropertyBlocks()...))

// CuiGraphNode is one node of a UI node graph: the screen it shows and how it is loaded.
type CuiGraphNode struct {
	Graph, Name uint32
	Wrapper     int
	Screen      CuiTagRef
	FuiScreen   CuiTagRef
	LoadingMode int
	StateFlags  uint32
	ChildStacks []CuiTagRef
	Transitions int
}

// CuiGraph is a UI node graph.
type CuiGraph struct {
	Name                    uint32
	Transform, Projection   int
	RenderMode, LoadingMode int
	Scale                   float32
	Nodes                   []CuiGraphNode
}

// ReadCuiGraph reads an `ngst` tag.
func ReadCuiGraph(tag []byte) (CuiGraph, error) {
	r, root, abs, err := newCuiReader(tag, ngstLayout)
	if err != nil {
		return CuiGraph{}, err
	}
	l := ngstLayout
	g := CuiGraph{Name: r.u32(abs + l.fieldOff("name")), Transform: int(r.u32(abs + l.fieldOff("transform method"))),
		Projection: int(r.u32(abs + l.fieldOff("projection method"))), RenderMode: int(r.u32(abs + l.fieldOff("render mode"))),
		LoadingMode: int(r.u32(abs + l.fieldOff("loading mode"))), Scale: r.f32(abs + l.fieldOff("scale"))}
	r.each(root, 0, l, "node graphs", func(gb, ga int, gl *tagLayout) {
		name := r.u32(ga + gl.fieldOff("name"))
		r.each(gb, r.recOff(gb, ga), gl, "nodes", func(nb, na int, nl *tagLayout) {
			n := CuiGraphNode{Graph: name, Name: r.u32(na + nl.fieldOff("name")), Wrapper: int(r.u32(na + nl.fieldOff("screen wrapper"))),
				Screen: r.ref(na + nl.fieldOff("screen reference")), FuiScreen: r.ref(na + nl.fieldOff("fui screen reference")),
				LoadingMode: int(r.u32(na + nl.fieldOff("loading mode"))), StateFlags: r.u32(na + nl.fieldOff("state flags"))}
			no := r.recOff(nb, na)
			r.each(nb, no, nl, "child stacks", func(_, ca int, cl *tagLayout) {
				n.ChildStacks = append(n.ChildStacks, r.ref(ca+cl.fieldOff("child stack reference")))
			})
			r.each(nb, no, nl, "transitions", func(int, int, *tagLayout) { n.Transitions++ })
			g.Nodes = append(g.Nodes, n)
		})
	})
	return g, r.err
}

// ReadCuiResources reads a `cure` tag: its named values.
func ReadCuiResources(tag []byte) (CuiProperties, error) {
	r, root, _, err := newCuiReader(tag, cureLayout)
	if err != nil {
		return CuiProperties{}, err
	}
	p := r.properties(root, 0, cureLayout)
	return p, r.err
}
