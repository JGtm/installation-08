// Package himap — glb_masques.go : les masques de decoupe dans le GLB.
//
// Un materiau a decoupe devient un materiau glTF `MASK` : sa texture de couleur de base porte
// un gris uniforme et, en alpha, le masque du jeu deja regle (a^Puissance + Ajout) ; le seuil
// est `alphaCutoff`, la transformation des coordonnees passe par `KHR_texture_transform`.
// Un lecteur generique montre donc les trous, et un lancer de rayon peut les lire.
package himap

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"math"
)

const (
	glRepeat            = 10497
	glLinear            = 9729
	glLinearMipmapLin   = 9987
	extTextureTransform = "KHR_texture_transform"
	grisMasque          = 179 // 0,7 en octet : le meme gris que les materiaux opaques
)

type gltfTexture struct {
	Sampler int `json:"sampler"`
	Source  int `json:"source"`
	// Extensions (LOCAL-CHANGE (infinite-theater-3d, onyx)): KHR_texture_basisu naming a KTX2 image
	// of the game's blocks (blocs_bc.go); Source names the same image.
	Extensions map[string]any `json:"extensions,omitempty"`
}

type gltfImage struct {
	BufferView int    `json:"bufferView"`
	MimeType   string `json:"mimeType"`
	// URI (LOCAL-CHANGE (infinite-theater-3d)): the file beside the GLB that holds the image
	// (surface_images.go), in place of a buffer view.
	URI string `json:"-"`
}

// MarshalJSON writes an image as its buffer view, or as its URI when it has one.
func (im gltfImage) MarshalJSON() ([]byte, error) {
	if im.URI != "" {
		return json.Marshal(struct {
			URI      string `json:"uri"`
			MimeType string `json:"mimeType"`
		}{im.URI, im.MimeType})
	}
	return json.Marshal(struct {
		BufferView int    `json:"bufferView"`
		MimeType   string `json:"mimeType"`
	}{im.BufferView, im.MimeType})
}

type gltfSampler struct {
	MagFilter int `json:"magFilter"`
	MinFilter int `json:"minFilter"`
	WrapS     int `json:"wrapS"`
	WrapT     int `json:"wrapT"`
}

type gltfTextureInfo struct {
	Index      int            `json:"index"`
	TexCoord   int            `json:"texCoord,omitempty"`
	Extensions map[string]any `json:"extensions,omitempty"`
}

// cleMasque : une image par couple (bitmap, reglage) ; deux materiaux qui partagent les deux
// partagent l'image.
type cleMasque struct {
	bitmap           uint32
	puissance, ajout float32
}

// masquesGLB accumule les images de masque d'un export.
type masquesGLB struct {
	images map[cleMasque]int
}

// applique fait de g un materiau `MASK` lisant le masque t avec le reglage de d.
func (mg *masquesGLB) applique(doc *gltfDoc, bin *tamponGLB, g *gltfMaterial, d *Decoupe, t Texture) error {
	if mg.images == nil {
		mg.images = map[cleMasque]int{}
	}
	cle := cleMasque{d.Bitmap, d.Puissance, d.Ajout}
	tex, ok := mg.images[cle]
	if !ok {
		// LOCAL-CHANGE (infinite-theater-3d): made and encoded beside the other pictures.
		enc := doc.encodeurPNG()
		tex = doc.ajouteImageDifferee(func() ([]byte, error) {
			var b bytes.Buffer
			err := encodeMasque(&b, enc, t, d)
			return b.Bytes(), err
		}, mimePNG)
		mg.images[cle] = tex
	}
	seuil := d.Seuil
	g.AlphaMode, g.AlphaCutoff = "MASK", &seuil
	g.PBR.BaseColorFactor = [4]float32{1, 1, 1, 1}
	g.PBR.BaseColorTexture = &gltfTextureInfo{Index: tex, Extensions: map[string]any{
		extTextureTransform: map[string]any{"offset": d.Decalage, "scale": d.Echelle},
	}}
	g.Extras["decoupe"] = map[string]any{"bitmap": d.Bitmap, "seuil": d.Seuil}
	return nil
}

