// LOCAL-CHANGE (infinite-theater-3d, onyx/nit-reticles): new file, ported from the infinite-library's
// mapextractor/internal/himap (see third_party/README.md).
// Package himap — cui_screen_read.go: the typed reading of a CUI screen (`cusc`, layout in
// cui_screen.go): its element tree, the property values each overlay gives its elements, its
// animations, bindings and visual states. Every offset comes from cuscLayout (fieldOff), every
// block is checked against its record size (childBlock), so a moved field is an error, not a value.
package himap

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
)

// CuiScreen is one CUI screen.
type CuiScreen struct {
	// Name is the screen's string id.
	Name uint32
	// LayoutType is the reference resolution its coordinates are authored at (CuiLayoutRes1080p,
	// CuiLayoutRes4k).
	LayoutType int
	// Flags is the "Cui Screen Flags" byte (bit 0 force full canvas, bit 1 force fixed size).
	Flags uint8
	// ObjectBudget is the screen's "Object count budget".
	ObjectBudget int32
	// Script and SampleData are the screen's two root tag references.
	Script, SampleData CuiTagRef
	// Templates are the other screens this one instantiates, each under one of its components.
	Templates []CuiTemplate
	// Components is the element tree, flat: each names its parent by id (0 for a root).
	Components []CuiComponent
	// Overlays are the property values of the components, per resolution and theme.
	Overlays []CuiOverlay
	// Bindings tie a component's property to a data source (a game value, another component).
	Bindings []CuiBinding
	// StateGroups are the visual state groups: states entered on a binding, each with an animation.
	StateGroups []CuiStateGroup
	// Expressions are the screen's arithmetic expressions.
	Expressions []CuiExpression
	// StringLists and Resources are the root's string list and resource references.
	StringLists, Resources []CuiTagRef
}

// Reference resolutions of a screen's "Layout Type".
const (
	CuiLayoutRes1080p = 0
	CuiLayoutRes4k    = 1
)

// CuiTagRef is a tag reference: GlobalID and the group stored beside it ("" for a null one).
type CuiTagRef struct {
	ID    uint32
	Group string
}

// CuiTemplate is a screen instantiated inside this one, under the component ParentID.
type CuiTemplate struct {
	InstanceID uint64
	Screen     CuiTagRef
	Parent     uint32
	ParentID   uint64
	ChildOrder int32
	// Components renames components of the instantiated screen: original name -> name.
	Components []CuiTemplateComponent
}

// CuiTemplateComponent is one renamed component of a template.
type CuiTemplateComponent struct {
	ID           uint64
	OriginalName uint32
	Name         uint32
}

// CuiComponent is one element of the tree: a type (a string id naming the widget class), a name,
// its parent and its order among its siblings.
type CuiComponent struct {
	ID         uint64
	Type, Name uint32
	Parent     uint32
	ParentID   uint64
	ChildOrder int32
	Flags      uint16
}

// CuiOverlay is the property values of one resolution and theme (both string ids; 0 is the
// default).
type CuiOverlay struct {
	Resolution, Theme uint32
	Components        []CuiComponentValues
	Animations        []CuiAnimation
}

// CuiComponentValues is the property set an overlay gives one component.
type CuiComponentValues struct {
	ID   uint64
	Name uint32
	CuiProperties
}

// CuiProperties are the eight typed property lists of a property set.
type CuiProperties struct {
	Longs         []CuiLong
	Reals         []CuiReal
	StringIDs     []CuiStringID
	ComponentPtrs []CuiComponentPtr
	TagRefs       []CuiTagRefProperty
	Strings       []CuiString
	Colors        []CuiColor
	Events        []CuiEvent
}

// A property: Name is the property's string id, Resource the string id of a named resource
// (a `cure` value) it takes its value from, 0 for none.
type (
	CuiLong struct {
		Name, Resource uint32
		Value          int32
	}
	CuiReal struct {
		Name, Resource uint32
		Value          float32
	}
	CuiStringID struct {
		Name, Resource uint32
		Value          uint32
	}
	CuiComponentPtr struct {
		Name, Resource uint32
		Component      uint64
		Value          uint32
	}
	CuiTagRefProperty struct {
		Name, Resource uint32
		Value          CuiTagRef
	}
	CuiString struct {
		Name, Resource uint32
		Value          string
	}
	// CuiColor is an ARGB color, each channel 0 to 1.
	CuiColor struct {
		Name, Resource uint32
		A, R, G, B     float32
	}
	CuiEvent struct {
		Event, Filter, Name uint32
		Action              string
	}
)

