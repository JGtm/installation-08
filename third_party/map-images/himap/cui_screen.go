// LOCAL-CHANGE (infinite-theater-3d, onyx/nit-reticles): new file, ported from the infinite-library's
// mapextractor/internal/himap (see third_party/README.md).
// Package himap — cui_screen.go: the CUI screen (`cusc`), the tag a piece of the game's UI is
// laid out in. A screen lists its components (an element tree: id, widget type, name, parent id,
// child order), the other screens it places as templates, and its overlays: per resolution and
// theme, the property values of each component (eight typed lists: long, real, string id,
// component pointer, tag reference, 256-byte string, ARGB color, event handler) and the
// animations. Property bindings tie a component property to a data source, visual state groups
// switch animations on a binding's value, expressions compute values. Every name is a string id
// (murmur3 of the text, cui_names.go). cui_screen_tree.go expands a screen with its templates.
//
// LAYOUT (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/cusc.xml,
// https://github.com/Z-15/Halo-Infinite-Tag-Editor; field sizes from that repository's
// TagLayouts.cs; no license, cited and not vendored). Offsets are the walked sums of the sizes:
//
//	root (0x1b0)          +0x10 string references, +0x24 resource references, +0x38 template
//	                      instantiations, +0x4c components, +0x60 component indices, +0x74 do not
//	                      create list, +0x88 overlays, +0x9c overlays editor only, +0xb0 property
//	                      bindings, +0xc4 static data tables, +0xd8 expressions, +0xec visual state
//	                      groups, +0x100 pinned animations, +0x114 visual state component lookup
//	                      (blocks); +0x128 sample data tag path, +0x144 telemetry, +0x185 Layout
//	                      Type (u8: Res1080p, Res4k), +0x188 script, +0x1a4 name, +0x1a8 object
//	                      count budget, +0x1ac flags
//	component (0x28)      +0x00 id (u64), +0x08 type, +0x0c name, +0x10 parent, +0x18 parent id
//	                      (u64), +0x20 child order, +0x24 flags
//	template inst. (0x48) +0x00 instance id (u64), +0x08 screen reference, +0x24 parent, +0x28
//	                      parent id, +0x30 child order, +0x34 renames block (0x10: id, original
//	                      name, name)
//	overlay (0x44)        +0x00 resolution, +0x04 theme, +0x08 component values (0xb0: id, name,
//	                      the eight property blocks), +0x1c animations, +0x30 animated lookup
//	visual state group    (0x30) +0x00 name, +0x08 id, +0x10 context component id, +0x18 states
//	                      (0x70: id, trigger binding, animation)
//
// MEASURED (census_hud_gamefiles_test.go, 2026-11-21, default and Forge modules plus every other
// module one at a time): 602 screens, every one with a 0x1b0 root and every block its count times
// its record size; all 18,344 data references sit at data fields of this layout; 0 unknowns. 601
// screens are Res4k, one (b1c58b9e, the motion tracker) Res1080p. Expanded with their templates
// they hold 57,004 elements in 5,157 instances.
package himap

// GroupeEcranCUI is the group of a CUI screen.
const GroupeEcranCUI = "cusc"

// Sizes the census checks the transcribed layout against.
const (
	cuscRootSize = 0x1b0
)

// cuscPropertyBlocks are the eight typed property lists a property set holds (overlay component
// values, static data rows, resource values), each a block of name, resource name and value.
func cuscPropertyBlocks() [][]layoutField {
	return [][]layoutField{
		fBlock(newLayout("long properties", fVal("name", 4), fVal("resourceName", 4), fVal("value", 4))),
		fBlock(newLayout("real properties", fVal("name", 4), fVal("resourceName", 4), fVal("value", 4))),
		fBlock(newLayout("string_id properties", fVal("name", 4), fVal("resourceName", 4), fVal("value", 4))),
		fBlock(newLayout("component ptr properties", fVal("name", 4), fVal("resourceName", 4),
			fVal("component id", 8), fVal("value", 4), fPad("generated_padccc5", 4))),
		fBlock(newLayout("tag reference properties", fVal("name", 4), fVal("resourceName", 4), fRef("value"))),
		fBlock(newLayout("string properties", fVal("name", 4), fVal("resourceName", 4), fVal("value", 256))),
		fBlock(newLayout("argb color properties", fVal("name", 4), fVal("resourceName", 4), fVal("value", 16))),
		fBlock(newLayout("event handlers", fVal("event", 4), fVal("filter", 4), fVal("name", 4), fVal("action", 256))),
	}
}

