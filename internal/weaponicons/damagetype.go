// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// damagetype.go — a `weap` tag's damage type (0 None, 1 Kinetic, 2 Plasma, 3 Hard light,
// 4 Shock, 5 Power, 6 Melee/Fist): the pickup prompt's glyph frame index into the
// damage-type glyph atlases (hudicon.go's writeDamageGlyphs) and its color.
//
// THE THREE CASES AND THEIR PRECEDENCE (infinite-library docs/research/hud-pickup-
// prompt.md, 2026-11-27 addendum, part B.2, confirmed across all 192 installed `weap`
// tags): a weapon's damage type lives in exactly one of three places, resolved in this
// order:
//
//  1. UI display info[0]+0x54 ("damage sprite index", i32): the override used by
//     turret/carryable objects that have neither a magazine nor an age-based refill
//     (15 tags: turrets, Skull, Ball, Bomb, Sandwich...). Read through the same
//     content-identified UI block weapui.go already locates (findUIBlock).
//  2. magazines[0]+0x10 ("ammo refill type", u16): magazine-fed weapons (68 tags). Read
//     through the magazines block layout attachments.go already locates
//     (loadMagazineLayout, the same one ReadMagazineSize uses).
//  3. root+0x0b74 ("age-based ammo refill type", u16): weapons with no magazine, battery-
//     based (17 tags: Plasma Pistol, Energy Sword, Gravity Hammer...).
//
// CASE 3 IS A LIVE ABSOLUTE ROOT OFFSET, NOT A REFERENCE-LAYOUT ONE (unlike
// weaplayout.go's weapRootBlockFields, worked out from an older community description and
// requiring the run-matching shift aimassist.go/attachments.go do). The addendum measured
// root+0x0b74 directly against the currently installed build, and this package's own
// probe confirms it needs no shift: on the installed Plasma Pistol (000041b7), root+2932
// (no adjustment) reads 2 (Plasma) directly, while the run-matching shift that would apply
// near that offset is NOT uniform there — a field was inserted inside the very reference
// stretch (2928..2956) that brackets it, between this pass's own probe of the installed
// UI display info block (live field offset 3168, reference 3104, shift +64 — consistent
// with the magazine block layout's own shift) and the melee/aim-assist stretch ending at
// 2712 (shift +56 there). Reading root+0x0b74 as already-live avoids that broken stretch
// entirely, and matches the doc's own method (Z15 schema checks against the live build,
// not this package's older reference table).
package weaponicons

import (
	"encoding/binary"
	"fmt"
)

// Damage type values, as the game's own ammo-refill-type / damage-sprite-index enum reads
// them, and as the pickup prompt's glyph atlases (195169f5, 0afb6816) index them.
const (
	DamageNone      = 0
	DamageKinetic   = 1
	DamagePlasma    = 2
	DamageHardlight = 3
	DamageShock     = 4
	DamagePower     = 5
	DamageMelee     = 6
)

// uiDamageSpriteOffset: the UI display info block (weapui.go's findUIBlock), offset of
// "damage sprite index" (i32) — case 1 above.
const uiDamageSpriteOffset = 0x54

// magAmmoRefillOffset: the magazines[0] element (attachments.go's loadMagazineLayout),
// offset of "ammo refill type" (u16) — case 2 above.
const magAmmoRefillOffset = 0x10

// ageRefillRootOffset: the `weap` root, LIVE absolute offset of "age-based ammo refill
// type" (u16) — case 3 above (see the file header: this one is not a reference-layout
// offset needing a shift).
const ageRefillRootOffset = 2932 // 0x0b74

// ReadDamageType reads the damage type (0-6) of one `weap` tag (its decompressed bytes),
// resolving the three cases in the doc's own precedence order: the UI display info
// override first (non-zero only), then the magazine's ammo refill type (non-zero only,
// and only when the weapon has a magazine), then the root's age-based ammo refill type
// (returned as is, including 0 = None — it is the field every magazine-less, battery-based
// weapon declares its damage type in, so 0 there is a real "None", not an absent field).
func ReadDamageType(tag []byte) (int, error) {
	wt, err := openWeapTag(tag)
	if err != nil {
		return 0, err
	}
	root, err := wt.rootBlock()
	if err != nil {
		return 0, err
	}
	rootAbs, rootSize := wt.blockAbs(root)
	if rootAbs < 0 {
		return 0, fmt.Errorf("damage type: root block out of bounds")
	}

	// Case 1: UI display info override.
	offSprite, _, _ := uiBlockOffsets()
	if abs, size, _, found := findUIBlock(wt, tag, offSprite); found && uiDamageSpriteOffset+4 <= size {
		if v := int(int32(binary.LittleEndian.Uint32(tag[abs+uiDamageSpriteOffset:]))); v != 0 {
			return v, nil
		}
	}

	// Case 2: magazine-fed weapon.
	if l, err := loadMagazineLayout(); err == nil {
		if abs, size, err := l.firstRecord(tag); err == nil && abs >= 0 && magAmmoRefillOffset+2 <= size {
			if v := int(binary.LittleEndian.Uint16(tag[abs+magAmmoRefillOffset:])); v != 0 {
				return v, nil
			}
		}
	}

	// Case 3: age/battery-based weapon (root scalar, no magazine, no override). Live
	// absolute offset (see the file header) — no shift applied.
	o := rootAbs + ageRefillRootOffset
	if o+2 > rootAbs+rootSize {
		return 0, fmt.Errorf("damage type: age-based field out of root block")
	}
	return int(binary.LittleEndian.Uint16(tag[o:])), nil
}