// CuiAnimation is a named animation: per component, its animated properties.
type CuiAnimation struct {
	Name                   uint32
	TimeBase, TimeExponent float32
	Input                  int
	Components             []CuiAnimatedComponent
}

// CuiAnimatedComponent is the animated properties of one component.
type CuiAnimatedComponent struct {
	ID                uint64
	Name              uint32
	TotalMilliseconds int32
	Reals             []CuiAnimatedProperty
	Colors            []CuiAnimatedProperty
	StringIDs         []CuiAnimatedProperty
}

// CuiAnimatedProperty is one animated property: its keyframes.
type CuiAnimatedProperty struct {
	Name              uint32
	Composition       int
	Ending            int
	Iterations        int32
	TotalMilliseconds int32
	Keys              []CuiKeyframe
}

// CuiKeyframe is one keyframe: its duration in milliseconds and its value (Real, Color as A, R,
// G, B, or StringID by the property's kind). Transition holds the bytes of its transition function,
// nil when it has none.
type CuiKeyframe struct {
	Duration   int32
	Resource   uint32
	Real       float32
	Color      [4]float32
	StringID   uint32
	Transition []byte
}

// CuiBinding ties a target component's property to a source.
type CuiBinding struct {
	Flags                      uint16
	Conversion                 int
	SourceType                 uint32
	SourceID                   uint64
	SourceName, SourceProperty uint32
	TargetID                   uint64
	TargetName, TargetProperty uint32
	Comparisons                []CuiComparison
}

// CuiComparison is a "compare long" conversion: operator and value.
type CuiComparison struct {
	Operator int
	Value    int32
}

// CuiStateGroup is a visual state group.
type CuiStateGroup struct {
	Name          uint32
	ID, ContextID uint64
	States        []CuiVisualState
}

// CuiVisualState is a state: the binding that enters it and the animation it plays.
type CuiVisualState struct {
	ID        uint64
	Trigger   CuiBinding
	Animation CuiAnimation
}

// CuiExpression is an arithmetic expression over bound values.
type CuiExpression struct {
	ID   uint64
	Name uint32
	Text string
}

// cuiReader reads the records of a CUI tag (`cusc`, `ngst`, `cure`) by its layout. Data
// references are read once per block (data).
type cuiReader struct {
	ti   tagInfo
	err  error
	data map[int]map[int][]byte
}

// newCuiReader parses tag and checks its root is root.Size bytes: it returns the reader, the root
// block and its absolute offset.
func newCuiReader(tag []byte, root *tagLayout) (*cuiReader, int, int, error) {
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return nil, 0, 0, err
	}
	blk, err := ti.rootBlockIndex()
	if err != nil {
		return nil, 0, 0, err
	}
	abs, size := ti.blockAbs(blk)
	if size != root.Size || abs < 0 || abs+size > len(tag) {
		return nil, 0, 0, fmt.Errorf("%s root of %d bytes, %d expected", root.Name, size, root.Size)
	}
	return &cuiReader{ti: ti, data: map[int]map[int][]byte{}}, blk, abs, nil
}

// ReadCuiScreen reads a `cusc` tag. It fails when the tag does not parse, its root is not the
// layout's size, or a block is not its count times its record size.
func ReadCuiScreen(tag []byte) (CuiScreen, error) {
	r, root, abs, err := newCuiReader(tag, cuscLayout)
	if err != nil {
		return CuiScreen{}, err
	}
	s := r.screen(root, abs)
	return s, r.err
}

// dataOf returns the data references of block blk (field offset in the block -> bytes).
func (r *cuiReader) dataOf(blk int) map[int][]byte {
	d, ok := r.data[blk]
	if !ok {
		d = r.ti.donneesDuChamp(blk)
		r.data[blk] = d
	}
	return d
}

