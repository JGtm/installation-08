// LOCAL-CHANGE (infinite-theater-3d): surface_images.go — the green turned inside signed BC5 blocks, the
// game's blocks as KTX2 files, and a GLB that names its painted surfaces' stored images.
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image/png"
	"math/rand"
	"slices"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/bitmapdecode"
)

// TestRetourneVertBC5S: red decodes to the same texels, green to the opposite of what it was, in
// blocks of both kinds (first end above the second, or not) and at the ends -127 and -128.
func TestRetourneVertBC5S(t *testing.T) {
	fm, ok := bitmapdecode.Lookup(formatBC5S)
	if !ok {
		t.Fatal("no BC5 signed decoder")
	}
	r := rand.New(rand.NewSource(1))
	blocs := make([]byte, 16*16*16) // 64 x 64
	for i := range blocs {
		blocs[i] = byte(r.Intn(256))
	}
	bords := [][2]int8{{-128, -127}, {-128, -128}, {127, -128}, {-128, 127}, {0, 0}, {5, 5}, {1, 0}, {127, 126}}
	for i, b := range bords {
		blocs[i*16+8], blocs[i*16+9] = byte(b[0]), byte(b[1])
	}
	avant, err := fm.Decode(append([]byte(nil), blocs...), 64, 64, bitmapdecode.Tight)
	if err != nil {
		t.Fatal(err)
	}
	retourneVertBC5S(blocs)
	apres, err := fm.Decode(blocs, 64, 64, bitmapdecode.Tight)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < len(avant.Pix); i += 4 {
		if avant.Pix[i] != apres.Pix[i] {
			t.Fatalf("texel %d: red %d, was %d", i/4, apres.Pix[i], avant.Pix[i])
		}
		if want := 255 - int(avant.Pix[i+1]); int(apres.Pix[i+1]) < want-1 || int(apres.Pix[i+1]) > want+1 {
			x, y := (i/4)%64, (i/4)/64
			t.Fatalf("texel %d,%d (block %d): green %d, want %d", x, y, y/4*16+x/4, apres.Pix[i+1], want)
		}
	}
	// Ends -127 and -128: Direct3D compares them as they are, so the block has six values between
	// them, all -1. Its opposite is 1 everywhere. (The decoder above clamps before it compares.)
	seul := []byte{0, 0, 0, 0, 0, 0, 0, 0, 0x81, 0x80, 0xff, 0x12, 0x34, 0x56, 0x78, 0x9a}
	retourneVertBC5S(seul)
	if want := []byte{0, 0, 0, 0, 0, 0, 0, 0, 127, 127, 0, 0, 0, 0, 0, 0}; !bytes.Equal(seul, want) {
		t.Fatalf("ends -127 and -128: %x, want %x", seul, want)
	}
}

// ktx2Lu is what the tests read of a KTX2 file: its vkFormat, side and levels.
func ktx2Lu(t *testing.T, f []byte) (vk, side int, levels [][]byte) {
	t.Helper()
	le := binary.LittleEndian
	if len(f) < 80 || string(f[1:4]) != "KTX" {
		t.Fatalf("not a KTX2 file: %d bytes", len(f))
	}
	for i := range int(le.Uint32(f[40:])) {
		off, n := le.Uint64(f[80+24*i:]), le.Uint64(f[88+24*i:])
		levels = append(levels, f[off:off+n])
	}
	return int(le.Uint32(f[12:])), int(le.Uint32(f[20:])), levels
}

