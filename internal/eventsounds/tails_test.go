// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package eventsounds

import (
	"encoding/binary"
	"testing"
)

// putRef writes a 28-byte tag reference (global id at +8, group at +20) at off.
func putRef(b []byte, off int, id, group uint32) {
	binary.LittleEndian.PutUint32(b[off+refIDOff:], id)
	binary.LittleEndian.PutUint32(b[off+refGroupOff:], group)
}

// TestSoundTailsReadsTheStaiReferences: a snd!'s +0x94 stai reference and a stai's ten snd!
// references by index, laid out as the Frag's (snd! 22480118 -> stai 70b4f1dd); a reference of
// another group reads as none.
func TestSoundTailsReadsTheStaiReferences(t *testing.T) {
	snd := make([]byte, 0x100)
	putRef(snd, soundTailsOff, 0x70b4f1dd, groupStai)
	if got := soundTails(snd); got != 0x70b4f1dd {
		t.Fatalf("soundTails = %08x", got)
	}
	putRef(snd, soundTailsOff, 0x70b4f1dd, groupSnd)
	if got := soundTails(snd); got != 0 {
		t.Fatalf("soundTails of a snd! reference = %08x, want 0", got)
	}
	want := [staiEntries]uint32{0x6b30b78c, 0xa82e5d3b, 0x4e87a087, 0x4e87a087, 0xc3c1734c, 0x6b30b78c, 0x6b30b78c, 0x6b30b78c, 0xaa04e331, 0x6b30b78c}
	stai := make([]byte, staiBodyOff+staiEntries*tagRefSize)
	for k, id := range want {
		putRef(stai, staiBodyOff+k*tagRefSize, id, groupSnd)
	}
	if got := staiSounds(stai); got != want {
		t.Fatalf("staiSounds = %08x", got)
	}
	if got := staiSounds(stai[:staiBodyOff+5*tagRefSize]); got[4] != 0xc3c1734c || got[5] != 0 {
		t.Fatalf("short stai = %08x", got)
	}
}
