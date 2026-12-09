// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-29.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestDemiFlottant(t *testing.T) {
	for _, c := range []struct {
		v    float32
		want uint16
	}{
		{0, 0x0000}, {1, 0x3c00}, {0.5, 0x3800}, {2, 0x4000}, {-2, 0xc000}, {65504, 0x7bff},
		{1e9, 0x7bff}, {float32(math.Pow(2, -24)), 0x0001}, {float32(math.Pow(2, -14)), 0x0400},
		{0.1, 0x2e66}, {1.0009765625, 0x3c01},
	} {
		if got := demiFlottant(c.v); got != c.want {
			t.Errorf("demiFlottant(%g) = %#04x, want %#04x", c.v, got, c.want)
		}
	}
}

func faceUnie(size int, r, g, b float32) *FaceLineaire {
	f := &FaceLineaire{W: size, H: size, Pix: make([]float32, size*size*4)}
	for i := 0; i < size*size; i++ {
		copy(f.Pix[i*4:], []float32{r, g, b, 1})
	}
	return f
}

func TestFaceLineaireReduit(t *testing.T) {
	f := &FaceLineaire{W: 2, H: 2, Pix: []float32{0, 0, 0, 1, 4, 0, 0, 1, 0, 8, 0, 1, 0, 0, 12, 1}}
	got := f.reduit(1)
	if got.W != 1 || got.H != 1 || got.Pix[0] != 1 || got.Pix[1] != 2 || got.Pix[2] != 3 || got.Pix[3] != 1 {
		t.Fatalf("reduit = %dx%d %v, want 1x1 [1 2 3 1]", got.W, got.H, got.Pix)
	}
	if same := f.reduit(2); same != f {
		t.Fatal("a face within the bound must come back unchanged")
	}
}

// The strip is in three.js's order (threeFaceOrder) and keeps values past 1.
func TestAjouteFacesLineaires(t *testing.T) {
	var raw [CubeFaceCount]*FaceLineaire
	for i := range raw {
		raw[i] = faceUnie(2, float32(i)+0.5, 0, 0)
	}
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	hdr := ajouteFacesLineaires(doc, bin, raw)
	if hdr == nil || hdr["size"] != 2 || hdr["format"] != "rgba16f" || hdr["max"] != 5.5 {
		t.Fatalf("hdr entry = %v", hdr)
	}
	view := doc.BufferViews[hdr["bufferView"].(int)]
	data := bin.aLecture(view.ByteOffset, view.ByteLength)
	if len(data) != CubeFaceCount*2*2*8 {
		t.Fatalf("%d bytes, want %d", len(data), CubeFaceCount*2*2*8)
	}
	for slot, rawFace := range threeFaceOrder {
		first := binary.LittleEndian.Uint16(data[slot*2*2*8:])
		if want := demiFlottant(float32(rawFace) + 0.5); first != want {
			t.Errorf("slot %d holds %#04x, want raw face %d (%#04x)", slot, first, rawFace, want)
		}
	}
	raw[3] = nil
	if ajouteFacesLineaires(doc, bin, raw) != nil {
		t.Fatal("a missing face must leave the probe without hdr")
	}
}
