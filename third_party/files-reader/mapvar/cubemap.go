// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. The Forge "Reflection Volume" objects
// (the game's CubemapVolumeProperties, i343.NetProtocol.MapVariant, exe 0x143745f88). The game
// client renders a Forge map's reflection cubes at load from these objects (cubemap.blob is never
// published: Library forge-cubemap-blob.md round 2), so the viewer captures its cubes here.
//
// CONFIRMED against Jordan's Forge panel on Solitude (match eb7f2f94, 8 volumes, all panel
// values listed in cubemap_test.go):
//   - type 43333489 is "Reflection Volume"; every one carries bag field #8.28 and no other type
//     does (census over 70 stored variants: 307 objects, all type 43333489);
//   - the position is the object's #3 (world units; Forge's panel shows world x 10);
//   - the size is the generic shape bag #8.0[0].0[0] (shape.go): #5 and #6 the FULL X and Y sizes,
//     #7 + #8 the height (up and down from the position), 16.16 fixed point (panel / 10 =
//     raw / 65536 on all 24 values); the shape family is 3 (box: the panel's "Prism").
//
// The #8.28[0] property record itself: on Solitude every volume shows the panel defaults
// (Active on, Prism, Blend Distance 5, Parallax on, Intensity Scale 1, Blend On Top off) and its
// record is {3: {}} alone, so Bond omits every default. Field #3 is a struct present on every
// volume of the census with float members (a vec3, INFERRED the Cubemap Origin offset). The other
// ids seen in the census, #0 float 0.2..9.6, #2 enum, #4 float 0.1..1.5, #6 bool, are INFERRED
// blend distance, volume type, intensity scale and one of the three flags; nothing here confirms
// which is which (a variant with a non-default panel value would). They are kept raw.

// TypeIDReflectionVolume is the Forge object type of a "Reflection Volume" (CONFIRMED, Solitude).
const TypeIDReflectionVolume int32 = 43333489

// ReflectionVolume defaults, from the Forge panel of a freshly placed volume (CONFIRMED on
// Solitude's 8 volumes, all of which show them and store none of them).
const (
	ReflectionVolumeDefaultBlendDistance  = 5.0
	ReflectionVolumeDefaultIntensityScale = 1.0
)

// ReflectionVolume is one placed reflection volume's CubemapVolumeProperties record (#8.28[0]).
type ReflectionVolume struct {
	// OriginOffset is #3 (INFERRED the Cubemap Origin, relative to the object); zero when absent.
	OriginOffset Vec3
	// BlendDistance is #0 (INFERRED), the panel default 5 when absent, in the panel's units
	// (INFERRED world x 10 like its positions: 5 = 0.5 world units; himap forge_reflections.go).
	BlendDistance float64
	// IntensityScale is #4 (INFERRED), the panel default 1 when absent.
	IntensityScale float64
	// Raw keeps the unassigned fields: #2 (an enum, INFERRED the volume type, 0 when absent) and
	// #6 (a bool, INFERRED one of active, parallax and blend on top; false when absent).
	RawType  int64
	RawFlag6 bool
}

// readReflectionVolume reads #8.28[0]; nil when the object carries none.
func readReflectionVolume(bag Value) *ReflectionVolume {
	lst, ok := bag.Field(28)
	if !ok || len(lst.Items) == 0 {
		return nil
	}
	rec := lst.Items[0]
	rv := &ReflectionVolume{
		OriginOffset:   readVec(rec, 3),
		BlendDistance:  ReflectionVolumeDefaultBlendDistance,
		IntensityScale: ReflectionVolumeDefaultIntensityScale,
	}
	if f, ok := rec.Field(0); ok {
		rv.BlendDistance = f.Float
	}
	if f, ok := rec.Field(4); ok {
		rv.IntensityScale = f.Float
	}
	if f, ok := rec.Field(2); ok {
		rv.RawType = f.Int
	}
	if f, ok := rec.Field(6); ok {
		rv.RawFlag6 = f.Uint != 0 || f.Int != 0
	}
	return rv
}