// cuscComposition and cuscEnding are the enums of an animated property.
var (
	cuscComposition = []string{"relative to current", "absolute to screen", "absolute to parent"}
	cuscEnding      = []string{"stopping", "looping"}
)

// cuscAnimatedProperty is one animated property of an animation's component: its keyframes are
// the block `keyframes` (laid out by the caller).
func cuscAnimatedProperty(name string, keyframes *tagLayout) *tagLayout {
	return newLayout(name, fVal("name", 4),
		fEnum("composition", 2, cuscComposition),
		fEnum("ending type", 1, cuscEnding),
		fPad("generated_pad83f4", 1),
		fVal("iteration count", 4), fVal("total milliseconds", 4),
		fBlock(keyframes))
}

// cuscAnimation is an animation (overlay animations, and the animation of a visual state): its
// components, each with its animated real, color and string id properties.
func cuscAnimation(name string) []layoutField {
	return concatFields(
		fVal("name", 4), fVal("time base offset", 4), fVal("time exponential offset", 4),
		fEnum("animation input", 1, []string{"time", "binding"}),
		fPad("generated_pad21f2", 3),
		fBlock(newLayout(name,
			fVal("component id", 8), fVal("name", 4), fVal("total milliseconds", 4),
			fBlock(cuscAnimatedProperty("real properties", newLayout("real keyframes",
				fVal("duration", 4), fVal("resourceName", 4), fVal("value", 4), fData("transition function")))),
			fBlock(cuscAnimatedProperty("argb color properties", newLayout("argb color keyframes",
				fVal("duration", 4), fVal("resourceName", 4), fVal("color", 16), fData("transition function")))),
			fBlock(cuscAnimatedProperty("stringId properties", newLayout("stringId keyframes",
				fVal("duration", 4), fVal("resourceName", 4), fVal("stringId", 4)))),
			fPad("generated_pad9eda", 4))))
}

// cuscBinding is a property binding (the screen's bindings, and a visual state's trigger).
func cuscBinding() []layoutField {
	return concatFields(
		fFlags("flags", 2, "source is data context"),
		fEnum("conversion function", 2, []string{"none", "negate bool", "compare long"}),
		fVal("source component typename", 4), fVal("source component id", 8),
		fVal("source component name", 4), fVal("source property name", 4),
		fVal("target component id", 8), fVal("target component name", 4), fVal("target property name", 4),
		fBlock(newLayout("binding conversion long comparison",
			fEnum("comparison operator", 1, []string{"equality", "inequality", "less than", "less than or equal",
				"greater than or equal", "greater than"}),
			fPad("generated_pad0669", 3),
			fVal("comparison value", 4))),
		fPad("generated_padd9a1", 4))
}

// prefixed returns the fields with their names prefixed by "<prefix>.".
func prefixed(prefix string, fields []layoutField) []layoutField {
	out := make([]layoutField, len(fields))
	for i, f := range fields {
		f.Name = prefix + "." + f.Name
		out[i] = f
	}
	return out
}