// screen reads the root record at abs of block blk.
func (r *cuiReader) screen(blk, abs int) CuiScreen {
	l := cuscLayout
	s := CuiScreen{
		Name:         r.u32(abs + l.fieldOff("name")),
		LayoutType:   int(r.ti.tag[abs+l.fieldOff("Layout Type")]),
		Flags:        r.ti.tag[abs+l.fieldOff("Cui Screen Flags")],
		ObjectBudget: int32(r.u32(abs + l.fieldOff("Object count budget"))),
		Script:       r.ref(abs + l.fieldOff("script")),
		SampleData:   r.ref(abs + l.fieldOff("sample data tag path")),
	}
	r.each(blk, 0, l, "string references", func(b, ra int, sl *tagLayout) {
		s.StringLists = append(s.StringLists, r.ref(ra+sl.fieldOff("new string list")))
	})
	r.each(blk, 0, l, "resource references", func(b, ra int, sl *tagLayout) {
		s.Resources = append(s.Resources, r.ref(ra+sl.fieldOff("resources list")))
	})
	r.each(blk, 0, l, "template instantiations", func(b, ra int, sl *tagLayout) {
		s.Templates = append(s.Templates, r.template(b, ra, sl))
	})
	r.each(blk, 0, l, "components", func(_, ra int, sl *tagLayout) {
		s.Components = append(s.Components, CuiComponent{
			ID: r.u64(ra + sl.fieldOff("component id")), Type: r.u32(ra + sl.fieldOff("type")),
			Name: r.u32(ra + sl.fieldOff("name")), Parent: r.u32(ra + sl.fieldOff("parent")),
			ParentID: r.u64(ra + sl.fieldOff("parent id")), ChildOrder: int32(r.u32(ra + sl.fieldOff("child order"))),
			Flags: binary.LittleEndian.Uint16(r.ti.tag[ra+sl.fieldOff("flags"):]),
		})
	})
	r.each(blk, 0, l, "overlays", func(b, ra int, sl *tagLayout) {
		s.Overlays = append(s.Overlays, r.overlay(b, ra, sl))
	})
	r.each(blk, 0, l, "property bindings", func(b, ra int, sl *tagLayout) {
		s.Bindings = append(s.Bindings, r.binding(b, ra, sl, ""))
	})
	r.each(blk, 0, l, "visual state groups", func(b, ra int, sl *tagLayout) {
		s.StateGroups = append(s.StateGroups, r.stateGroup(b, ra, sl))
	})
	r.each(blk, 0, l, "expressions", func(_, ra int, sl *tagLayout) {
		s.Expressions = append(s.Expressions, CuiExpression{ID: r.u64(ra + sl.fieldOff("expression id")),
			Name: r.u32(ra + sl.fieldOff("name")), Text: r.text(ra+sl.fieldOff("expression text"), 256)})
	})
	return s
}

// template reads one template instantiation.
func (r *cuiReader) template(blk, ra int, l *tagLayout) CuiTemplate {
	t := CuiTemplate{InstanceID: r.u64(ra + l.fieldOff("template instance id")),
		Screen: r.ref(ra + l.fieldOff("screen reference")), Parent: r.u32(ra + l.fieldOff("parent")),
		ParentID: r.u64(ra + l.fieldOff("parent id")), ChildOrder: int32(r.u32(ra + l.fieldOff("child order")))}
	r.each(blk, r.recOff(blk, ra), l, "components", func(_, ca int, cl *tagLayout) {
		t.Components = append(t.Components, CuiTemplateComponent{ID: r.u64(ca + cl.fieldOff("component id")),
			OriginalName: r.u32(ca + cl.fieldOff("original name")), Name: r.u32(ca + cl.fieldOff("name"))})
	})
	return t
}

// overlay reads one overlay: its components' values and its animations.
func (r *cuiReader) overlay(blk, ra int, l *tagLayout) CuiOverlay {
	o := CuiOverlay{Resolution: r.u32(ra + l.fieldOff("resolution")), Theme: r.u32(ra + l.fieldOff("theme"))}
	ro := r.recOff(blk, ra)
	r.each(blk, ro, l, "components", func(b, ca int, cl *tagLayout) {
		o.Components = append(o.Components, CuiComponentValues{ID: r.u64(ca + cl.fieldOff("component id")),
			Name: r.u32(ca + cl.fieldOff("name")), CuiProperties: r.properties(b, r.recOff(b, ca), cl)})
	})
	r.each(blk, ro, l, "animations", func(b, aa int, al *tagLayout) {
		o.Animations = append(o.Animations, r.animation(b, aa, al, ""))
	})
	return o
}

