// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package soundtags

import (
	"encoding/binary"
	"testing"
)

func putTailRef(b []byte, off int, id, group uint32) {
	binary.LittleEndian.PutUint32(b[off+refIDOff:], id)
	binary.LittleEndian.PutUint32(b[off+refGroupOff:], group)
}

// TestStaiOneShotAndLoopingEntries: the Bandit's fire snd! 781c84c6 names stai 1796339e (snd!
// entries); the MA40's fire lsnd names stai e2b02758, whose entries are lsnd: StaiSounds reads
// none of them and StaiLoops says so.
func TestStaiOneShotAndLoopingEntries(t *testing.T) {
	fire := make([]byte, 0x100)
	putTailRef(fire, SoundTailsOff, 0x1796339e, GroupStai)
	if got := SoundTails(fire); got != 0x1796339e {
		t.Fatalf("SoundTails = %08x", got)
	}
	bandit := [StaiEntries]uint32{0x048492f2, 0xbb4128bd, 0x59da157b, 0x59da157b, 0x7cbfe6de, 0x048492f2, 0x048492f2, 0x048492f2, 0x9ca9c9c7, 0x048492f2}
	stai := make([]byte, StaiBodyOff+StaiEntries*TagRefSize)
	for k, id := range bandit {
		putTailRef(stai, StaiBodyOff+k*TagRefSize, id, GroupSnd)
	}
	if got := StaiSounds(stai); got != bandit || StaiLoops(stai) {
		t.Fatalf("bandit stai = %08x loops %v", got, StaiLoops(stai))
	}
	for k := range bandit {
		putTailRef(stai, StaiBodyOff+k*TagRefSize, 0xbb352ae3, GroupLsnd)
	}
	if got := StaiSounds(stai); got != ([StaiEntries]uint32{}) || !StaiLoops(stai) {
		t.Fatalf("looping stai = %08x loops %v", got, StaiLoops(stai))
	}
}