// concatFields joins field lists in order.
func concatFields(parts ...[]layoutField) []layoutField {
	var out []layoutField
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

// cuscLayout is the root of a CUI screen.
var cuscLayout = newLayout(GroupeEcranCUI,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fBlock(newLayout("string references", fRef("new string list"))),
	fBlock(newLayout("resource references", fRef("resources list"))),
	// system
	fBlock(newLayout("template instantiations",
		fVal("template instance id", 8), fRef("screen reference"), fVal("parent", 4), fVal("parent id", 8),
		fVal("child order", 4),
		fBlock(newLayout("components", fVal("component id", 8), fVal("original name", 4), fVal("name", 4))))),
	fBlock(newLayout("components",
		fVal("component id", 8), fVal("type", 4), fVal("name", 4), fVal("parent", 4),
		fPad("generated_padecfb", 4),
		fVal("parent id", 8), fVal("child order", 4),
		fFlags("flags", 2, "hidden to tools user"),
		fPad("generated_pada046", 2))),
	fBlock(newLayout("component indices",
		fVal("component id", 8), fVal("name", 4), fVal("component definition index", 2),
		fPad("generated_pad855c", 2))),
	fBlock(newLayout("do not create list", fVal("component id", 8))),
	fBlock(newLayout("overlays",
		fVal("resolution", 4), fVal("theme", 4),
		fBlock(newLayout("components", concatFields(
			fVal("component id", 8), fVal("name", 4)),
			concatFields(cuscPropertyBlocks()...),
			fPad("generated_pad00cf", 4))),
		fBlock(newLayout("animations", cuscAnimation("components"))),
		fBlock(newLayout("animated component lookup", fVal("component id", 8))))),
	fBlock(newLayout("overlays editor only",
		fVal("resolution", 4), fVal("theme", 4),
		fFlags("flags", 1, "exclude overlay"),
		fPad("generated_pade8bb", 3),
		fBlock(newLayout("components editor only",
			fVal("component id", 8), fVal("name", 4),
			fBlock(cuscEditorProperties()))),
		fBlock(newLayout("animations editor only",
			fVal("name", 4),
			fBlock(newLayout("components editor only",
				fVal("component id", 8), fVal("name", 4),
				fBlock(cuscEditorProperties()))))))),
	fBlock(newLayout("property bindings", cuscBinding())),
	fBlock(newLayout("static data tables",
		fVal("definition id", 8), fVal("name", 4), fVal("mock data for component", 4),
		fBlock(newLayout("columns",
			fVal("name", 4),
			fEnum("type", 2, []string{"boolean", "long", "real", "string", "component", "tag reference",
				"string id", "argb color", "emblem info"}),
			fPad("generated_pad3684", 2))),
		fBlock(newLayout("rows", cuscPropertyBlocks()...)))),
	fBlock(newLayout("expressions",
		fVal("expression id", 8), fVal("name", 4), fVal("expression text", 256),
		fBlock(newLayout("steps",
			fEnum("step type", 1, []string{"operator", "variable", "real value", "string id value"}),
			fEnum("operator", 1, []string{"add", "subtract", "multiply", "divide", "negate", "not", "less than",
				"less than or equal to", "greater than", "greater than or equal to", "equals", "not equals",
				"and", "or", "mod"}),
			fEnum("variable", 1, []string{"variable a", "variable b", "variable c", "variable d", "variable e",
				"variable f", "variable g", "variable h"}),
			fPad("generated_pad656d", 1),
			fVal("value", 4), fVal("string id value", 4))))),
	fBlock(newLayout("visual state groups",
		fVal("name", 4), fPad("generated_pada5a8", 4),
		fVal("visual state group id", 8), fVal("context component id", 8),
		fBlock(newLayout("visual states",
			fVal("visual state id", 8),
			prefixed("Trigger Binding", cuscBinding()),
			prefixed("Animation", cuscAnimation("components")),
			fPad("generated_pad3137", 4))),
		fPad("generated_padbf89", 4))),
	fBlock(newLayout("pinned animations",
		fVal("animation name", 4), fPad("generated_pad44ca", 4),
		fVal("visual state group id", 8), fVal("visual state id", 8), fVal("component id", 8),
		fVal("pin time", 4), fPad("generated_pad917f", 4))),
	fBlock(newLayout("visual state component lookup", fVal("component id", 8))),
	fRef("sample data tag path"),
	fFlags("Should Track Telemetry", 1, "enabled"),
	fVal("Telemetry Category Name", 32), fVal("Telemetry Sub Category Name", 32),
	fEnum("Layout Type", 1, []string{"Res1080p", "Res4k"}),
	fPad("generated_pad6c61", 2),
	// end of system
	fRef("script"),
	fVal("name", 4),
	fVal("Object count budget", 4),
	fFlags("Cui Screen Flags", 1, "Force FullCanvas UI for SLAMS", "Force Fixed Size UI"),
	fPad("generated_padbb46", 3))

// cuscEditorProperties is the "properties editor only" block of an editor-only component.
func cuscEditorProperties() *tagLayout {
	return newLayout("properties editor only",
		fVal("name", 4),
		fFlags("flags", 1, "default value"),
		fPad("generated_padd370", 3))
}
