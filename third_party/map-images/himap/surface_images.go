// LOCAL-CHANGE (infinite-theater-3d): surface_images.go — the raw images of a library's painted hard
// surfaces (armor, arms, weapons), each stored once for the whole build, as the game's own blocks.
//
// A painted surface publishes its ASG, its two masks and its normal map as they are
// (glb_surfaces_brutes.go). Each GLB that named one decoded it to pixels, encoded those to PNG and
// had them encoded again to a GPU format: 95% of the first-person library's processor time, for
// 1,153 bitmaps and their normal maps named 5,578 times (measured 2026-12-26). Here a bitmap is read
// once for the build and put in a file beside the GLBs, which name it by its URI:
//
//   - stored by the game as BC7, or as BC1 (converted block for block, bc1_bc7.go): BC7, linear;
//   - a normal map stored as signed BC5: signed BC5, its green turned for glTF inside the blocks
//     (retourneVertBC5S). Two channels: the reader rebuilds Z, which the game does as well;
//   - anything else (another format, or a side that is no power of two): decoded as before (PNGBrut,
//     normaleGLTF) and encoded once.
//
// The mip levels are then the game's own down to 128, where an encoder halved the level read.
//
// The hard surfaces the writer bakes (glb_surface.go) read the same bitmaps as pixels, on demand
// (texturesSurface): a model of such a build carries neither in MaillageMonde.TexturesCouches.
package himap

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"log/slog"
	"slices"
	"sync"
)

// EncodeSurface encodes the PNG of a painted surface's image the game's blocks could not give
// (normal: a normal map) to what the depot stores, and returns its MIME type.
type EncodeSurface func(png []byte, normal bool) (data []byte, mime string, err error)

// SurfaceImages stores a library build's painted surface images, once each. Safe for concurrent use.
type SurfaceImages struct {
	idx    *ModuleIndex
	store  DepotImage
	encode EncodeSurface

	mu     sync.Mutex
	images map[surfaceImageKey]*surfaceImage
	stats  SurfaceImageStats
}

// surfaceImageKey: one stored image is one bitmap, at the side it is read at, in one use.
type surfaceImageKey struct {
	id     uint32
	side   int
	normal bool
}

// surfaceImage is one stored image; uri is "" for a bitmap a surface publishes as absent: one that
// cannot be read, or the game's empty image (imageVide).
type surfaceImage struct {
	once sync.Once
	uri  string
	mime string
	err  error
}

// SurfaceImageStats counts a build's stored images by how they went out.
type SurfaceImageStats struct {
	Uses       int // images named by the GLBs
	BC7        int // the game's BC7 blocks
	BC1        int // the game's BC1 blocks, as BC7
	BC5        int // the game's signed BC5 normal maps
	Encoded    int // masks in another format, encoded
	Normals    int // normal maps in another format, encoded
	Empty      int // the game's one-pixel empty image
	Unreadable int
	// Formats counts the images encoded by the game's format number (bitmapdecode).
	Formats map[int]int
}

// SurfaceImages makes every model read from here on put the images of its painted hard surfaces in
// store, once each for the whole arsenal, and name them by URI instead of carrying them; encode takes
// the ones the game's blocks cannot give (nil: they are stored as PNG).
func (a *Arsenal) SurfaceImages(store DepotImage, encode EncodeSurface) *SurfaceImages {
	a.surfaceImages = &SurfaceImages{idx: a.geo, store: store, encode: encode, images: map[surfaceImageKey]*surfaceImage{},
		stats: SurfaceImageStats{Formats: map[int]int{}}}
	return a.surfaceImages
}

// Stats is the count of the images stored so far.
func (s *SurfaceImages) Stats() SurfaceImageStats {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.stats
	out.Formats = map[int]int{}
	for f, n := range s.stats.Formats {
		out.Formats[f] = n
	}
	return out
}

// count changes the stats under the lock.
func (s *SurfaceImages) count(f func(*SurfaceImageStats)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.stats)
}

