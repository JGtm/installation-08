// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"encoding/binary"
	"math"
	"testing"
)

// TestLightVolumeColorOverride: the light volume reads its color override slot (+84) and its
// tint-instead-of-replace flag (+80), the $Globals offsets shader e11fafc2's reflection gives
// (libtool shader e11fafc2 -head): be3a4833's volume declares Color Override 1, replacing.
func TestLightVolumeColorOverride(t *testing.T) {
	c := make([]byte, lightVolumeConstantsSize)
	binary.LittleEndian.PutUint32(c[lvOffMaxCount:], 32)
	binary.LittleEndian.PutUint32(c[lvOffColorOverride:], 1)
	binary.LittleEndian.PutUint32(c[lvOffFalloff:], math.Float32bits(2))
	// The property buffer: register 0's x names the register before the colors (0: colors at 1 and 2).
	props := make([]byte, 3*postConstantStride)
	for k, v := range []float32{1, 1, 1} {
		binary.LittleEndian.PutUint32(props[postConstantStride+4*k:], math.Float32bits(v))
	}
	lv, err := decodeLightVolume(generatorTag{constants: c, properties: props})
	if err != nil {
		t.Fatal(err)
	}
	if lv.ColorOverrideMode != 1 || lv.TintInsteadOfReplace || lv.MaxCount != 32 || lv.VolumeFalloff != 2 {
		t.Fatalf("volume: %+v", lv)
	}
	binary.LittleEndian.PutUint32(c[lvOffTintInstead:], 1)
	if lv, _ = decodeLightVolume(generatorTag{constants: c, properties: props}); !lv.TintInsteadOfReplace {
		t.Fatalf("tint instead of replace not read: %+v", lv)
	}
}
