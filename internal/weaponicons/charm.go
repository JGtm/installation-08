// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// charm.go — the object a weapon charm hangs on the weapon.
//
// A charm is one `ocad` attachment of the shared charm list (ocgd root +0x9c, 305 of them; the
// Library's library.WeaponCharms). The player's charm file (GameCMS Inventory/Weapon/Charms,
// haloapi.DecodeWeaponCharm) names it by its TagId. Layout (infinite-library docs/SOLVED.md
// "Weapon customization", CONFIRMED there by TestCensusWeaponCharms over all 305): `ocad` root
// +0x10, 56-byte entries { object reference +0 (a `bloc`, GlobalID +8), its variant +0x1c, a block
// +0x20 of 40-byte marker records { marker StringID +0, scale +0x1c } }. Every charm entry poses
// its `bloc` at the weapon marker "charm" (CharmMarker), which all 24 weapon render models carry.

package weaponicons

import (
	"encoding/binary"
	"fmt"
)

// CharmMarker is the weapon render model marker a charm hangs from: "charm", StringID c64d3300.
const CharmMarker uint32 = 0xc64d3300

const (
	ocadOffEntries   = 0x10
	ocadEntryStride  = 56
	ocadEntryVariant = 0x1c
)

// CharmObject is what a charm's first `ocad` entry poses: the `bloc` object and its variant
// (StringID; 0: the object's default).
type CharmObject struct {
	Bloc    uint32
	Variant uint32
}

// ReadCharmObject reads the object a charm's `ocad` (raw tag bytes) poses from its first entry.
func ReadCharmObject(raw []byte) (CharmObject, error) {
	t, err := openSightTag(raw)
	if err != nil {
		return CharmObject{}, fmt.Errorf("ocad: %w", err)
	}
	recs, err := t.rootRecords(ocadOffEntries, ocadEntryStride)
	if err != nil {
		return CharmObject{}, fmt.Errorf("ocad entries: %w", err)
	}
	for _, r := range recs {
		id, err := refOfGroup(t.tag, r, "bloc")
		if err != nil || id == 0 {
			continue
		}
		return CharmObject{Bloc: id, Variant: binary.LittleEndian.Uint32(t.tag[r+ocadEntryVariant:])}, nil
	}
	return CharmObject{}, fmt.Errorf("ocad: no entry names a bloc (%d entries)", len(recs))
}