// TestSurfaceBlocks: a mask's BC7 blocks pass as they are, linear, a BC1 one's as BC7, a normal map's
// signed BC5 with its red untouched and its green turned; each with every level down to 1 x 1.
func TestSurfaceBlocks(t *testing.T) {
	for _, c := range []struct {
		format, vk int
		normal     bool
	}{{formatBC7, vkBC7UNorm, false}, {formatBC5S, vkBC5SNorm, true}} {
		top, err := encodeBC(c.format, gradient(16))
		if err != nil {
			t.Fatal(err)
		}
		want := append([]byte(nil), top...)
		if c.normal {
			retourneVertBC5S(want)
		}
		f, err := surfaceBlocks(&BlocsBC{Format: c.format, Niveaux: []NiveauBC{{L: 16, H: 16, Octets: top}}}, c.normal)
		if err != nil {
			t.Fatal(err)
		}
		vk, side, levels := ktx2Lu(t, f)
		if vk != c.vk || side != 16 || len(levels) != 5 || !bytes.Equal(levels[0], want) {
			t.Errorf("format %d: vk %d, side %d, %d levels, base as wanted %v", c.format, vk, side, len(levels), bytes.Equal(levels[0], want))
		}
	}
	// One BC1 block of two colors: 5:6:5 red and black, every texel the first.
	bc1 := []byte{0x00, 0xF8, 0x00, 0x00, 0, 0, 0, 0}
	f, err := surfaceBlocks(&BlocsBC{Format: formatBC1, Niveaux: []NiveauBC{{L: 4, H: 4, Octets: bc1}}}, false)
	if err != nil {
		t.Fatal(err)
	}
	vk, side, levels := ktx2Lu(t, f)
	if vk != vkBC7UNorm || side != 4 || len(levels) != 3 || len(levels[0]) != 16 {
		t.Fatalf("BC1: vk %d, side %d, %d levels", vk, side, len(levels))
	}
	fm, _ := bitmapdecode.Lookup(formatBC7)
	img, err := fm.Decode(levels[0], 4, 4, bitmapdecode.Tight)
	if err != nil {
		t.Fatal(err)
	}
	if img.Pix[0] < 250 || img.Pix[1] > 5 || img.Pix[2] > 5 {
		t.Errorf("BC1 red as BC7: %v", img.Pix[:4])
	}
	// A bitmap half as high as it is wide: 16 x 8, 8 x 4, 4 x 2, 2 x 1, 1 x 1.
	top, err := encodeBC(formatBC7, uni(16, 8, 200, 100, 50).Image)
	if err != nil {
		t.Fatal(err)
	}
	if f, err = surfaceBlocks(&BlocsBC{Format: formatBC7, Niveaux: []NiveauBC{{L: 16, H: 8, Octets: top}}}, false); err != nil {
		t.Fatal(err)
	}
	vk, side, levels = ktx2Lu(t, f)
	var sizes []int
	for _, l := range levels {
		sizes = append(sizes, len(l))
	}
	if h := binary.LittleEndian.Uint32(f[24:]); vk != vkBC7UNorm || side != 16 || h != 8 || !slices.Equal(sizes, []int{128, 32, 16, 16, 16}) {
		t.Fatalf("oblong: vk %d, %d x %d, levels of %v bytes", vk, side, h, sizes)
	}
	if img, err = fm.Decode(levels[4], 1, 1, bitmapdecode.Tight); err != nil {
		t.Fatal(err)
	}
	for i, want := range []int{200, 100, 50} {
		if d := int(img.Pix[i]) - want; d < -2 || d > 2 {
			t.Errorf("oblong: last level %v, want 200 100 50", img.Pix[:4])
		}
	}
}

// TestDemiImage: an image halves by squares of 2 x 2, one a single pixel wide or high by pairs.
func TestDemiImage(t *testing.T) {
	for _, c := range []struct{ l, h, dl, dh int }{{4, 2, 2, 1}, {2, 1, 1, 1}, {1, 2, 1, 1}, {1, 1, 1, 1}} {
		img := uni(c.l, c.h, 10, 20, 30).Image
		img.Pix[0] = 50 // one pixel of four, or of two
		out := demiImage(img)
		if out.Rect.Dx() != c.dl || out.Rect.Dy() != c.dh {
			t.Fatalf("%d x %d halves to %v", c.l, c.h, out.Rect)
		}
		want := map[int]uint8{8: 20, 2: 30, 1: 50}[c.l*c.h]
		if out.Pix[0] != want || out.Pix[1] != 20 {
			t.Errorf("%d x %d: %v, want red %d", c.l, c.h, out.Pix[:4], want)
		}
	}
}