// image is bitmap id read at side and stored; its uri is "" when the surface publishes none. The
// first caller reads and stores it, the others wait for it.
func (s *SurfaceImages) image(id uint32, side int, normal bool) (*surfaceImage, error) {
	if id == 0 {
		return &surfaceImage{}, nil
	}
	k := surfaceImageKey{id, side, normal}
	s.mu.Lock()
	s.stats.Uses++
	im := s.images[k]
	if im == nil {
		im = &surfaceImage{}
		s.images[k] = im
	}
	s.mu.Unlock()
	im.once.Do(func() {
		data, mime, err := s.read(k)
		if err != nil || data == nil {
			im.err = err
			return
		}
		im.mime = mime
		if im.uri, err = s.store(data, mime); err != nil {
			im.err = fmt.Errorf("surface image %08x: %w", id, err)
		}
	})
	return im, im.err
}

// read is the bytes to store for k and their MIME type; nil for a bitmap published as absent.
func (s *SurfaceImages) read(k surfaceImageKey) ([]byte, string, error) {
	b, _, err := litBlocsBC(s.idx, k.id, k.side, true)
	if err == nil && b != nil && (b.Format == formatBC5S) == k.normal {
		data, err := surfaceBlocks(b, k.normal)
		if err != nil {
			return nil, "", fmt.Errorf("surface image %08x: %w", k.id, err)
		}
		s.count(func(st *SurfaceImageStats) {
			switch {
			case k.normal:
				st.BC5++
			case b.DeBC1():
				st.BC1++
			default:
				st.BC7++
			}
		})
		return data, mimeKTX2, nil
	}
	t, err := LitBitmap(s.idx, k.id, k.side)
	if err != nil {
		slog.Warn("unreadable texture", "role", "surface dure", "bitmap", fmt.Sprintf("%08x", k.id), "err", err)
		s.count(func(st *SurfaceImageStats) { st.Unreadable++ })
		return nil, "", nil
	}
	if !k.normal && imageVide(t) {
		s.count(func(st *SurfaceImageStats) { st.Empty++ })
		return nil, "", nil
	}
	format := bitmapFormat(s.idx, k.id)
	s.count(func(st *SurfaceImageStats) {
		st.Formats[format]++
		if k.normal {
			st.Normals++
		} else {
			st.Encoded++
		}
	})
	return s.encoded(k, t)
}

// encoded is the stored form of a bitmap whose blocks do not pass: a normal map whose sides are
// powers of two as signed BC5, like the game's own, so that the pieces of one draw share a texture
// array; any other image through encode.
func (s *SurfaceImages) encoded(k surfaceImageKey, t Texture) ([]byte, string, error) {
	var data []byte
	if k.normal {
		img := normaleGLTF(t.Image)
		if puissanceDe2(img.Rect.Dx()) && puissanceDe2(img.Rect.Dy()) {
			b, err := blocksOfImage(img, formatBC5S)
			if err != nil {
				return nil, "", fmt.Errorf("normal %08x: %w", k.id, err)
			}
			return ktx2BC(b, vkBC5SNorm), mimeKTX2, nil
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return nil, "", fmt.Errorf("normal %08x: %w", k.id, err)
		}
		data = buf.Bytes()
	} else {
		var err error
		if data, err = PNGBrut(t); err != nil {
			return nil, "", fmt.Errorf("raw image %08x: %w", k.id, err)
		}
	}
	if s.encode == nil {
		return data, mimePNG, nil
	}
	data, mime, err := s.encode(data, k.normal)
	if err != nil {
		return nil, "", fmt.Errorf("surface image %08x: %w", k.id, err)
	}
	return data, mime, nil
}

// surfaceBlocks is the KTX2 file of a painted surface's bitmap from the game's blocks: linear BC7
// (data, whatever curve the bitmap names, as the PNG path had it), or signed BC5 with its green
// turned for a normal map.
func surfaceBlocks(b *BlocsBC, normal bool) ([]byte, error) {
	out, err := b.Sortie()
	if err != nil {
		return nil, err
	}
	if !normal {
		return ktx2BC(out, vkBC7UNorm), nil
	}
	for _, n := range out.Niveaux { // the levels are this read's own copies (litBlocsBC)
		retourneVertBC5S(n.Octets)
	}
	return ktx2BC(out, vkBC5SNorm), nil
}

