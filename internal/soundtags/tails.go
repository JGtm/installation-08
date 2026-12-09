// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package soundtags

import "encoding/binary"

// SOUND TAILS. A `snd!` (or `lsnd`) tag's "Sound Tails" field (+0x94) is a tag reference to a
// `stai` tag; a `stai` body is ten back-to-back 28-byte sound references, index 0..9. The engine
// starts the entry of LISTENER 0's environment (the zone's `snde` +0x18 "weapon environment"
// enum, no remap) in the same update that starts the parent sound, at the parent's emitter, with
// no delay, distance gate, volume or RTPC of its own (the Library's
// docs/research/sound-play-path.md, CONFIRMED from the exe except the emitter, INFERRED strong).
// One reader for every caller: the blasts (internal/eventsounds) and the weapon shots
// (internal/footstepsounds).

const (
	// SoundTailsOff is the snd!/lsnd "Sound Tails" tag reference.
	SoundTailsOff = 0x94
	// StaiBodyOff is the first of a stai's ten references.
	StaiBodyOff = 0x10
	// StaiEntries is how many entries a stai carries (one per weapon environment value).
	StaiEntries = 10
	// TagRefSize is a tag reference's size: type info (8), global id (+8), asset id (+12, 8
	// bytes), group (+20, the fourcc as a little-endian u32 of its big-endian bytes), local
	// handle (+24).
	TagRefSize  = 28
	refIDOff    = 8
	refGroupOff = 20
	// GroupStai, GroupSnd and GroupLsnd are the groups a tail reference may carry.
	GroupStai = 0x73746169 // 'stai'
	GroupSnd  = 0x736e6421 // 'snd!'
	GroupLsnd = 0x6c736e64 // 'lsnd'
)

// tagRefOf reads the tag reference at off: its global id and group.
func tagRefOf(data []byte, off int) (id, group uint32, ok bool) {
	if off < 0 || len(data) < off+TagRefSize {
		return 0, 0, false
	}
	id = binary.LittleEndian.Uint32(data[off+refIDOff:])
	group = binary.LittleEndian.Uint32(data[off+refGroupOff:])
	return id, group, id != 0 && id != 0xffffffff
}

// SoundTails reads a snd! or lsnd tag's Sound Tails reference (0 when it names none).
func SoundTails(sndData []byte) uint32 {
	id, g, ok := tagRefOf(sndData, SoundTailsOff)
	if !ok || g != GroupStai {
		return 0
	}
	return id
}

// StaiSounds reads a stai tag's ten one-shot (snd!) references by index (0 for an empty entry or
// one that names a looping lsnd: StaiEntryGroups tells them apart).
func StaiSounds(staiData []byte) [StaiEntries]uint32 {
	var out [StaiEntries]uint32
	for k := range out {
		if id, g, ok := tagRefOf(staiData, StaiBodyOff+k*TagRefSize); ok && g == GroupSnd {
			out[k] = id
		}
	}
	return out
}

// StaiLoops reports whether any entry of a stai names a looping sound (lsnd). The engine starts
// such an entry with the looping start (`0x1404cb0cc`), held for the parent's life: the automatic
// weapons' fire lsnd tails are (MA40 5a2b4a0e -> stai e2b02758 -> lsnd bb352ae3, a "loop forever
// continuous" container stopped by its Stop event).
func StaiLoops(staiData []byte) bool {
	for k := 0; k < StaiEntries; k++ {
		if _, g, ok := tagRefOf(staiData, StaiBodyOff+k*TagRefSize); ok && g == GroupLsnd {
			return true
		}
	}
	return false
}