// TestSurfaceImagesEncoded: a bitmap whose blocks do not pass is encoded once: a normal map of
// powers of two to signed BC5 here, any other image by the caller's encoder, from its PNG, or stored
// as that PNG.
func TestSurfaceImagesEncoded(t *testing.T) {
	var asked []bool
	s := &SurfaceImages{encode: func(data []byte, normal bool) ([]byte, string, error) {
		if _, err := png.Decode(bytes.NewReader(data)); err != nil {
			t.Errorf("not a PNG: %v", err)
		}
		asked = append(asked, normal)
		return []byte("encoded"), mimeKTX2, nil
	}}
	data, mime, err := s.encoded(surfaceImageKey{id: 1, normal: true}, *uni(8, 8, 128, 255, 0))
	if err != nil || mime != mimeKTX2 {
		t.Fatalf("normal: %s, %v", mime, err)
	}
	vk, side, levels := ktx2Lu(t, data)
	if vk != vkBC5SNorm || side != 8 || len(levels) != 4 || len(asked) != 0 {
		t.Errorf("normal: vk %d, side %d, %d levels, encoder asked %v", vk, side, len(levels), asked)
	}
	fm, _ := bitmapdecode.Lookup(formatBC5S)
	img, err := fm.Decode(levels[0], 8, 8, bitmapdecode.Tight)
	if err != nil {
		t.Fatal(err)
	}
	if img.Pix[1] > 1 { // green 255 in the game's frame is -1 in glTF's
		t.Errorf("green not turned: %v", img.Pix[:4])
	}
	if data, mime, err = s.encoded(surfaceImageKey{id: 2, normal: true}, *uni(8, 4, 128, 128, 0)); err != nil || mime != mimeKTX2 {
		t.Fatalf("oblong normal: %s %v", mime, err)
	}
	if vk, side, levels = ktx2Lu(t, data); vk != vkBC5SNorm || side != 8 || len(levels) != 4 || len(asked) != 0 {
		t.Errorf("oblong normal: vk %d, side %d, %d levels, encoder asked %v", vk, side, len(levels), asked)
	}
	if data, mime, err = s.encoded(surfaceImageKey{id: 2, normal: true}, *uni(12, 8, 128, 128, 0)); err != nil || mime != mimeKTX2 || string(data) != "encoded" {
		t.Errorf("normal 12 wide: %q %s %v", data, mime, err)
	}
	if data, mime, err = s.encoded(surfaceImageKey{id: 3}, *uni(8, 8, 1, 2, 3)); err != nil || mime != mimeKTX2 || string(data) != "encoded" {
		t.Errorf("mask: %q %s %v", data, mime, err)
	}
	if len(asked) != 2 || !asked[0] || asked[1] {
		t.Errorf("encoder asked %v", asked)
	}
	s.encode = nil
	if data, mime, err = s.encoded(surfaceImageKey{id: 3}, *uni(8, 8, 1, 2, 3)); err != nil || mime != mimePNG || len(data) == 0 {
		t.Errorf("mask without an encoder: %s %v", mime, err)
	}
}

// stored is a SurfaceImages whose images were all read before.
func stored(images map[surfaceImageKey]string) *SurfaceImages {
	s := &SurfaceImages{images: map[surfaceImageKey]*surfaceImage{}}
	for k, uri := range images {
		im := &surfaceImage{uri: uri, mime: mimeKTX2}
		im.once.Do(func() {})
		s.images[k] = im
	}
	return s
}

