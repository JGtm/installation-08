// LOCAL-CHANGE (infinite-theater-3d, onyx): ported from infinite-library decode/layer-uv-streams
// (geometry_uv_test.go): an empty UV slot takes the previous set's stream.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

// uvTestAsset builds a one-LOD asset whose UV slots 0..2 point at descriptors `slots` (-1: empty,
// 0xFFFF in the tag). Descriptor k holds every vertex at (k+1)*0x1000 quantized u and v, and set j's
// bounds are u [j, j+2], v [10j, 10j+4].
func uvTestAsset(slots [NJeuxUV]int, nVerts int) (*RuntimeGeoAsset, lodEntry) {
	const boundsAbs = 0x100
	tag := make([]byte, 0x200)
	for j, k := range slots {
		binary.LittleEndian.PutUint16(tag[lodOffUV0+2*j:], uint16(int16(k)))
	}
	for j := 0; j < NJeuxUV; j++ {
		b := [4]float32{float32(j), float32(j) + 2, float32(10 * j), float32(10*j) + 4}
		for i, v := range b {
			binary.LittleEndian.PutUint32(tag[boundsAbs+bboxOffUVBornes+bboxPasJeuUV*j+4*i:], math.Float32bits(v))
		}
	}
	var blob []byte
	var descs []bufferDesc
	for k := 0; k < NJeuxUV; k++ {
		descs = append(descs, bufferDesc{Usage: vertexFormatUV, Stride: vertexStrideUV, Count: nVerts, Offset: len(blob), Size: nVerts * vertexStrideUV})
		for i := 0; i < nVerts; i++ {
			blob = binary.LittleEndian.AppendUint16(blob, uint16((k+1)*0x1000))
			blob = binary.LittleEndian.AppendUint16(blob, uint16((k+1)*0x1000))
		}
	}
	a := &RuntimeGeoAsset{info: tagInfo{tag: tag}, geo: RuntimeGeo{BoundsAbs: boundsAbs}, blob: blob, vertexDescs: descs}
	return a, lodEntry{abs: 0}
}

// TestUVsEmptySlotTakesPreviousStream: an empty set 1 or 2 slot reads the previous set's stream
// with its own bounds (HaloInfinite.exe 0x1405bf1e4), never nil-then-zeros.
func TestUVsEmptySlotTakesPreviousStream(t *testing.T) {
	q := func(k int) float32 { return float32((k+1)*0x1000) / quantMax }
	cases := []struct {
		name  string
		slots [NJeuxUV]int
		want  [NJeuxUV]int // descriptor read for each set, -1: nil
	}{
		{"all present", [NJeuxUV]int{0, 1, 2}, [NJeuxUV]int{0, 1, 2}},
		{"no set 2", [NJeuxUV]int{0, 1, -1}, [NJeuxUV]int{0, 1, 1}},
		{"no sets 1 and 2", [NJeuxUV]int{0, -1, -1}, [NJeuxUV]int{0, 0, 0}},
		{"no set 1, set 2 present", [NJeuxUV]int{0, -1, 2}, [NJeuxUV]int{0, 0, 2}},
		{"no set 0", [NJeuxUV]int{-1, -1, 2}, [NJeuxUV]int{-1, -1, 2}},
	}
	for _, c := range cases {
		a, l := uvTestAsset(c.slots, 3)
		got := a.uvs(l, 3)
		for j := range got {
			if c.want[j] < 0 {
				if got[j] != nil {
					t.Errorf("%s: set %d = %v, want nil", c.name, j, got[j][0])
				}
				continue
			}
			if len(got[j]) != 3 {
				t.Fatalf("%s: set %d has %d vertices, want 3", c.name, j, len(got[j]))
			}
			// Stream c.want[j], dequantized with set j's own bounds.
			wu := float32(j) + q(c.want[j])*2
			wv := float32(10*j) + q(c.want[j])*4
			if d := got[j][2]; math.Abs(float64(d[0]-wu)) > 1e-5 || math.Abs(float64(d[1]-wv)) > 1e-4 {
				t.Errorf("%s: set %d = %v, want (%v, %v)", c.name, j, d, wu, wv)
			}
		}
	}
}
