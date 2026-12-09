// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. Pins the FXProperties read (fx.go).

import "testing"

// TestReadFXProperties: Solitude's lift column (object 2255) stores {0:2 3:1 4:55 5:1 6:85}; an
// object without #8.25 reads nil, and an absent .7 is the default size scale 1.
func TestReadFXProperties(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{25: {Type: btList, Items: []Value{v(map[uint16]Value{
		0: {Int: 2}, 3: {Int: 1}, 4: {Int: 55}, 5: {Int: 1}, 6: {Int: 85}})}}}))
	fx := o.FX
	want := FXProperties{NumColorOverrides: 2, EffectSizeScale: 1, ColorOverrides: [2]FXColorOverride{
		{PaletteType: 1, Index: 55, Set: true}, {PaletteType: 1, Index: 85, Set: true}}}
	if fx == nil || *fx != want {
		t.Fatalf("lift column: %+v, want %+v", fx, want)
	}
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{}))
	if o.FX != nil {
		t.Fatalf("no #8.25: %+v", o.FX)
	}
}
