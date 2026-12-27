package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the deferred image encode path of the GLB writer.

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"testing"
	"time"
)

// TestImagesDiffereesOrdre (LOCAL-CHANGE (infinite-theater-3d, onyx)): several deferred images
// whose encodes finish out of order (one sleeps) are still appended in pending order; each image's
// bufferView points at exactly its bytes inside the buffer, the views are 4-byte aligned, and the
// non-image bufferView written before, between and after them is untouched.
func TestImagesDiffereesOrdre(t *testing.T) {
	doc := &gltfDoc{}
	bin := &tamponGLB{}

	// A non-image bufferView before the first deferred image.
	avant := []byte{1, 2, 3, 4}
	offAvant := bin.Len()
	bin.ajoute(avant)
	bin.aligne4()
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: offAvant, ByteLength: len(avant)})

	// Four image byte slices, none a multiple of 4 (the last two exercise a real pad).
	b0 := []byte{0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd}
	b1 := bytes.Repeat([]byte{0xe1}, 7)
	b2 := bytes.Repeat([]byte{0xe2}, 13)
	b3 := bytes.Repeat([]byte{0xe3}, 17)

	// Four deferred images, the middle one slow so completion order differs from pending order.
	t0 := doc.ajouteImageDifferee(func() ([]byte, error) { return b0, nil }, mimePNG)
	t1 := doc.ajouteImageDifferee(func() ([]byte, error) { return b1, nil }, mimePNG)
	t2 := doc.ajouteImageDifferee(func() ([]byte, error) {
		time.Sleep(30 * time.Millisecond)
		return b2, nil
	}, mimePNG)
	t3 := doc.ajouteImageDifferee(func() ([]byte, error) { return b3, nil }, mimeJPEG)

	// A non-image bufferView between two deferred images.
	milieu := []byte{5, 6, 7, 8, 9, 10}
	offMilieu := bin.Len()
	bin.ajoute(milieu)
	bin.aligne4()
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: offMilieu, ByteLength: len(milieu)})

	if err := doc.ecritImagesDifferees(bin); err != nil {
		t.Fatalf("ecritImagesDifferees: %v", err)
	}
	if len(doc.imagesDifferees) != 0 {
		t.Fatalf("pending list not cleared: %d left", len(doc.imagesDifferees))
	}
	// A second finalize of an empty list is a no-op.
	if err := doc.ecritImagesDifferees(bin); err != nil {
		t.Fatalf("second finalize: %v", err)
	}

	vues := [][]byte{b0, b1, b2, b3}
	idxs := []int{t0, t1, t2, t3}
	for i, idx := range idxs {
		img := doc.Images[idx]
		if img.BufferView < 0 || img.BufferView >= len(doc.BufferViews) || img.MimeType == "" {
			t.Fatalf("image %d: bad bufferView %d or mime", idx, img.BufferView)
		}
		bv := doc.BufferViews[img.BufferView]
		if bv.ByteOffset%4 != 0 {
			t.Errorf("image %d: bufferView %d not 4-byte aligned (offset %d)", idx, img.BufferView, bv.ByteOffset)
		}
		if bv.ByteLength != len(vues[i]) {
			t.Errorf("image %d: bufferView length %d, want %d", idx, bv.ByteLength, len(vues[i]))
		}
		if got := bin.aLecture(bv.ByteOffset, bv.ByteLength); !bytes.Equal(got, vues[i]) {
			t.Errorf("image %d: bufferView bytes at %d do not match its encode", idx, bv.ByteOffset)
		}
		if tex := doc.Textures[idx]; tex.Source != idx || tex.Sampler != 0 {
			t.Errorf("texture %d: source %d sampler %d", idx, tex.Source, tex.Sampler)
		}
	}
	// Pending order: the image views, in order, follow the non-image content already in the
	// buffer (the before view, its padding, the middle view and its padding).
	avantFin := offAvant + len(avant) + (4-len(avant)%4)%4
	milieuFin := offMilieu + len(milieu) + (4-len(milieu)%4)%4
	if offMilieu != avantFin {
		t.Fatalf("middle view at %d, want %d (test setup)", offMilieu, avantFin)
	}
	if off := doc.BufferViews[doc.Images[t0].BufferView]; off.ByteOffset != milieuFin {
		t.Errorf("first image view offset %d, want %d (right after the middle view)", off.ByteOffset, milieuFin)
	}
	for i := 1; i < 4; i++ {
		prec := doc.BufferViews[doc.Images[idxs[i-1]].BufferView]
		suiv := doc.BufferViews[doc.Images[idxs[i]].BufferView]
		want := prec.ByteOffset + prec.ByteLength + (4-prec.ByteLength%4)%4
		if suiv.ByteOffset != want {
			t.Errorf("image %d: view at %d, want %d (pending order)", i, suiv.ByteOffset, want)
		}
	}
	// The non-image views are untouched.
	if got := bin.aLecture(offAvant, len(avant)); !bytes.Equal(got, avant) {
		t.Errorf("before view bytes changed: %x", got)
	}
	if got := bin.aLecture(offMilieu, len(milieu)); !bytes.Equal(got, milieu) {
		t.Errorf("middle view bytes changed: %x", got)
	}
	if bin.Len() == 0 || bin.Len()%4 != 0 {
		t.Errorf("buffer length %d not 4-byte aligned", bin.Len())
	}
}