// canalOctet (LOCAL-CHANGE (infinite-theater-3d, onyx)): Decoupe.Canal's explicit channel as a
// byte offset within an NRGBA pixel (0=R, 1=G, 2=B, 3=A); -1 when Canal is unset (0, its zero
// value), for a caller that still picks by the old heuristic.
func canalOctet(canal int) int {
	if canal >= canalRouge && canal <= canalAlpha {
		return canal - canalRouge
	}
	return -1
}

// encodeMasque ecrit le masque en PNG : gris uniforme, alpha = valeur reglee du masque. La
// valeur est le canal explicite de `d` (decoupeGenerique) s'il y en a un, sinon R pour un format
// a un canal ou une texture sans alpha, A sinon.
func encodeMasque(w *bytes.Buffer, enc *png.Encoder, t Texture, d *Decoupe) error {
	src := t.Image
	canal := canalOctet(d.Canal)
	if canal < 0 {
		canal = 3
		if t.Monocanal || alphaPlein(src) {
			canal = 0
		}
	}
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		a := float64(src.Pix[i+canal]) / 255
		a = math.Pow(a, float64(d.Puissance)) + float64(d.Ajout)
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2] = grisMasque, grisMasque, grisMasque
		dst.Pix[i+3] = uint8(math.Round(255 * min(max(a, 0), 1)))
	}
	return enc.Encode(w, dst)
}

// alphaTranche (LOCAL-CHANGE (infinite-theater-3d)) : img's alpha crosses the cut threshold
// `seuil` (0..1): some pixels are thrown away and some kept. An alpha entirely on one side cuts
// nothing, or the whole surface (an unused channel: Fortress's Forge walls carry an ASG alpha of
// 0 to 4 out of 255).
func alphaTranche(img *image.NRGBA, seuil float32) bool {
	return alphaTrancheCanal(img, seuil, 3)
}

// alphaTrancheCanal (LOCAL-CHANGE (infinite-theater-3d, onyx)): alphaTranche read on an explicit
// NRGBA byte offset (0..3) instead of always the alpha byte, for decoupeGenerique's non-alpha
// channels (grayscale_map.b, macro_transparency_map.g).
func alphaTrancheCanal(img *image.NRGBA, seuil float32, canal int) bool {
	jetes, gardes := false, false
	for i := canal; i < len(img.Pix); i += 4 {
		if float32(img.Pix[i])/255 < seuil {
			jetes = true
		} else {
			gardes = true
		}
		if jetes && gardes {
			return true
		}
	}
	return false
}

// alphaTrancheDecoupe (LOCAL-CHANGE (infinite-theater-3d, onyx)) : alphaTranche on the value the
// cut compares, the alpha byte couleurMasque writes (a^Puissance + Ajout, clamped to 0..1); the
// same answer as alphaTranche(img, d.Seuil) for a power of 1 and an add of 0. Reads d.Canal's
// explicit channel when decoupeGenerique set one, the alpha byte otherwise (canalOctet).
func alphaTrancheDecoupe(img *image.NRGBA, d *Decoupe) bool {
	canal := canalOctet(d.Canal)
	if canal < 0 {
		canal = 3
	}
	if d.Puissance == 1 && d.Ajout == 0 {
		return alphaTrancheCanal(img, d.Seuil, canal)
	}
	var jete [256]bool
	for v := range jete {
		a := math.Pow(float64(v)/255, float64(d.Puissance)) + float64(d.Ajout)
		jete[v] = float32(math.Round(255*min(max(a, 0), 1)))/255 < d.Seuil
	}
	jetes, gardes := false, false
	for i := canal; i < len(img.Pix); i += 4 {
		if jete[img.Pix[i]] {
			jetes = true
		} else {
			gardes = true
		}
		if jetes && gardes {
			return true
		}
	}
	return false
}

func alphaPlein(img *image.NRGBA) bool {
	for i := 3; i < len(img.Pix); i += 4 {
		if img.Pix[i] != 255 {
			return false
		}
	}
	return true
}
