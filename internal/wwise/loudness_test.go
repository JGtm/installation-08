// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"math"
	"testing"
)

// advNode is a v135 actor-mixer body through its advanced settings: auxNode's fields with aux 0,
// the reflections aux bus, then six AdvSettingsParams bytes whose last is hdr.
func advNode(parent uint32, hdr byte) []byte {
	b := auxNode(parent, float32(math.NaN()), 0)
	b = binary.LittleEndian.AppendUint32(b, 0)
	return append(b, 0, 1, 0, 0, 3, hdr)
}

func TestNormalizeOfNearestOverrideElseRoot(t *testing.T) {
	cases := []struct {
		name    string
		nodes   map[uint32][]byte
		on      bool
		decider uint32
	}{
		{
			// Origin's Spire bed (1e580ab2 -> 222c2b01 -> 289526b5 -> root 1a6c3e49): only the root
			// sets normalization, nobody overrides it.
			name:  "no override takes the root",
			nodes: map[uint32][]byte{1: advNode(2, 0), 2: advNode(3, 0), 3: advNode(0, AdvNormalizeLoudness)},
			on:    true, decider: 3,
		},
		{
			// The S7's first-person chain: an envelope bit decides nothing, the root is off.
			name:  "root off",
			nodes: map[uint32][]byte{1: advNode(2, AdvEnableEnvelope), 2: advNode(0, AdvOverrideHDR)},
			on:    false, decider: 2,
		},
		{
			// A normalize bit without the override bit decides nothing (slot 31's container).
			name:  "normalize bit without override is ignored",
			nodes: map[uint32][]byte{1: advNode(2, AdvNormalizeLoudness), 2: advNode(0, 0)},
			on:    false, decider: 2,
		},
		{
			// The Bandit's first-person actor-mixer 33177ee3 overrides on below an off root.
			name:  "override on below an off root",
			nodes: map[uint32][]byte{1: advNode(2, 0), 2: advNode(3, AdvOverrideAnalysis|AdvNormalizeLoudness), 3: advNode(0, 0)},
			on:    true, decider: 2,
		},
		{
			name:  "override off below an on root",
			nodes: map[uint32][]byte{1: advNode(2, AdvOverrideAnalysis), 2: advNode(0, AdvNormalizeLoudness)},
			on:    false, decider: 1,
		},
	}
	for _, c := range cases {
		n, ok := auxBank(c.nodes).NormalizeOf(1)
		if !ok || n.On != c.on || n.Decider != c.decider {
			t.Errorf("%s: %+v ok=%v, want on=%v decider=%d", c.name, n, ok, c.on, c.decider)
		}
	}
	if _, ok := auxBank(nil).NormalizeOf(1); ok {
		t.Error("a missing node reads")
	}
}

// riff builds a RIFF/WAVE with the given chunks in order.
func riff(chunks ...[]byte) []byte {
	b := []byte("RIFF\x00\x00\x00\x00WAVE")
	for _, c := range chunks {
		b = append(b, c...)
	}
	binary.LittleEndian.PutUint32(b[4:], uint32(len(b)-8))
	return b
}

func chunk(magic string, body []byte) []byte {
	b := append([]byte(magic), 0, 0, 0, 0)
	binary.LittleEndian.PutUint32(b[4:], uint32(len(body)))
	b = append(b, body...)
	if len(body)%2 == 1 {
		b = append(b, 0)
	}
	return b
}

func TestAKDReadsTheTwoGains(t *testing.T) {
	// Origin's Spire bed 313602d4 (`libtool sound -akd`): 4f f8 16 40, 00 00 80 3f, count 0, 0.
	akd := []byte{0x4f, 0xf8, 0x16, 0x40, 0, 0, 0x80, 0x3f, 0, 0, 0, 0, 0, 0, 0, 0}
	raw := riff(chunk("fmt ", make([]byte, 0x18)), chunk("smpl", make([]byte, 0x3c)), chunk("akd ", akd), chunk("data", []byte{1, 2, 3}))
	g0, g4, ok := AKD(raw)
	if !ok || math.Abs(float64(g0)-2.3589056) > 1e-6 || g4 != 1 {
		t.Fatalf("AKD = %v, %v, %v", g0, g4, ok)
	}
	if got := LoudnessDB(g0, g4, true); math.Abs(got-7.4539) > 1e-3 {
		t.Errorf("on: %v dB, want +7.454", got)
	}
	if got := LoudnessDB(g0, g4, false); got != 0 {
		t.Errorf("off: %v dB, want 0", got)
	}
	// A prefetch stub: the header is whole, the data chunk is cut short.
	if g, _, ok := AKD(raw[:len(raw)-2]); !ok || g != g0 {
		t.Error("prefetch stub does not read")
	}
	if _, _, ok := AKD(riff(chunk("fmt ", make([]byte, 0x18)), chunk("data", []byte{1}))); ok {
		t.Error("a media with no akd chunk reads")
	}
	if _, _, ok := AKD(riff(chunk("akd ", []byte{1, 2, 3, 4}))); ok {
		t.Error("a 4-byte akd chunk reads")
	}
}

func TestAKDsNormalizeDBFoldsUnderTheChainFlag(t *testing.T) {
	akd := []byte{0x4f, 0xf8, 0x16, 0x40, 0, 0, 0x80, 0x3f, 0, 0, 0, 0, 0, 0, 0, 0}
	var a AKDs
	a.Note(7, riff(chunk("fmt ", make([]byte, 0x18)), chunk("akd ", akd), chunk("data", []byte{1})))
	a.Note(8, riff(chunk("fmt ", make([]byte, 0x18)), chunk("data", []byte{1})))
	on := MediaMix{GainDB: -12, Normalize: true}
	if got := a.NormalizeDB(on, 7); math.Abs(got-7.4539) > 1e-3 {
		t.Errorf("flag on: %v dB, want +7.454", got)
	}
	if got := on.LevelDB(a.NormalizeDB(on, 7)); math.Abs(got-(-4.5461)) > 1e-3 {
		t.Errorf("level: %v dB, want -4.546", got)
	}
	if got := a.NormalizeDB(MediaMix{GainDB: -12}, 7); got != 0 {
		t.Errorf("flag off: %v dB, want 0", got)
	}
	if got := a.NormalizeDB(on, 8); got != 0 {
		t.Errorf("no akd chunk: %v dB, want 0", got)
	}
	if got := a.NormalizeDB(on, 9); got != 0 {
		t.Errorf("never noted: %v dB, want 0", got)
	}
}
