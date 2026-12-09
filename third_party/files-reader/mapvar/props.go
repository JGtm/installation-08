package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library 15758dab
// (mapextractor/internal/filesreader/mapvar/props.go); Value is rendered with %v instead of the
// Library's FormatValue, which this fork does not carry.
//
// props.go reads root[11] whole: every per-object Forge kit script property override a map
// variant stores (pad_overrides.go reads only its Spawn Time and grenade keys).
//
// root[11] is a BT_MAP keyed by the object's index in root[3], one entry per object whose kit
// script properties differ from the script's defaults. Its value is a struct of up to four
// sub-maps (fields 0..3), each a BT_MAP<StringID, value>. CONFIRMED by the Library 2026-12-06: the
// keys are the kit script's own property names hashed as StringIDs (murmur3 of the lowercase
// name), and an enum value is the StringID of "<property>_<choice>". Which sub-map holds which
// value type is INFERRED from the values seen (1: numbers, 2: strings/enums as StringIDs, 0:
// booleans).

import (
	"fmt"
	"sort"
)

// PropSetting is one overridden kit script property of one object.
type PropSetting struct {
	// Sub is the sub-map (field 0..3 of the override struct) the setting sits in.
	Sub uint16 `json:"sub"`
	// Key is the property name's StringID.
	Key uint32 `json:"key"`
	// Value is the stored value, rendered.
	Value string `json:"value"`
	// Hash is the value as a StringID when it is a 32-bit id (an enum or string property).
	Hash uint32 `json:"hash,omitempty"`
	// Number is the value when it is a float or a small integer.
	Number *float64 `json:"number,omitempty"`
}

// PropertyOverrides decodes `buf` and returns root[11] per object index, each object's settings
// in (sub, key) order. nil when the variant overrides nothing.
func PropertyOverrides(buf []byte) (map[int][]PropSetting, error) {
	root, err := DecodeRoot(buf)
	if err != nil {
		return nil, fmt.Errorf("mapvar: %w", err)
	}
	return PropertyOverridesOf(root), nil
}

// PropertyOverridesOf is PropertyOverrides on an already decoded root.
func PropertyOverridesOf(root Value) map[int][]PropSetting {
	overrides, ok := root.Field(rootFieldPropertyOverrides)
	if !ok || len(overrides.Pairs) == 0 {
		return nil
	}
	out := map[int][]PropSetting{}
	for _, pair := range overrides.Pairs {
		idx := int(pair.Key.Uint)
		if pair.Key.Uint == 0 && pair.Key.Int != 0 {
			idx = int(pair.Key.Int)
		}
		var list []PropSetting
		for sub, m := range pair.Val.Fields {
			for _, kv := range m.Pairs {
				list = append(list, propSetting(sub, kv.Key, kv.Val))
			}
		}
		sort.Slice(list, func(a, b int) bool {
			if list[a].Sub != list[b].Sub {
				return list[a].Sub < list[b].Sub
			}
			return list[a].Key < list[b].Key
		})
		out[idx] = list
	}
	return out
}

func propSetting(sub uint16, key, val Value) PropSetting {
	k := uint32(key.Uint)
	if key.Uint == 0 && key.Int != 0 {
		k = uint32(key.Int)
	}
	s := PropSetting{Sub: sub, Key: k}
	// A single-field wrapper struct ({0: v}) is unwrapped one level, as the Library's census does.
	inner := val
	if val.Fields != nil && len(val.Fields) == 1 {
		if v, ok := val.Fields[0]; ok {
			inner = v
		}
	}
	switch {
	case inner.Type == btFloat || inner.Type == btDouble:
		f := inner.Float
		s.Number = &f
		s.Value = fmt.Sprintf("%g", f)
	case inner.Uint > 1<<20:
		s.Hash = uint32(inner.Uint)
	case inner.Int > 1<<20 || inner.Int < -(1<<20):
		s.Hash = uint32(inner.Int)
	case inner.Uint != 0:
		f := float64(inner.Uint)
		s.Number = &f
	case inner.Int != 0:
		f := float64(inner.Int)
		s.Number = &f
	}
	switch {
	case s.Hash != 0:
		s.Value = fmt.Sprintf("%08x", s.Hash)
	case s.Number != nil && s.Value == "":
		s.Value = fmt.Sprintf("%g", *s.Number)
	case s.Value == "":
		s.Value = "0"
	}
	return s
}