// TestImagesDiffereesErreur (LOCAL-CHANGE (infinite-theater-3d, onyx)): an encode error comes out
// of the finalize step.
func TestImagesDiffereesErreur(t *testing.T) {
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	doc.ajouteImageDifferee(func() ([]byte, error) { return []byte{1, 2, 3, 4}, nil }, mimePNG)
	boom := errors.New("encode boom")
	doc.ajouteImageDifferee(func() ([]byte, error) { return nil, boom }, mimePNG)
	if err := doc.ecritImagesDifferees(bin); !errors.Is(err, boom) {
		t.Fatalf("error %v, want the encode error", err)
	}
}

// TestImagesRecodees (LOCAL-CHANGE (infinite-theater-3d)): a picture that the next pass encodes again is
// written uncompressed with the same pixels; one that stays PNG is compressed as ever.
func TestImagesRecodees(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 64, 64)) // a flat color packs to almost nothing
	for i := range img.Pix {
		img.Pix[i] = 200
	}
	var packed bytes.Buffer
	if err := png.Encode(&packed, img); err != nil {
		t.Fatal(err)
	}
	for _, recodees := range []bool{false, true} {
		doc, bin := &gltfDoc{recodees: recodees}, &tamponGLB{}
		doc.ajoutePNG(doc.encodeurPNG(), img)
		doc.ajoutePNG(&png.Encoder{}, img)
		if err := doc.ecritImagesDifferees(bin); err != nil {
			t.Fatal(err)
		}
		data := func(k int) []byte {
			v := doc.BufferViews[doc.Images[k].BufferView]
			return bin.aLecture(v.ByteOffset, v.ByteLength)
		}
		if !bytes.Equal(data(1), packed.Bytes()) {
			t.Errorf("encoded again %t: a kept picture is not the PNG it was", recodees)
		}
		if temp := data(0); recodees != (len(temp) > len(img.Pix)) || !recodees && !bytes.Equal(temp, packed.Bytes()) {
			t.Errorf("encoded again %t: the picture takes %d bytes, compressed %d", recodees, len(temp), packed.Len())
		}
		got, err := png.Decode(bytes.NewReader(data(0)))
		if err != nil {
			t.Fatal(err)
		}
		if px, ok := got.(*image.NRGBA); !ok || !bytes.Equal(px.Pix, img.Pix) {
			t.Errorf("encoded again %t: other pixels", recodees)
		}
	}
	if i := (&gltfDoc{}).ajoutePNG(&png.Encoder{}, image.NewNRGBA(image.Rectangle{})); i != pasDeTexture {
		t.Errorf("a picture without a pixel got texture %d", i)
	}
}

// TestEcritGLBCouchesImagesDifferees (LOCAL-CHANGE (infinite-theater-3d, onyx)): the existing
// writer test of a layered material GLB, rerun through the deferred encode path: it still passes.
func TestEcritGLBCouchesImagesDifferees(t *testing.T) { TestEcritGLBCouches(t) }

