// LOCAL-CHANGE (infinite-theater-3d): synthetic volumetric fog decoding.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestVolumetricFogRamps(t *testing.T) {
	raw := make([]byte, 0x90)
	for i, off := range []int{0x40, 0x5c, 0x60, 0x64, 0x68, 0x70, 0x74, 0x78, 0x7c, 0x80, 0x84, 0x88, 0x8c} {
		binary.LittleEndian.PutUint32(raw[off:], math.Float32bits(float32(i+1)))
	}
	var b Brouillard
	b.litVolumetrique(raw, 0, ^uint32(0))
	if b.InScatterScale != 1 || b.NoiseRemap != (FogRemap{2, 3, 4, 5}) || b.NaturalRamp != (FogRamp{6, 7, 8, 9}) || b.LocalRamp != (FogRamp{10, 11, 12, 13}) {
		t.Fatalf("decoded %+v", b)
	}
	b.litVolumetrique(make([]byte, 0x90), 0, 1<<12|1<<31)
	if b.InScatterScale != 0 || b.LocalRamp.Far != 0 || b.LocalRamp.Near != 12 || b.NaturalRamp.Far != 9 {
		t.Fatalf("masked %+v", b)
	}
}
