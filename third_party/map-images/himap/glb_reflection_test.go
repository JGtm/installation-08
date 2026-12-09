// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library (85a64c2).

package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	_ "image/png"
	"testing"
)

// solidFace returns a size x size NRGBA image filled with one color, so stacked faces can be told
// apart by the pixel they decode back to.
func solidFace(size int, c color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			img.Set(x, y, c)
		}
	}
	return img
}

// TestStackFaces : les six faces sortent dans une image verticale, chacune a sa taille, dans
// l'ordre three.js (cube_remap.go's threeFaceOrder, pas l'ordre d'entree brut), pixel pour pixel.
func TestStackFaces(t *testing.T) {
	colors := []color.NRGBA{{255, 0, 0, 255}, {0, 255, 0, 255}, {0, 0, 255, 255}, {255, 255, 0, 255}, {0, 255, 255, 255}, {255, 0, 255, 255}}
	var faces [CubeFaceCount]*image.NRGBA
	for i, c := range colors {
		faces[i] = solidFace(4, c)
	}
	out := stackFaces(faces)
	if out == nil || out.Rect.Dx() != 4 || out.Rect.Dy() != 4*CubeFaceCount {
		t.Fatalf("stacked image: %+v", out)
	}
	for slot, raw := range threeFaceOrder {
		got := out.NRGBAAt(2, slot*4+2)
		if got != colors[raw] {
			t.Fatalf("strip slot %d (raw face %d): pixel %v, want %v", slot, raw, got, colors[raw])
		}
	}
}

// TestStackFacesMismatchedSize : une face d'une autre taille que les autres est laissee noire
// (transparente), pas une erreur ; les cinq autres restent lisibles. La face brute 4 (strip slot 2,
// threeFaceOrder) porte la mauvaise taille.
func TestStackFacesMismatchedSize(t *testing.T) {
	var faces [CubeFaceCount]*image.NRGBA
	for i := range faces {
		faces[i] = solidFace(4, color.NRGBA{10, 20, 30, 255})
	}
	faces[4] = solidFace(2, color.NRGBA{255, 255, 255, 255}) // wrong size for this strip
	out := stackFaces(faces)
	if out == nil || out.Rect.Dx() != 4 || out.Rect.Dy() != 4*CubeFaceCount {
		t.Fatalf("stacked image: %+v", out)
	}
	if got := out.NRGBAAt(2, 2*4+2); got != (color.NRGBA{}) {
		t.Fatalf("mismatched face: pixel %v, want zero", got)
	}
	if got := out.NRGBAAt(2, 0*4+2); got != (color.NRGBA{10, 20, 30, 255}) {
		t.Fatalf("strip slot 0: pixel %v", got)
	}
}

// gltfBin unmarshals a GLB's JSON chunk into v and returns the binary chunk's bytes, so a test can
// read a bufferView without depending on every gltfDoc field's own JSON tags.
func gltfBin(t *testing.T, b []byte, v any) []byte {
	t.Helper()
	lenJSON := int(binary.LittleEndian.Uint32(b[12:]))
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), v); err != nil {
		t.Fatal(err)
	}
	return b[20+lenJSON+8:]
}

// decodeStrip decodes the PNG at textures[texIdx]'s image, from a GLB's own bufferViews/images.
func decodeStrip(t *testing.T, bin []byte, bufferViews []struct {
	ByteOffset int `json:"byteOffset"`
	ByteLength int `json:"byteLength"`
}, images []gltfImage, textures []struct{ Source int }, texIdx int) image.Image {
	t.Helper()
	src := images[textures[texIdx].Source]
	bv := bufferViews[src.BufferView]
	data := bin[bv.ByteOffset : bv.ByteOffset+bv.ByteLength]
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

// TestEcritGLBReflexions : chaque sonde decodable sort dans scenes[0].extras.levelupReflections
// (un tableau, pas un objet unique), sa position et une texture dont l'image decode, pixel pour
// pixel, les six faces empilees dans l'ordre three.js (threeFaceOrder). Un materiau dessine par un
// triangle proche de la sonde 1 porte son indice dans ses propres extras.
func TestEcritGLBReflexions(t *testing.T) {
	faceSet := func(base int) [CubeFaceCount]*image.NRGBA {
		var faces [CubeFaceCount]*image.NRGBA
		for i := range faces {
			faces[i] = solidFace(2, color.NRGBA{uint8(base + i*10), 0, 0, 255})
		}
		return faces
	}
	m := &MaillageMonde{
		// Two triangles far apart; triangle 0 (near the origin) should pick probe 0 (at the origin),
		// triangle 1 (near [100,0,0]) should pick probe 1.
		Structure: GroupeMaillage{
			Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0, 100, 0, 0, 101, 0, 0, 100, 1, 0},
			Indices: map[uint32][]uint32{7: {0, 1, 2}, 9: {3, 4, 5}},
		},
		Reflexions: []ProbeReflexion{
			{Position: [3]float64{0, 0, 0}, Faces: faceSet(0)},
			{Position: [3]float64{100, 0, 0}, Faces: faceSet(1)},
		},
	}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	var doc struct {
		Scenes []struct {
			Extras struct {
				Reflections []struct {
					Position [3]float64 `json:"position"`
					Texture  int        `json:"texture"`
				} `json:"levelupReflections"`
			} `json:"extras"`
		} `json:"scenes"`
		Materials []struct {
			Extras struct {
				ID              uint32 `json:"id"`
				ReflectionProbe *int   `json:"reflectionProbe"`
			} `json:"extras"`
		} `json:"materials"`
		BufferViews []struct {
			ByteOffset int `json:"byteOffset"`
			ByteLength int `json:"byteLength"`
		} `json:"bufferViews"`
		Textures []struct{ Source int } `json:"textures"`
		Images   []gltfImage            `json:"images"`
	}
	bin := gltfBin(t, b, &doc)
	refs := doc.Scenes[0].Extras.Reflections
	if len(refs) != 2 {
		t.Fatalf("levelupReflections: %d entries, want 2", len(refs))
	}
	if refs[0].Position != [3]float64{0, 0, 0} || refs[1].Position != [3]float64{100, 0, 0} {
		t.Fatalf("positions: %v, %v", refs[0].Position, refs[1].Position)
	}
	for i, r := range refs {
		img := decodeStrip(t, bin, doc.BufferViews, doc.Images, doc.Textures, r.Texture)
		if img.Bounds().Dx() != 2 || img.Bounds().Dy() != 2*CubeFaceCount {
			t.Fatalf("probe %d decoded strip: %v", i, img.Bounds())
		}
		for slot, raw := range threeFaceOrder {
			red, g, b2, _ := img.At(1, slot*2+1).RGBA()
			if uint8(red>>8) != uint8(i+raw*10) || g != 0 || b2 != 0 {
				t.Fatalf("probe %d strip slot %d (raw face %d): %d %d %d", i, slot, raw, red>>8, g>>8, b2>>8)
			}
		}
	}
	// Materials 7 and 9 should each carry the probe index nearest their own triangle.
	var mat7, mat9 *int
	for _, mat := range doc.Materials {
		switch mat.Extras.ID {
		case 7:
			mat7 = mat.Extras.ReflectionProbe
		case 9:
			mat9 = mat.Extras.ReflectionProbe
		}
	}
	if mat7 == nil || *mat7 != 0 {
		t.Fatalf("material 7 (near probe 0): reflectionProbe %v", mat7)
	}
	if mat9 == nil || *mat9 != 1 {
		t.Fatalf("material 9 (near probe 1): reflectionProbe %v", mat9)
	}
}