// properties reads the eight property lists of the record at recOff of block blk (layout l).
func (r *cuiReader) properties(blk, recOff int, l *tagLayout) CuiProperties {
	var p CuiProperties
	nr := func(a int, sl *tagLayout) (uint32, uint32) {
		return r.u32(a + sl.fieldOff("name")), r.u32(a + sl.fieldOff("resourceName"))
	}
	r.each(blk, recOff, l, "long properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.Longs = append(p.Longs, CuiLong{n, res, int32(r.u32(a + sl.fieldOff("value")))})
	})
	r.each(blk, recOff, l, "real properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.Reals = append(p.Reals, CuiReal{n, res, r.f32(a + sl.fieldOff("value"))})
	})
	r.each(blk, recOff, l, "string_id properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.StringIDs = append(p.StringIDs, CuiStringID{n, res, r.u32(a + sl.fieldOff("value"))})
	})
	r.each(blk, recOff, l, "component ptr properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.ComponentPtrs = append(p.ComponentPtrs, CuiComponentPtr{n, res, r.u64(a + sl.fieldOff("component id")), r.u32(a + sl.fieldOff("value"))})
	})
	r.each(blk, recOff, l, "tag reference properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.TagRefs = append(p.TagRefs, CuiTagRefProperty{n, res, r.ref(a + sl.fieldOff("value"))})
	})
	r.each(blk, recOff, l, "string properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		p.Strings = append(p.Strings, CuiString{n, res, r.text(a+sl.fieldOff("value"), 256)})
	})
	r.each(blk, recOff, l, "argb color properties", func(_, a int, sl *tagLayout) {
		n, res := nr(a, sl)
		v := a + sl.fieldOff("value")
		p.Colors = append(p.Colors, CuiColor{n, res, r.f32(v), r.f32(v + 4), r.f32(v + 8), r.f32(v + 12)})
	})
	r.each(blk, recOff, l, "event handlers", func(_, a int, sl *tagLayout) {
		p.Events = append(p.Events, CuiEvent{r.u32(a + sl.fieldOff("event")), r.u32(a + sl.fieldOff("filter")),
			r.u32(a + sl.fieldOff("name")), r.text(a+sl.fieldOff("action"), 256)})
	})
	return p
}

// animation reads an animation laid out from field `prefix` (empty, or "Animation." inside a
// visual state) of the record at absolute ra of block blk.
func (r *cuiReader) animation(blk, ra int, l *tagLayout, prefix string) CuiAnimation {
	a := CuiAnimation{Name: r.u32(ra + l.fieldOff(prefix+"name")), TimeBase: r.f32(ra + l.fieldOff(prefix+"time base offset")),
		TimeExponent: r.f32(ra + l.fieldOff(prefix+"time exponential offset")), Input: int(r.ti.tag[ra+l.fieldOff(prefix+"animation input")])}
	r.each(blk, r.recOff(blk, ra), l, prefix+"components", func(b, ca int, cl *tagLayout) {
		c := CuiAnimatedComponent{ID: r.u64(ca + cl.fieldOff("component id")), Name: r.u32(ca + cl.fieldOff("name")),
			TotalMilliseconds: int32(r.u32(ca + cl.fieldOff("total milliseconds")))}
		co := r.recOff(b, ca)
		c.Reals = r.animated(b, co, cl, "real properties", "real keyframes")
		c.Colors = r.animated(b, co, cl, "argb color properties", "argb color keyframes")
		c.StringIDs = r.animated(b, co, cl, "stringId properties", "stringId keyframes")
		a.Components = append(a.Components, c)
	})
	return a
}

// animated reads one animated property list and its keyframes.
func (r *cuiReader) animated(blk, recOff int, l *tagLayout, field, keys string) []CuiAnimatedProperty {
	var out []CuiAnimatedProperty
	r.each(blk, recOff, l, field, func(b, pa int, pl *tagLayout) {
		p := CuiAnimatedProperty{Name: r.u32(pa + pl.fieldOff("name")),
			Composition: int(binary.LittleEndian.Uint16(r.ti.tag[pa+pl.fieldOff("composition"):])),
			Ending:      int(r.ti.tag[pa+pl.fieldOff("ending type")]),
			Iterations:  int32(r.u32(pa + pl.fieldOff("iteration count"))), TotalMilliseconds: int32(r.u32(pa + pl.fieldOff("total milliseconds")))}
		r.each(b, r.recOff(b, pa), pl, keys, func(kb, ka int, kl *tagLayout) {
			k := CuiKeyframe{Duration: int32(r.u32(ka + kl.fieldOff("duration"))), Resource: r.u32(ka + kl.fieldOff("resourceName"))}
			switch keys {
			case "real keyframes":
				k.Real = r.f32(ka + kl.fieldOff("value"))
			case "argb color keyframes":
				c := ka + kl.fieldOff("color")
				k.Color = [4]float32{r.f32(c), r.f32(c + 4), r.f32(c + 8), r.f32(c + 12)}
			default:
				k.StringID = r.u32(ka + kl.fieldOff("stringId"))
			}
			if kl.hasField("transition function") {
				k.Transition = r.dataOf(kb)[r.recOff(kb, ka)+kl.fieldOff("transition function")]
			}
			p.Keys = append(p.Keys, k)
		})
		out = append(out, p)
	})
	return out
}

