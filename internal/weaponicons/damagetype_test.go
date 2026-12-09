// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"encoding/binary"
	"testing"
)

// damageFixture builds a synthetic `weap` tag exercising ReadDamageType's three cases and
// their precedence. All root block fields sit at their reference-layout offsets (no shift):
// the run-matching itself (aimassist.go's runShift, attachments.go's blockLayout.shift) has
// its own tests; this fixture is about the three cases' field offsets and precedence order.
type damageFixture struct {
	withUI     bool
	uiOverride int32
	withMag    bool
	magRefill  uint16
	ageRefill  uint16
}

func (f damageFixture) build(t *testing.T) []byte {
	t.Helper()
	blocks := weapRootBlockFields
	const uiLen = 116
	const magLen = 20

	nBlocks := 1 // block 0: the root
	uiBlkIdx, magBlkIdx := -1, -1
	if f.withUI {
		uiBlkIdx = nBlocks
		nBlocks++
	}
	if f.withMag {
		magBlkIdx = nBlocks
		nBlocks++
	}
	structs := 1 + len(blocks) // struct 0: MainStruct; one TagBlock per root block field

	blockTab := 0x50
	structTab := blockTab + nBlocks*0x10
	header := structTab + structs*0x20
	const rootLen = 4500

	total := header + rootLen
	uiOff, magOff := -1, -1
	if f.withUI {
		uiOff = total
		total += uiLen
	}
	if f.withMag {
		magOff = total
		total += magLen
	}

	b := make([]byte, total)
	le := binary.LittleEndian
	le.PutUint32(b[0:], 0x68736375) // 'ucsh'
	le.PutUint32(b[0x1c:], uint32(nBlocks))
	le.PutUint32(b[0x20:], uint32(structs))
	le.PutUint32(b[0x38:], uint32(header))

	// Block table: entry 0 is the root, right after the header, relative (flag=1).
	le.PutUint32(b[blockTab:], uint32(rootLen))
	le.PutUint16(b[blockTab+6:], 1)
	if f.withUI {
		e := blockTab + uiBlkIdx*0x10
		le.PutUint32(b[e:], uiLen)
		le.PutUint64(b[e+8:], uint64(uiOff)) // flag 0: absolute
	}
	if f.withMag {
		e := blockTab + magBlkIdx*0x10
		le.PutUint32(b[e:], magLen)
		le.PutUint64(b[e+8:], uint64(magOff))
	}

	// Struct table: struct 0 left all zero (MainStruct, type 0, target block 0 = root).
	// Structs 1..len(blocks): one TagBlock per root block field (parent left zero = root).
	for i, off := range blocks {
		e := structTab + (i+1)*0x20
		le.PutUint16(b[e+0x10:], 1) // TagBlock
		target := uint32(0xFFFFFFFF)
		if f.withUI && off == weapBlocks[pathUIDisplayInfo].field {
			target = uint32(uiBlkIdx)
		}
		if f.withMag && off == weapBlocks[pathMagazines].field {
			target = uint32(magBlkIdx)
		}
		le.PutUint32(b[e+0x14:], target)
		le.PutUint32(b[e+0x1C:], uint32(off))
	}

	if f.withUI {
		offSprite, _, _ := uiBlockOffsets()
		le.PutUint32(b[uiOff+offSprite+8:], 0xbc17adf1) // the UI block's own "sprite" atlas ref
		le.PutUint32(b[uiOff+uiDamageSpriteOffset:], uint32(f.uiOverride))
	}
	if f.withMag {
		le.PutUint16(b[magOff+magAmmoRefillOffset:], f.magRefill)
	}
	le.PutUint16(b[header+ageRefillRootOffset:], f.ageRefill)
	return b
}

// TestReadDamageTypeUIOverride — case 1 (turret/carryable objects): the UI display info
// block's damage sprite index, when non-zero, wins over a magazine or an age-based field
// that are also present.
func TestReadDamageTypeUIOverride(t *testing.T) {
	f := damageFixture{
		withUI: true, uiOverride: DamageMelee,
		withMag: true, magRefill: DamageKinetic,
		ageRefill: DamagePlasma,
	}
	got, err := ReadDamageType(f.build(t))
	if err != nil {
		t.Fatal(err)
	}
	if got != DamageMelee {
		t.Fatalf("got %d, want %d (the UI override, over a present magazine and age field)", got, DamageMelee)
	}
}

// TestReadDamageTypeMagazine — case 2 (magazine-fed weapons): the magazine's ammo refill
// type, when the UI override is absent or zero, and non-zero itself.
func TestReadDamageTypeMagazine(t *testing.T) {
	for _, f := range []damageFixture{
		{withMag: true, magRefill: DamageShock, ageRefill: DamagePower},                     // no UI block at all
		{withUI: true, uiOverride: 0, withMag: true, magRefill: DamageShock, ageRefill: DamagePower}, // UI block present, override 0
	} {
		got, err := ReadDamageType(f.build(t))
		if err != nil {
			t.Fatal(err)
		}
		if got != DamageShock {
			t.Fatalf("%+v: got %d, want %d (the magazine's refill type)", f, got, DamageShock)
		}
	}
}

// TestReadDamageTypeAgeBased — case 3 (age/battery-based weapons, no magazine): the root's
// age-based ammo refill type, including 0 (None), when neither a UI override nor a
// magazine resolves.
func TestReadDamageTypeAgeBased(t *testing.T) {
	for _, f := range []damageFixture{
		{ageRefill: DamagePlasma},                                  // no UI block, no magazine
		{withMag: true, magRefill: 0, ageRefill: DamageHardlight},  // magazine present but refill 0
		{ageRefill: DamageNone},                                    // a real "None", not an absent field
	} {
		got, err := ReadDamageType(f.build(t))
		if err != nil {
			t.Fatal(err)
		}
		if got != int(f.ageRefill) {
			t.Fatalf("%+v: got %d, want %d (the age-based field)", f, got, f.ageRefill)
		}
	}
}
