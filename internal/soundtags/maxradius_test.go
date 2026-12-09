// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package soundtags

import (
	"encoding/binary"
	"math"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

// The tag file header announcer.ParseTag reads: magic "ucsh" at +0, header length (= the tag
// data section's start) at +0x38. A synthetic tag below has every table count left at zero (the
// bytes are zero-initialized), so its header is exactly fixedHeader long and its tag data starts
// right after it.
const (
	fixedHeader = 0x50
	tagMagic    = 0x68736375 // "ucsh"
)

// testSndTag builds a minimal one-shot sound tag whose tag data holds bits as a little-endian
// float32 at MaxRadiusOff.
func testSndTag(t *testing.T, bits uint32) *announcer.Tag {
	t.Helper()
	b := make([]byte, fixedHeader+0x20)
	binary.LittleEndian.PutUint32(b, tagMagic)
	binary.LittleEndian.PutUint32(b[0x38:], fixedHeader)
	binary.LittleEndian.PutUint32(b[fixedHeader+MaxRadiusOff:], bits)
	tag, err := announcer.ParseTag(b)
	if err != nil {
		t.Fatalf("ParseTag: %v", err)
	}
	return tag
}

func TestMaxRadiusReadsAPositiveFloat(t *testing.T) {
	tag := testSndTag(t, math.Float32bits(42.5))
	v, ok := MaxRadius(tag)
	if !ok || v != 42.5 {
		t.Fatalf("MaxRadius = %v, %v; want 42.5, true", v, ok)
	}
}

func TestMaxRadiusZeroMeansNoCapButIsStillOk(t *testing.T) {
	tag := testSndTag(t, math.Float32bits(0))
	v, ok := MaxRadius(tag)
	if !ok || v != 0 {
		t.Fatalf("MaxRadius = %v, %v; want 0, true", v, ok)
	}
}

func TestMaxRadiusRejectsNegativeAndNonFinite(t *testing.T) {
	for _, bits := range []uint32{
		math.Float32bits(-5),
		math.Float32bits(float32(math.NaN())),
		math.Float32bits(float32(math.Inf(1))),
		math.Float32bits(float32(math.Inf(-1))),
	} {
		tag := testSndTag(t, bits)
		if v, ok := MaxRadius(tag); ok {
			t.Fatalf("MaxRadius(bits=%#x) = %v, true; want false", bits, v)
		}
	}
}

func TestMaxRadiusFalseWhenFieldIsAbsent(t *testing.T) {
	b := make([]byte, fixedHeader+0x10) // shorter than MaxRadiusOff+4
	binary.LittleEndian.PutUint32(b, tagMagic)
	binary.LittleEndian.PutUint32(b[0x38:], fixedHeader)
	tag, err := announcer.ParseTag(b)
	if err != nil {
		t.Fatalf("ParseTag: %v", err)
	}
	if v, ok := MaxRadius(tag); ok {
		t.Fatalf("MaxRadius on a too-short tag = %v, true; want false", v)
	}
}