// blocksOfImage encodes img and its halves down to 1 x 1 (img: both sides a power of two).
func blocksOfImage(img *image.NRGBA, format int) (*BlocsBC, error) {
	b := &BlocsBC{Format: format}
	for {
		octets, err := encodeBC(format, img)
		if err != nil {
			return nil, err
		}
		b.Niveaux = append(b.Niveaux, NiveauBC{L: img.Rect.Dx(), H: img.Rect.Dy(), Octets: octets})
		if max(img.Rect.Dx(), img.Rect.Dy()) <= 1 {
			return b, nil
		}
		img = demiImage(img)
	}
}

// bitmapFormat is the game's format number of bitmap id, -1 when its tag cannot be read.
func bitmapFormat(idx *ModuleIndex, id uint32) int {
	m, f, ok := idx.entree(id)
	if !ok {
		return -1
	}
	brut, err := m.Extract(f)
	if err != nil {
		return -1
	}
	if n := f.HeaderSize + f.TagDataSize; n > 0 && n <= len(brut) {
		brut = brut[:n]
	}
	e, err := litEnteteBitmap(brut)
	if err != nil {
		return -1
	}
	return e.format
}

// The index of each texel of a signed BC4 block once its two ends are negated and swapped: the
// value at the index is then the opposite of the one it was. ordreBC4S8: first end above the second,
// six values between them. ordreBC4S6: four between them, then -1 and 1.
var (
	ordreBC4S8 = [8]uint64{1, 0, 7, 6, 5, 4, 3, 2}
	ordreBC4S6 = [8]uint64{1, 0, 5, 4, 3, 2, 7, 6}
)

// retourneVertBC5S negates the green of every signed BC5 block of octets in place, without decoding:
// the game's normal maps point Y the other way from glTF's (normaleGLTF does it on pixels).
func retourneVertBC5S(octets []byte) {
	for o := 0; o+16 <= len(octets); o += 16 {
		v := octets[o+8 : o+16]
		e0, e1 := int(int8(v[0])), int(int8(v[1]))
		huit := e0 > e1
		n0, n1 := -max(e1, -127), -max(e0, -127) // -128 is -127 too: both are -1
		v[0], v[1] = byte(int8(n0)), byte(int8(n1))
		if huit && n0 <= n1 { // -127 and -128: every value was -1, and the ends no longer say "eight"
			clear(v[2:8])
			continue
		}
		ordre := &ordreBC4S6
		if huit {
			ordre = &ordreBC4S8
		}
		var bits, out uint64
		for i := range 6 {
			bits |= uint64(v[2+i]) << (8 * i)
		}
		for t := 0; t < 48; t += 3 {
			out |= ordre[bits>>t&7] << t
		}
		for i := range 6 {
			v[2+i] = byte(out >> (8 * i))
		}
	}
}

// appliqueStockees is applique for a model whose surface images are stored (SurfaceImages): the same
// extras and the same slots, the textures naming the files.
func (sb *surfacesBrutesGLB) appliqueStockees(doc *gltfDoc, g *gltfMaterial, s *SurfaceDure, images *SurfaceImages, side int) error {
	if sb.stockees == nil {
		sb.stockees = map[string]int{}
	}
	rank := func(id uint32, normal bool) (int, error) {
		im, err := images.image(id, side, normal)
		if err != nil || im.uri == "" {
			return -1, err
		}
		if r, ok := sb.stockees[im.uri]; ok {
			return r, nil
		}
		r := ajouteImageStockee(doc, im.uri, im.mime)
		sb.stockees[im.uri] = r
		return r, nil
	}
	rangs, bitmaps := map[string]any{}, map[string]any{}
	for _, im := range []struct {
		cle string
		id  uint32
	}{{"asg", s.ASG}, {"masque0", s.MasqueA}, {"masque1", s.MasqueB}} {
		bitmaps[im.cle] = im.id
		r, err := rank(im.id, false)
		if err != nil {
			return err
		}
		rangs[im.cle] = r
	}
	rangs["bitmaps"] = bitmaps
	g.PBR.BaseColorFactor = [4]float32{1, 1, 1, 1}
	g.PBR.MetallicFactor, g.PBR.RoughnessFactor = 0, 1
	g.Extras[CleSurfaceBrute] = rangs
	n, err := rank(s.Normale, true)
	if err != nil || n < 0 {
		return err
	}
	g.NormalTexture = &gltfTextureInfo{Index: n}
	return nil
}