// TestSurfacesStockeesGLB: a painted surface whose images are stored names their files, holds no
// image of its own, and keeps the extras the viewer reads; two materials share an image's texture.
func TestSurfacesStockeesGLB(t *testing.T) {
	m := modeleTexture()
	mm := m.Maillage
	mm.SurfacesBrutes = true
	mm.TexturesCouches = map[uint32]Texture{}
	mm.Materiaux[0xA].Surface.MasqueB = 4
	mm.Materiaux[0xB] = Materiau{ID: 0xB, Surface: &SurfaceDure{MasqueA: 1, ASG: 5, Normale: 3}}
	mm.Structure.Indices[0xB] = []uint32{0, 2, 1}
	mm.surfaceCote = 512
	mm.surfaceImages = stored(map[surfaceImageKey]string{
		{1, 512, false}: "one.ktx2", {2, 512, false}: "two.ktx2", {3, 512, true}: "three.ktx2",
		{4, 512, false}: "", {5, 512, false}: "one.ktx2", // the empty image; and the same bytes as bitmap 1
	})
	var buf bytes.Buffer
	if err := EcritGLBPeau(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	doc, _, err := ouvreGLB(buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	images, _ := doc["images"].([]any)
	if len(images) != 3 {
		t.Fatalf("%d images: %v", len(images), images)
	}
	names := map[string]bool{}
	for _, im := range images {
		img, _ := im.(map[string]any)
		if _, held := img["bufferView"]; held || img["mimeType"] != mimeKTX2 {
			t.Errorf("image %v", img)
		}
		uri, _ := img["uri"].(string)
		names[uri] = true
	}
	if !names["one.ktx2"] || !names["two.ktx2"] || !names["three.ktx2"] {
		t.Errorf("files %v", names)
	}
	textures, _ := doc["textures"].([]any)
	file := func(rank any) string {
		n, ok := entier(rank)
		if !ok || n < 0 {
			return ""
		}
		tex, _ := textures[n].(map[string]any)
		ext, _ := tex["extensions"].(map[string]any)
		basisu, _ := ext[extBasisu].(map[string]any)
		src, ok := entier(basisu["source"])
		if !ok {
			t.Fatalf("texture %v without its KTX2 source", tex)
		}
		img, _ := images[src].(map[string]any)
		uri, _ := img["uri"].(string)
		return uri
	}
	mats, _ := doc["materials"].([]any)
	if len(mats) != 2 {
		t.Fatalf("%d materials", len(mats))
	}
	for _, mt := range mats {
		mat, _ := mt.(map[string]any)
		extras, _ := mat["extras"].(map[string]any)
		brute, _ := extras[CleSurfaceBrute].(map[string]any)
		normal, _ := mat["normalTexture"].(map[string]any)
		want := map[string]string{"asg": "two.ktx2", "masque0": "one.ktx2", "masque1": ""}
		if extras["id"] == json.Number("11") {
			want["asg"] = "one.ktx2"
		}
		for cle, uri := range want {
			if got := file(brute[cle]); got != uri {
				t.Errorf("material %v %s: %q, want %q", extras["id"], cle, got, uri)
			}
		}
		if file(normal["index"]) != "three.ktx2" {
			t.Errorf("material %v normal: %v", extras["id"], normal)
		}
		if b, _ := brute["bitmaps"].(map[string]any); b["masque0"] != json.Number("1") {
			t.Errorf("material %v bitmaps %v", extras["id"], b)
		}
	}
	used, _ := doc["extensionsUsed"].([]any)
	n := 0
	for _, e := range used {
		if e == extBasisu {
			n++
		}
	}
	if n != 1 {
		t.Errorf("extensionsUsed %v", used)
	}
	if got := mm.surfaceImages.Stats().Uses; got != 7 {
		t.Errorf("%d uses, want 7 (two materials of three images and a normal map, one mask unbound)", got)
	}
}

// TestHardSurfaceMaterials: the drawn, opaque hard surfaces of the model, sorted.
func TestHardSurfaceMaterials(t *testing.T) {
	surface := &SurfaceDure{ASG: 1}
	m := &MaillageMonde{
		Structure: GroupeMaillage{Indices: map[uint32][]uint32{9: {0, 1, 2}, 3: {0, 1, 2}, 4: {0, 1, 2}, 5: {}, 7: {0, 1, 2}}},
		Decor:     GroupeMaillage{Indices: map[uint32][]uint32{9: {0, 1, 2}, 2: {0, 1, 2}}},
		Materiaux: map[uint32]Materiau{
			9: {ID: 9, Surface: surface}, 3: {ID: 3, Surface: surface}, 2: {ID: 2, Surface: surface},
			4: {ID: 4, Surface: surface, Melange: MelangeAdditif}, // see-through
			5: {ID: 5, Surface: surface},                          // no triangle
			7: {ID: 7},                                            // not a hard surface
		},
	}
	got := m.HardSurfaceMaterials()
	if len(got) != 3 || got[0] != 2 || got[1] != 3 || got[2] != 9 {
		t.Errorf("materials %v, want [2 3 9]", got)
	}
}
