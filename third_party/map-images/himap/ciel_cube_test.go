// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-29.
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"testing"
)

// TestRefCielRacine — the dwsg root's cubemap reference: a short block, a 0 and a 0xFFFFFFFF
// all read as "none"; a real id comes back exactly as stored.
func TestRefCielRacine(t *testing.T) {
	if got := refCielRacine(make([]byte, dwsgOffRefCiel+8)); got != 0 {
		t.Errorf("short block: refCielRacine = %#x, want 0", got)
	}
	for _, c := range []struct{ id, want uint32 }{
		{0, 0},
		{0xFFFFFFFF, 0},
		{0xDEADBEEF, 0xDEADBEEF},
	} {
		racine := make([]byte, dwsgOffRefCiel+12)
		binary.LittleEndian.PutUint32(racine[dwsgOffRefCiel+8:], c.id)
		if got := refCielRacine(racine); got != c.want {
			t.Errorf("refCielRacine(id %#x) = %#x, want %#x", c.id, got, c.want)
		}
	}
}

// glbJSONChunk returns the GLB in raw's JSON chunk: a 12-byte header (magic, version, total
// length), then the chunk's length and type, then its data.
func glbJSONChunk(t *testing.T, raw []byte) []byte {
	t.Helper()
	if len(raw) < 20 {
		t.Fatalf("GLB too short: %d bytes", len(raw))
	}
	if magic := binary.LittleEndian.Uint32(raw); magic != glbMagic {
		t.Fatalf("GLB magic %#x, want %#x", magic, glbMagic)
	}
	n := int(binary.LittleEndian.Uint32(raw[12:16]))
	if typ := binary.LittleEndian.Uint32(raw[16:20]); typ != glbChunkJSON {
		t.Fatalf("first chunk type %#x, want JSON", typ)
	}
	if 20+n > len(raw) {
		t.Fatal("GLB JSON chunk truncated")
	}
	return raw[20 : 20+n]
}

// glbBinChunk returns the GLB in raw's BIN chunk (the JSON chunk's zero padding to a 4-byte
// boundary sits between the two).
func glbBinChunk(t *testing.T, raw []byte) []byte {
	t.Helper()
	if len(raw) < 20 {
		t.Fatalf("GLB too short: %d bytes", len(raw))
	}
	n := int(binary.LittleEndian.Uint32(raw[12:16]))
	off := 20 + (n+3)/4*4
	if off+8 > len(raw) {
		t.Fatal("GLB BIN chunk header truncated")
	}
	m := int(binary.LittleEndian.Uint32(raw[off : off+8]))
	if off+8+m > len(raw) {
		t.Fatal("GLB BIN chunk truncated")
	}
	return raw[off+8 : off+8+m]
}

// TestCielCubeWritten — a Ciel holding six linear faces writes the scene extras `ciel.cubemap`:
// size 4, format rgba16f, max the faces' largest value (3.5, past 1, to prove HDR survives),
// and one buffer view of six 4x4 faces of RGBA half floats.
func TestCielCubeWritten(t *testing.T) {
	var cube [CubeFaceCount]*FaceLineaire
	for i := range cube {
		f := &FaceLineaire{W: 4, H: 4, Pix: make([]float32, 4 * 4 * 4)}
		for y := 0; y < 4; y++ {
			for x := 0; x < 4; x++ {
				o := (y*4 + x) * 4
				f.Pix[o] = float32(i) * 0.5 // distinct per face
				f.Pix[o+1] = float32(x) * 0.5
				f.Pix[o+2] = float32(y) * 0.5
				f.Pix[o+3] = 1
			}
		}
		cube[i] = f
	}
	cube[5].Pix[0] = 3.5 // the largest value, past 1
	var buf bytes.Buffer
	if err := EcritGLBCiel(&buf, &MaillageMonde{SansStructure: true}, "test", nil, &Ciel{Cube: &cube}); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	var doc struct {
		Scenes []struct {
			Extras map[string]any `json:"extras"`
		} `json:"scenes"`
		BufferViews []struct {
			ByteOffset int `json:"byteOffset"`
			ByteLength int `json:"byteLength"`
		} `json:"bufferViews"`
	}
	if err := json.Unmarshal(glbJSONChunk(t, raw), &doc); err != nil {
		t.Fatal(err)
	}
	cielV, ok := doc.Scenes[0].Extras["ciel"].(map[string]any)
	if !ok {
		t.Fatalf("scene extras: no ciel (%v)", doc.Scenes[0].Extras)
	}
	hdr, ok := cielV["cubemap"].(map[string]any)
	if !ok {
		t.Fatalf("ciel extras: no cubemap (%v)", cielV)
	}
	if hdr["size"] != float64(4) || hdr["format"] != "rgba16f" || hdr["max"] != 3.5 {
		t.Fatalf("cubemap entry = %v, want size 4, format rgba16f, max 3.5", hdr)
	}
	vi := int(hdr["bufferView"].(float64))
	view := doc.BufferViews[vi]
	if view.ByteLength != CubeFaceCount*4*4*8 {
		t.Fatalf("buffer view %d is %d bytes, want %d", vi, view.ByteLength, CubeFaceCount*4*4*8)
	}
	bin := glbBinChunk(t, raw)
	data := bin[view.ByteOffset : view.ByteOffset+view.ByteLength]
	for slot, rawFace := range threeFaceOrder {
		want := float32(rawFace) * 0.5
		if rawFace == 5 {
			want = 3.5 // that face's first texel was set to the HDR value
		}
		if got := binary.LittleEndian.Uint16(data[slot*4*4*8:]); got != demiFlottant(want) {
			t.Errorf("slot %d first texel = %#04x, want face %d (%#04x)", slot, got, rawFace, demiFlottant(want))
		}
	}
}