// ajouteImageStockee is ajouteImage for an image in a file beside the GLB.
func ajouteImageStockee(doc *gltfDoc, uri, mime string) int {
	if len(doc.Samplers) == 0 {
		doc.Samplers = []gltfSampler{{MagFilter: glLinear, MinFilter: glLinearMipmapLin, WrapS: glRepeat, WrapT: glRepeat}}
		doc.ExtUsed = append(doc.ExtUsed, extTextureTransform)
	}
	doc.Images = append(doc.Images, gltfImage{URI: uri, MimeType: mime})
	source := len(doc.Images) - 1
	t := gltfTexture{Sampler: 0, Source: source}
	if mime == mimeKTX2 {
		t.Extensions = map[string]any{extBasisu: map[string]any{"source": source}}
		if !slices.Contains(doc.ExtUsed, extBasisu) {
			doc.ExtUsed = append(doc.ExtUsed, extBasisu)
		}
	}
	doc.Textures = append(doc.Textures, t)
	return len(doc.Textures) - 1
}

// texturesSurface is the table a baked hard surface reads its images from: the model's own, or, for a
// model whose painted surfaces are stored (resoutTextures then reads none of them), the material's
// images read here: the ones resoutTextures reads, at the same sides.
func (e *ecrivainMateriaux) texturesSurface(s *SurfaceDure) map[uint32]Texture {
	if e.m.surfaceImages == nil {
		return e.m.TexturesCouches
	}
	if e.surfacesLues == nil {
		e.surfacesLues = map[surfaceImageKey]*Texture{}
	}
	out := map[uint32]Texture{}
	read := func(ids []uint32, side int) {
		for _, id := range ids {
			k := surfaceImageKey{id: id, side: side}
			t, seen := e.surfacesLues[k]
			if !seen {
				if lue, err := LitBitmap(e.m.surfaceImages.idx, id, side); err == nil {
					t = &lue
				} else {
					slog.Warn("unreadable texture", "role", "surface dure", "bitmap", fmt.Sprintf("%08x", id), "err", err)
				}
				e.surfacesLues[k] = t
			}
			if _, set := out[id]; t != nil && !set {
				out[id] = *t
			}
		}
	}
	read(s.bitmaps(), e.m.coteSurfaceDure())
	if !e.m.surfacesPeintes {
		read(s.bitmapsDegrades(), e.m.capsFor().Echantillon)
	}
	return out
}

// HardSurfaceMaterials is the GlobalIDs, sorted, of the materials the GLB writer writes as a hard
// surface (painted or baked): known before the write, so that a library asks its coating reference
// which of them it styles and writes the GLB once.
func (m *MaillageMonde) HardSurfaceMaterials() []uint32 {
	m.retireSansDessin()
	var out []uint32
	for _, g := range []*GroupeMaillage{&m.Structure, &m.Terrain, &m.Decor, &m.Ombre} {
		for id, ix := range g.Indices {
			if mat, ok := m.Materiaux[id]; ok && len(ix) > 0 && mat.Surface != nil && mat.Opaque() && !slices.Contains(out, id) {
				out = append(out, id)
			}
		}
	}
	slices.Sort(out)
	return out
}