// TestTermineGLBImageDifferee (LOCAL-CHANGE (infinite-theater-3d, onyx)): a GLB written through
// termineGLB while a deferred image is still pending gets it in the written file: the image's
// bufferView in the JSON chunk carries its real (non-zero) offset and length, and the bytes at
// that place in the BIN chunk equal the encoded bytes.
func TestTermineGLBImageDifferee(t *testing.T) {
	doc := &gltfDoc{
		Asset:  gltfAsset{Version: "2.0", Generator: "test"},
		Scenes: []gltfScene{{Nodes: []int{}}},
	}
	bin := &tamponGLB{}
	bin.ajoute([]byte{0xde, 0xad, 0xbe, 0xef, 1, 2, 3}) // non-image content first, length 7 (padded to 8)
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: 0, ByteLength: 7})

	donnees := bytes.Repeat([]byte{0x42}, 11) // not a multiple of 4
	doc.ajouteImageDifferee(func() ([]byte, error) { return donnees, nil }, mimePNG)

	var buf bytes.Buffer
	if err := termineGLB(&buf, doc, bin, []int{}); err != nil {
		t.Fatalf("termineGLB: %v", err)
	}
	octets := buf.Bytes()
	// GLB container: 12-byte header, then JSON chunk (8-byte header + padded JSON), then BIN chunk.
	var (
		magic, version, total, longJSON uint32
	)
	r := bytes.NewReader(octets)
	if err := binary.Read(r, binary.LittleEndian, &magic); err != nil || magic != glbMagic {
		t.Fatalf("bad magic %x", magic)
	}
	if err := binary.Read(r, binary.LittleEndian, &version); err != nil || version != 2 {
		t.Fatalf("bad version %d", version)
	}
	if err := binary.Read(r, binary.LittleEndian, &total); err != nil {
		t.Fatalf("read total: %v", err)
	}
	if err := binary.Read(r, binary.LittleEndian, &longJSON); err != nil {
		t.Fatalf("read json length: %v", err)
	}
	var longJSONType uint32
	if err := binary.Read(r, binary.LittleEndian, &longJSONType); err != nil || longJSONType != glbChunkJSON {
		t.Fatalf("bad JSON chunk type %x", longJSONType)
	}
	var v map[string]any
	if err := json.Unmarshal(octets[20:20+longJSON], &v); err != nil {
		t.Fatalf("JSON chunk: %v", err)
	}
	var vuesGLB []map[string]any
	if js, _ := json.Marshal(v["bufferViews"]); js != nil {
		if err := json.Unmarshal(js, &vuesGLB); err != nil {
			t.Fatalf("bufferViews: %v", err)
		}
	}
	var imagesGLB []map[string]any
	if js, _ := json.Marshal(v["images"]); js != nil {
		if err := json.Unmarshal(js, &imagesGLB); err != nil {
			t.Fatalf("images: %v", err)
		}
	}
	if len(imagesGLB) != 1 {
		t.Fatalf("images: %d, want 1", len(imagesGLB))
	}
	bvIdx := imagesGLB[0]["bufferView"].(float64)
	if len(vuesGLB) <= int(bvIdx) {
		t.Fatalf("bufferView %v out of range", bvIdx)
	}
	bv := vuesGLB[int(bvIdx)]
	off := bv["byteOffset"].(float64)
	longueur := bv["byteLength"].(float64)
	if off == 0 {
		t.Errorf("image bufferView offset 0 in the written JSON (finalize ran after the Marshal)")
	}
	if longueur != float64(len(donnees)) {
		t.Errorf("image bufferView length %v, want %d", longueur, len(donnees))
	}
	// The BIN chunk: 8-byte header then the buffer bytes.
	rest := octets[12+8+longJSON:]
	if len(rest) < 8 {
		t.Fatalf("no BIN chunk")
	}
	var longBIN, longBINType uint32
	if err := binary.Read(bytes.NewReader(rest[:8]), binary.LittleEndian, &longBIN); err != nil {
		t.Fatalf("read BIN length: %v", err)
	}
	if err := binary.Read(bytes.NewReader(rest[4:8]), binary.LittleEndian, &longBINType); err != nil || longBINType != glbChunkBIN {
		t.Fatalf("bad BIN chunk type %x", longBINType)
	}
	if int(off)+len(donnees) > int(longBIN) {
		t.Fatalf("image bytes out of the BIN chunk (off %v, length %d, BIN %d)", off, len(donnees), longBIN)
	}
	if got := rest[8+int(off) : 8+int(off)+len(donnees)]; !bytes.Equal(got, donnees) {
		t.Errorf("image bytes in the BIN chunk do not match the encode")
	}
	if doc.Buffers[0].ByteLength < int(longueur) {
		t.Errorf("buffer length %d, want at least %d", doc.Buffers[0].ByteLength, int(longueur))
	}
}

// TestImagesDiffereesDocumentNil (LOCAL-CHANGE (infinite-theater-3d, onyx)): a nil *gltfDoc does
// not panic.
func TestImagesDiffereesDocumentNil(t *testing.T) {
	var doc *gltfDoc
	if err := doc.ecritImagesDifferees(&tamponGLB{}); err != nil {
		t.Fatalf("error %v, want nil", err)
	}
}