// binding reads a binding laid out from field `prefix` of the record at absolute ra of block blk.
func (r *cuiReader) binding(blk, ra int, l *tagLayout, prefix string) CuiBinding {
	o := func(n string) int { return ra + l.fieldOff(prefix+n) }
	b := CuiBinding{Flags: binary.LittleEndian.Uint16(r.ti.tag[o("flags"):]),
		Conversion: int(binary.LittleEndian.Uint16(r.ti.tag[o("conversion function"):])),
		SourceType: r.u32(o("source component typename")), SourceID: r.u64(o("source component id")),
		SourceName: r.u32(o("source component name")), SourceProperty: r.u32(o("source property name")),
		TargetID: r.u64(o("target component id")), TargetName: r.u32(o("target component name")),
		TargetProperty: r.u32(o("target property name"))}
	r.each(blk, r.recOff(blk, ra), l, prefix+"binding conversion long comparison", func(_, ca int, cl *tagLayout) {
		b.Comparisons = append(b.Comparisons, CuiComparison{Operator: int(r.ti.tag[ca+cl.fieldOff("comparison operator")]),
			Value: int32(r.u32(ca + cl.fieldOff("comparison value")))})
	})
	return b
}

// stateGroup reads a visual state group and its states.
func (r *cuiReader) stateGroup(blk, ra int, l *tagLayout) CuiStateGroup {
	g := CuiStateGroup{Name: r.u32(ra + l.fieldOff("name")), ID: r.u64(ra + l.fieldOff("visual state group id")),
		ContextID: r.u64(ra + l.fieldOff("context component id"))}
	r.each(blk, r.recOff(blk, ra), l, "visual states", func(b, sa int, sl *tagLayout) {
		g.States = append(g.States, CuiVisualState{ID: r.u64(sa + sl.fieldOff("visual state id")),
			Trigger: r.binding(b, sa, sl, "Trigger Binding."), Animation: r.animation(b, sa, sl, "Animation.")})
	})
	return g
}

// each calls fn on every record of the block field `field` of the record at byte recOff of block
// blk (owner layout l): fn gets the child block, the record's absolute offset and its layout. A
// block that does not fit sets r.err and is skipped.
func (r *cuiReader) each(blk, recOff int, l *tagLayout, field string, fn func(b, abs int, sl *tagLayout)) {
	sl := l.block(field)
	sub, n, err := childBlock(r.ti, blk, recOff+l.fieldOff(field), sl.Size)
	if err != nil {
		if r.err == nil {
			r.err = fmt.Errorf("%s.%s: %w", l.Name, field, err)
		}
		return
	}
	abs, _ := r.ti.blockAbs(sub)
	for i := range n {
		fn(sub, abs+i*sl.Size, sl)
	}
}

// recOff converts the absolute offset abs of a record of block blk to its offset in the block.
func (r *cuiReader) recOff(blk, abs int) int {
	a, _ := r.ti.blockAbs(blk)
	return abs - a
}

func (r *cuiReader) u32(o int) uint32  { return binary.LittleEndian.Uint32(r.ti.tag[o:]) }
func (r *cuiReader) u64(o int) uint64  { return binary.LittleEndian.Uint64(r.ti.tag[o:]) }
func (r *cuiReader) f32(o int) float32 { return math.Float32frombits(r.u32(o)) }

// ref reads a tag reference field.
func (r *cuiReader) ref(o int) CuiTagRef {
	e := readTagRef(r.ti.tag, o)
	return CuiTagRef{ID: e.ID, Group: e.Group}
}

// text reads a NUL-terminated string field of n bytes.
func (r *cuiReader) text(o, n int) string {
	b := r.ti.tag[o : o+n]
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return string(b)
}

// block returns the layout of the block field `name` of l; it panics when l has none (a mistake
// in the transcription, caught by the first read).
func (l *tagLayout) block(name string) *tagLayout {
	for _, f := range l.Fields {
		if f.Name == name && f.Kind == kindBlock {
			return f.Block
		}
	}
	panic(fmt.Sprintf("layout %s has no block %q", l.Name, name))
}

// hasField reports whether l has a field named `name`.
func (l *tagLayout) hasField(name string) bool {
	for _, f := range l.Fields {
		if f.Name == name {
			return true
		}
	}
	return false
}
