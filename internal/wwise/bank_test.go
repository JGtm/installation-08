// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"encoding/hex"
	"reflect"
	"testing"
)

func TestEventMediaGains(t *testing.T) {
	decode := func(s string) []byte {
		b, err := hex.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	sound := HircObject{Type: HircSound, ID: 0x1d0b5ebb, Body: decode("01000400024dbdf7152614000008000000000000007c87dc050002003a000080c000000000")}
	mixer := HircObject{Type: HircActorMix, ID: 0x05dc877c, Body: decode("00000000000000493e6c1a00010000000040")}
	root := HircObject{Type: HircActorMix, ID: 0x1a6c3e49, Body: decode("000000542324ea0000000000020007000070c10000c842")}
	live := HircObject{Type: HircActorMix, ID: 0x051d4bd5, Body: decode("00000000000000493e6c1a000100000010c1")}
	if parent, gain, ok := nodeParams(live); !ok || parent != root.ID || gain != -9 {
		t.Fatalf("live mixer: %x %v %v", parent, gain, ok)
	}
	fx := HircObject{Type: HircLayer, Body: append([]byte{0, 1, 0, 0, 1, 2, 3, 4, 0, 0}, mixer.Body[2:]...)}
	if parent, gain, ok := nodeParams(fx); !ok || parent != root.ID || gain != 2 {
		t.Fatalf("fx: %x %v %v", parent, gain, ok)
	}
	for i := 0; i < len(sound.Body); i++ {
		if _, _, ok := nodeParams(HircObject{Type: HircSound, Body: sound.Body[:i]}); ok {
			t.Fatalf("accepted truncated sound at %d", i)
		}
	}
	bk := &Bank{Objects: map[uint32]HircObject{
		100:      {Type: HircEvent, ID: 100, Body: append([]byte{1}, le32(nil, 200)...)},
		200:      {Type: HircAction, ID: 200, Body: le32(binary.LittleEndian.AppendUint16(nil, 0x0403), sound.ID)},
		sound.ID: sound,
	}}
	bk.LinkObjects(map[uint32]HircObject{mixer.ID: mixer, root.ID: root})
	if got := bk.EventMediaGains(100)[0x15f7bd4d]; got != -17 {
		t.Fatalf("gain = %v, want -17", got)
	}
	root.Body = decode("000000000000007c87dc05000100000070c1")
	bk.LinkObjects(map[uint32]HircObject{root.ID: root})
	if got := bk.EventMediaGains(100)[0x15f7bd4d]; got != -17 {
		t.Fatalf("cycle gain = %v", got)
	}
}

// hircObject encodes one HIRC object: type, size, id, body.
func hircObject(typ byte, id uint32, body []byte) []byte {
	b := []byte{typ}
	b = le32(b, uint32(4+len(body)), id)
	return append(b, body...)
}

// soundBody is a Sound's body: plugin id, stream type, source id, then filler.
func soundBody(source uint32) []byte {
	b := le32(nil, 0x00040001)
	b = append(b, 2)
	return append(le32(b, source), 0, 0, 0, 0)
}

// testBank builds a v135 bank: event 100 -> play action 200 -> random container 300 holding
// sounds 401 (media 9001) and 402 (media 9002); event 101 -> a non-sound action, a 0x02 stop
// (no media); and one embedded media 9003.
func testBank() []byte {
	play := binary.LittleEndian.AppendUint16(nil, 0x0403)
	play = le32(play, 300)
	stop := binary.LittleEndian.AppendUint16(nil, 0x0203)
	stop = le32(stop, 300)
	container := append([]byte{0, 1, 2, 3}, le32(nil, 2, 401, 402)...)
	objects := [][]byte{
		hircObject(HircSound, 401, soundBody(9001)),
		hircObject(HircSound, 402, soundBody(9002)),
		hircObject(HircRandomSeq, 300, container),
		hircObject(HircAction, 200, play),
		hircObject(HircAction, 201, stop),
		hircObject(HircEvent, 100, append([]byte{1}, le32(nil, 200)...)),
		hircObject(HircEvent, 101, append([]byte{1}, le32(nil, 201)...)),
	}
	hirc := le32(nil, uint32(len(objects)))
	for _, o := range objects {
		hirc = append(hirc, o...)
	}
	chunk := func(magic string, body []byte) []byte {
		return append(le32([]byte(magic), uint32(len(body))), body...)
	}
	b := chunk("BKHD", le32(nil, 135, ID("sb_test_bank")))
	b = append(b, chunk("DIDX", le32(nil, 9003, 0, 3))...)
	b = append(b, chunk("DATA", []byte("xyz"))...)
	return append(b, chunk("HIRC", hirc)...)
}

func TestParseBankFollowsEventsToMedia(t *testing.T) {
	wrapped := append([]byte("tag header bytes"), testBank()...)
	at := IndexBKHD(wrapped)
	if at != 16 {
		t.Fatalf("BKHD at %d", at)
	}
	bk, err := ParseBank(wrapped[at:])
	if err != nil {
		t.Fatal(err)
	}
	if bk.Version != 135 || bk.ID != ID("sb_test_bank") || len(bk.Objects) != 7 {
		t.Fatalf("bank: version %d id %08x objects %d", bk.Version, bk.ID, len(bk.Objects))
	}
	if got := bk.EventMedia(100); !reflect.DeepEqual(got, []uint32{9001, 9002}) {
		t.Fatalf("event 100 plays %v", got)
	}
	if got := bk.EventMedia(101); len(got) != 0 {
		t.Fatalf("a stop action plays %v", got)
	}
	if got := bk.EventMedia(401); got != nil {
		t.Fatalf("a sound read as an event: %v", got)
	}
	if got := bk.EventTargetTypes(100); !reflect.DeepEqual(got, []byte{HircRandomSeq}) {
		t.Fatalf("event 100 targets %v", got)
	}
	if got := bk.EventTargetTypes(401); got != nil {
		t.Fatalf("a sound read as an event: %v", got)
	}
	if string(bk.Embedded[9003]) != "xyz" {
		t.Fatalf("embedded media: %q", bk.Embedded[9003])
	}
}

// buildBank assembles a v135 bank from its HIRC objects (no embedded media).
func buildBank(id uint32, objects [][]byte) []byte {
	hirc := le32(nil, uint32(len(objects)))
	for _, o := range objects {
		hirc = append(hirc, o...)
	}
	chunk := func(magic string, body []byte) []byte {
		return append(le32([]byte(magic), uint32(len(body))), body...)
	}
	b := chunk("BKHD", le32(nil, 135, id))
	return append(b, chunk("HIRC", hirc)...)
}

// TestEventFollowsSoundActionContainerAcrossBanks is the slide_outof shape: an event whose
// sound action targets a random sequence container that lives in a sibling bank, one bank per
// take. The container is resolved only after the sibling's objects are linked into the event's
// bank; both the 0x01 variant and the 0x04 Play action reach the same media.
func TestEventFollowsSoundActionContainerAcrossBanks(t *testing.T) {
	container := append([]byte{0, 1, 2, 3}, le32(nil, 2, 401, 402)...)
	sibling := buildBank(ID("sb_sibling"), [][]byte{
		hircObject(HircSound, 401, soundBody(9001)),
		hircObject(HircSound, 402, soundBody(9002)),
		hircObject(HircRandomSeq, 300, container),
	})
	eventBank := buildBank(ID("sb_event"), [][]byte{
		hircObject(HircAction, 200, le32(binary.LittleEndian.AppendUint16(nil, 0x0103), 300)),
		hircObject(HircEvent, 100, append([]byte{1}, le32(nil, 200)...)),
	})
	b, err := ParseBank(sibling)
	if err != nil {
		t.Fatal(err)
	}
	a, err := ParseBank(eventBank)
	if err != nil {
		t.Fatal(err)
	}
	if got := a.EventMedia(100); len(got) != 0 {
		t.Fatalf("before the link, the container is unresolvable: %v", got)
	}
	a.LinkObjects(b.Objects)
	if got := a.EventMedia(100); !reflect.DeepEqual(got, []uint32{9001, 9002}) {
		t.Fatalf("0x01 action after the link: %v", got)
	}
	if got := a.EventTargetTypes(100); !reflect.DeepEqual(got, []byte{HircRandomSeq}) {
		t.Fatalf("target types: %v", got)
	}
	// The 0x04 Play action, targeting the same sibling container, reaches the same media.
	playBank := buildBank(ID("sb_event2"), [][]byte{
		hircObject(HircAction, 201, le32(binary.LittleEndian.AppendUint16(nil, 0x0403), 300)),
		hircObject(HircEvent, 101, append([]byte{1}, le32(nil, 201)...)),
	})
	a2, err := ParseBank(playBank)
	if err != nil {
		t.Fatal(err)
	}
	a2.LinkObjects(b.Objects)
	if got := a2.EventMedia(101); !reflect.DeepEqual(got, []uint32{9001, 9002}) {
		t.Fatalf("0x04 Play action after the link: %v", got)
	}
}

// TestEventLayersGroupsWhatSoundsTogether: a layer container of two random containers is two
// groups; a second play action on a lone sound is a third.
func TestEventLayersGroupsWhatSoundsTogether(t *testing.T) {
	near := append([]byte{0, 1, 2, 3}, le32(nil, 2, 401, 402)...)
	far := append([]byte{0, 1, 2, 3}, le32(nil, 1, 403)...)
	layer := append([]byte{0, 1, 2, 3}, le32(nil, 2, 300, 301)...)
	bank := buildBank(ID("sb_layers"), [][]byte{
		hircObject(HircSound, 401, soundBody(9001)),
		hircObject(HircSound, 402, soundBody(9002)),
		hircObject(HircSound, 403, soundBody(9003)),
		hircObject(HircSound, 404, soundBody(9004)),
		hircObject(HircRandomSeq, 300, near),
		hircObject(HircRandomSeq, 301, far),
		hircObject(HircLayer, 500, layer),
		hircObject(HircAction, 200, le32(binary.LittleEndian.AppendUint16(nil, 0x0403), 500)),
		hircObject(HircAction, 201, le32(binary.LittleEndian.AppendUint16(nil, 0x0403), 404)),
		hircObject(HircEvent, 100, append([]byte{2}, le32(nil, 200, 201)...)),
	})
	bk, err := ParseBank(bank)
	if err != nil {
		t.Fatal(err)
	}
	want := [][]uint32{{9001, 9002}, {9003}, {9004}}
	if got := bk.EventLayers(100); !reflect.DeepEqual(got, want) {
		t.Fatalf("layers %v, want %v", got, want)
	}
	if got := bk.EventLayers(401); got != nil {
		t.Fatalf("a sound read as an event: %v", got)
	}
}

// TestEventLayersTimedReadsActionDelay: each group starts at the DelayTime of the Play action that
// reaches it, read from the action's property bundle (the slide scrape 3cc1fc91's actions carry
// 0x0f = 250 ms; a layer container's groups share their action's delay).
func TestEventLayersTimedReadsActionDelay(t *testing.T) {
	near := append([]byte{0, 1, 2, 3}, le32(nil, 1, 401)...)
	far := append([]byte{0, 1, 2, 3}, le32(nil, 1, 402)...)
	layer := append([]byte{0, 1, 2, 3}, le32(nil, 2, 300, 301)...)
	play := func(target uint32, delayMs uint32) []byte {
		b := le32(binary.LittleEndian.AppendUint16(nil, 0x0403), target)
		b = append(b, 0, 1, PropDelayTime)
		return le32(b, delayMs)
	}
	bank := buildBank(ID("sb_delays"), [][]byte{
		hircObject(HircSound, 401, soundBody(9001)),
		hircObject(HircSound, 402, soundBody(9002)),
		hircObject(HircSound, 403, soundBody(9003)),
		hircObject(HircRandomSeq, 300, near),
		hircObject(HircRandomSeq, 301, far),
		hircObject(HircLayer, 500, layer),
		hircObject(HircAction, 200, play(500, 250)),
		hircObject(HircAction, 201, le32(binary.LittleEndian.AppendUint16(nil, 0x0403), 403)),
		hircObject(HircEvent, 100, append([]byte{2}, le32(nil, 200, 201)...)),
	})
	bk, err := ParseBank(bank)
	if err != nil {
		t.Fatal(err)
	}
	groups, delays := bk.EventLayersTimed(100)
	if want := [][]uint32{{9001}, {9002}, {9003}}; !reflect.DeepEqual(groups, want) {
		t.Fatalf("groups %v, want %v", groups, want)
	}
	if want := []int{250, 250, 0}; !reflect.DeepEqual(delays, want) {
		t.Fatalf("delays %v, want %v", delays, want)
	}
}

// TestLoopCountReadsTheRanSeqLoopField — CAkRanSeqCntr__SetInitialValues' own Loop (0 = infinite,
// n = n plays), located ranSeqLoopFieldsSize bytes before the children list `childrenAt` finds by
// the SAME shape match `children` already trusts, since this package's own NodeBaseParams reader
// (nodeBase) does not reach past the property bundles -- the real NodeBaseParams continues with
// positioning, aux routing, advanced settings, a variable-length state chunk and an RTPC list this
// package never parses.
func TestLoopCountReadsTheRanSeqLoopField(t *testing.T) {
	bk := &Bank{Objects: map[uint32]HircObject{
		1: {Type: HircSound, ID: 1, Body: soundBody(9001)},
		2: {Type: HircSound, ID: 2, Body: soundBody(9002)},
		3: {Type: HircSound, ID: 3, Body: soundBody(9003)},
	}}
	body := func(nodeBaseFiller int, loop uint16, children ...uint32) []byte {
		b := make([]byte, nodeBaseFiller)
		b = binary.LittleEndian.AppendUint16(b, loop)
		b = binary.LittleEndian.AppendUint16(b, 7) // LoopMin, arbitrary
		b = binary.LittleEndian.AppendUint16(b, 7) // LoopMax, arbitrary
		b = le32(b, 0, 0, 0)                       // TransitionTime + its min/max modifiers (4+8 bytes)
		b = binary.LittleEndian.AppendUint16(b, 0) // AvoidRepeat
		b = append(b, 0, 0, 0, 0)                  // TransitionMode, RandomMode, Mode, bits
		if got := len(b); got != nodeBaseFiller+ranSeqLoopFieldsSize {
			t.Fatalf("test helper: loop block is %d bytes, want %d", got-nodeBaseFiller, ranSeqLoopFieldsSize)
		}
		b = le32(b, uint32(len(children)))
		return le32(b, children...)
	}
	cases := []struct {
		name     string
		filler   int
		loop     uint16
		children []uint32
	}{
		{"no filler, infinite, one child", 0, 0, []uint32{1}},
		{"no filler, once, two children", 0, 1, []uint32{1, 2}},
		{"some filler, five, three children", 11, 5, []uint32{1, 2, 3}},
	}
	for i, c := range cases {
		id := uint32(900 + i)
		bk.Objects[id] = HircObject{Type: HircRandomSeq, ID: id, Body: body(c.filler, c.loop, c.children...)}
		if got, ok := bk.LoopCount(id); !ok || got != int(c.loop) {
			t.Fatalf("%s: LoopCount = %d, %v, want %d, true", c.name, got, ok, c.loop)
		}
	}
	// A type this field does not apply to (a Sound) never reports ok.
	if _, ok := bk.LoopCount(1); ok {
		t.Fatal("LoopCount accepted a Sound object")
	}
	// A body cut short of the loop block entirely (children still found, but less than
	// ranSeqLoopFieldsSize bytes sit before them).
	short := body(0, 3, 1, 2)
	bk.Objects[998] = HircObject{Type: HircRandomSeq, ID: 998, Body: short[16:]}
	if _, ok := bk.LoopCount(998); ok {
		t.Fatal("LoopCount accepted a body with no room for its own loop block before the children")
	}
	// No id this bank has at all.
	if _, ok := bk.LoopCount(12345); ok {
		t.Fatal("LoopCount accepted an id this bank does not have")
	}
}

func TestIDIsLowercaseFNV1(t *testing.T) {
	// FNV-1 32-bit of "" is the offset basis; Wwise ids ignore case.
	if ID("") != 2166136261 {
		t.Fatalf("ID(\"\") = %d", ID(""))
	}
	if ID("Play_Thing") != ID("play_thing") {
		t.Fatal("ID is case-sensitive")
	}
	// FNV-1 (multiply then xor) of "a": (2166136261 * 16777619) ^ 'a'.
	basis, prime := uint32(2166136261), uint32(16777619)
	if want := basis*prime ^ 'a'; ID("a") != want {
		t.Fatalf("ID(\"a\") = %08x, want %08x", ID("a"), want)
	}
}

func TestParseMediaFormatNamesTheCodec(t *testing.T) {
	fmtChunk := binary.LittleEndian.AppendUint16(nil, 0xFFFF)
	fmtChunk = binary.LittleEndian.AppendUint16(fmtChunk, 2)
	fmtChunk = le32(fmtChunk, 48000, 0)
	riff := append(le32([]byte("RIFF"), 0), []byte("WAVE")...)
	riff = append(riff, le32([]byte("JUNK"), 2)...)
	riff = append(riff, 0, 0)
	riff = append(riff, le32([]byte("fmt "), uint32(len(fmtChunk)))...)
	riff = append(riff, fmtChunk...)
	got, err := ParseMediaFormat(riff)
	if err != nil {
		t.Fatal(err)
	}
	if got.Codec != CodecVorbis || got.Channels != 2 || got.SampleRate != 48000 {
		t.Fatalf("format: %+v", got)
	}
	if _, err := ParseMediaFormat([]byte("OggS")); err == nil {
		t.Fatal("a non-RIFF media parsed")
	}
}

// TestRIFFCompleteCatchesAPrefetchStub — a bank's own embedded copy declares the real (full)
// RIFF size in its header even when only a short prefetch of the body is actually embedded; the
// size check, not mere presence, is what tells that stub from a complete copy.
func TestRIFFCompleteCatchesAPrefetchStub(t *testing.T) {
	full := append(le32([]byte("RIFF"), 20), []byte("WAVEdata............")...) // declares 20, has 20
	if !RIFFComplete(full) {
		t.Fatalf("a complete RIFF media read as incomplete: %q", full)
	}
	stub := full[:16] // same header, declares 20, only 16 bytes of body actually present
	if RIFFComplete(stub) {
		t.Fatal("a truncated prefetch stub read as a complete media")
	}
	if RIFFComplete([]byte("OggS")) || RIFFComplete(nil) {
		t.Fatal("a non-RIFF or empty buffer read as complete")
	}
}
