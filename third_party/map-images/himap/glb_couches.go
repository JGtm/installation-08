// Package himap — glb_couches.go : les couches des shaders de niveau dans le GLB.
//
// glTF ne sait pas empiler des couches sous un masque : le materiau porte en `extras.couches`
// de quoi le faire (index de textures du document, transformation, teintes LINEAIRES, mode de
// melange, opacite), et un lecteur qui le connait compose la couleur lui-meme :
//
//	couleur = couche 1 ; puis, pour k = 2..4 : couleur = melange(couleur, couche k, poids k)
//	poids 2, 3, 4 = R, V, B de l'image du masque macro (ses canaux V, B, A d'origine) x opacite
//	(LOCAL-CHANGE (infinite-theater-3d): a layer with `rang` r takes the weight of template
//	layer r + 1 and its height blend index, whatever its position in `couches`)
//	couche couleur = carte (sRGB) x teinte ; couche degrade = haut / milieu / bas selon le
//	rouge de son image (0 : bas, 0,5 : milieu, 1 : haut ; LOCAL-CHANGE (infinite-theater-3d):
//	corrected to Ekur's ColorMixer, the text said 0 : haut)
//	relief : `normale` (image tangente, X, Y, Z en R, V, B, convention DirectX : V vers le bas
//	de l'image), melangee de couche en couche avec les memes poids ; occlusion = vert de
//	l'image `controle` (1 sans controle), multipliee a la couleur
//	matiere : rugosite = bleu de l'image `controle` ; metal = son rouge pour une couche
//	`couleur` (0 pour un degrade, dont le rouge est le degrade)
//
// Image d'une carte de controle (rugosite, occlusion, hauteur, metal ou degrade en R, V, B, A
// d'origine) : R = l'alpha d'origine (ou le ROUGE d'origine pour une couche degrade dont
// l'indiceRouge est pose, les shaders de vegetation), V = l'occlusion, B = la rugosite ; la
// hauteur est dans l'alpha quand les parametres de hauteur sont declares. Une couche `rohg` pointe la meme image en `texture` et en `controle`.
//
// Masque macro sur `TEXCOORD_1`, couches sur le jeu `jeuCouches` (`TEXCOORD_2` pour un shader de
// niveau, `TEXCOORD_0` pour un diffus). LOCAL-CHANGE (infinite-theater-3d): a layer's
// `normaleMacro` / `controleMacro` lays its normal / control map on the mask's set, and
// `decoupeMasque` takes the cutout's alpha from the mask's alpha (Forge style materials,
// couches_style.go). Pour un lecteur generique, la
// couleur de base est la premiere couche seule : sa carte et sa teinte, ou le milieu de son
// degrade.
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"runtime" // LOCAL-CHANGE (infinite-theater-3d, onyx): worker pool size of ecritImagesDifferees
	"slices"  // LOCAL-CHANGE (infinite-theater-3d, onyx): blocs_bc.go's extension, once
	"sync"
)

const (
	qualiteJPEG   = 85
	jeuUVMacro    = 1
	mimeJPEG      = "image/jpeg"
	mimePNG       = "image/png"
	sorteCouleurG = "couleur"
	sorteDegradeG = "degrade"
)

// roleImage : ce qu'une image tire d'un bitmap.
type roleImage int

const (
	imageCouleur       roleImage = iota // RVB tel quel, sRGB
	imageControle                       // alpha, V, R ranges en R, V, B (format a un canal : R, 1, 0,6)
	imageControleRouge                  // R, V, B tels quels : le rouge porte le degrade, pas l'alpha
	// imageControleVert (LOCAL-CHANGE (infinite-theater-3d, onyx)): the GREEN carries the gradient
	// and the red the roughness (Couche.IndiceVert): R = green, V = 255 (no occlusion here), B = red.
	imageControleVert
	imageNormale // R, V tels quels, B = Z reconstruit
	imageMacro   // canaux V, B, A ranges en R, V, B
	imageControleHauteur
	imageMacroHauteur
	// imageCoh (LOCAL-CHANGE (infinite-theater-3d, onyx)): the base layer's coh height texture,
	// LINEAR data (height in blue, occlusion in green, curvature in red, opaque alpha). Exported
	// as a channel-preserving PNG, not a color.
	imageCoh
	// imageASG (LOCAL-CHANGE (infinite-theater-3d)): a Forge ASG texture read as a control map:
	// its red (ambient occlusion) in green, a middle roughness in blue, no metal.
	imageASG
	// imageEmissionAlpha (LOCAL-CHANGE (infinite-theater-3d)): a see-through emitter's picture,
	// its RGB times its alpha (what an additive blend adds), sRGB.
	imageEmissionAlpha
	// imageEmissionCanalBase .. imageEmissionCanalFin (LOCAL-CHANGE (infinite-theater-3d)):
	// coating mask channels (Emissif.CanalMasque in 1..7) extracted as greyscale sRGB PNG so glTF's
	// sRGB emissiveTexture decode recovers the linear Mask0/Mask1 channel weight across all RGB.
	imageEmissionCanalBase
	imageEmissionCanalFin = imageEmissionCanalBase + 6
)

// imageHologram (LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library e3eca56d):
// an energy blade's own Hologram texture, kept exact (all four channels, no remapping) as a PNG.
// The viewer's Hologram shader (energyField3d.ts) reads each channel for itself, the way
// infinite-library's viewer3d.js HOLOGRAM_FRAGMENT does; this role does no decoding onyx's other
// roles do for a layer (control-map channel swaps, premultiplied alpha, and so on).
const imageHologram roleImage = imageEmissionCanalFin + 1

// imageCouleurAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx)): a decal's color map with its own
// alpha kept (decalCouches, decal.go), as PNG: the JPEG of imageCouleur has no alpha, and Go's
// encoder premultiplies by it, so the decal's clear texels came out black.
const imageCouleurAlpha roleImage = imageHologram + 1

// imageEmissionMasqueVert (LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f):
// an alpha-blended hologram's picture (shdv 8d92ecba, DXIL shbc fa3ea30f): RGB as sRGB, alpha =
// linear(G) so WebGL/glTF normal blending matches SV_Target0.a = saturate(opacity * emissive_map.g), PNG.
const imageEmissionMasqueVert roleImage = imageCouleurAlpha + 1

// imageEmissionMasque (LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f): an
// alpha-blended emitter's picture keeping its alpha channel as PNG (or falling back to linear(G)
// when opaque/monocanal).
const imageEmissionMasque roleImage = imageEmissionMasqueVert + 1

// imageCouleurBC and imageNormaleBC (LOCAL-CHANGE (infinite-theater-3d, onyx)): a layer's color map
// (BC7) and normal map (signed BC5) as the game's own blocks in a KTX2 file (blocs_bc.go), read by
// the layered shader only: the color's alpha (which the JPEG dropped) is not read there, and the
// signed normal is remapped to the unorm convention where it is sampled (layeredArrays3d,
// layeredMaterial). A decal or wetness normal, read by three.js's own normal decode, keeps
// imageNormale.
//
// imageBrutBC (LOCAL-CHANGE (infinite-theater-3d, onyx)): a control-family map (stored as BC7, or
// BC1 converted to BC7, blocs_bc.go) as the game's RAW channels in a linear BC7 KTX2, one image per
// bitmap whatever its role: the channel order of the role (canauxDeRole) travels beside the texture
// index in the layer's description and is applied where the map is sampled (the viewer's
// `channels`), not baked into the image.
const (
	imageCouleurBC roleImage = imageEmissionMasque + 1 + iota
	imageNormaleBC
	imageBrutBC
	// imageMasqueDecal (LOCAL-CHANGE (infinite-theater-3d, onyx)): a layered decal's coverage mask,
	// its linear red in R, G and B (decal.go masqueDecal; three.js reads an alpha map's green), PNG.
	imageMasqueDecal
	// imageEmissionEcran (LOCAL-CHANGE (infinite-theater-3d, onyx)): a screen's picture (the screens
	// family, 170fd0e8), its RGB as it is, opaque (couleurOpaque), JPEG. Every pixel program of
	// 170fd0e8 samples base_emissive_map's components 0 to 2 only. Not imageCouleur: that write
	// premultiplies by the alpha (image/jpeg reads an NRGBA through At().RGBA()), which other
	// emitters' pictures rely on until their own channel reads are ported (the neon family reads
	// its detail map's red as the mask and its green as the color blend; Streets' 4483f670 carries
	// unrelated red and blue that its alpha hides).
	imageEmissionEcran
	// imageControleTouffe (LOCAL-CHANGE (infinite-theater-3d, onyx)): a clump shader's control map
	// (Couche.ControleTouffe, couches_touffe.go canauxControleTouffe): 1 - A, 1, R, B.
	imageControleTouffe
	// imageNormaleAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx)): imageNormale with the source's
	// alpha kept (Couche.NormaleAlpha, a Forge foliage shader's nnrt.a), PNG.
	imageNormaleAlpha
	// imageControleBleu (LOCAL-CHANGE (infinite-theater-3d)): like imageControle (raw A, G, R in
	// R, V, B), but the metal slot (R) comes from the source's BLUE, not its alpha
	// (Couche.ControleMetalBleu, diffusGenerique's own control map; 41bbd6ad DXIL CONFIRMED).
	imageControleBleu
)

// The channel orders of the control-family roles, as the viewer's `channels` applies them to a
// raw texel (R, G, B, A) to give the export's own image: 0 is an image already in its order.
const (
	canauxAGR1   = 1 // imageControle: raw A, G, R, opaque
	canauxAGRB   = 2 // imageControleHauteur: raw A, G, R, and the raw blue in alpha
	canauxRGB1   = 3 // imageControleRouge: raw R, G, B, opaque
	canauxG1R1   = 4 // imageControleVert: raw G, 1, raw R, opaque
	canauxTouffe = 5 // imageControleTouffe: 1 - raw A, 1, raw R, raw B
	canauxBGR1   = 6 // imageControleBleu: raw B, G, R, opaque
)

// canauxDeRole is the channel order of a control-family role read from a raw image, 0 for a role
// whose image is always rewritten (imageASG, masks, colors).
func canauxDeRole(role roleImage) int {
	switch role {
	case imageControle:
		return canauxAGR1
	case imageControleHauteur:
		return canauxAGRB
	case imageControleRouge:
		return canauxRGB1
	case imageControleVert:
		return canauxG1R1
	case imageControleTouffe:
		return canauxTouffe
	case imageControleBleu:
		return canauxBGR1
	}
	return 0
}

// textureCanaux is texture for a map read with `role`: the bitmap's raw BC7 image and the role's
// channel order when the build kept its blocks and the role has one, the role's own image and 0
// otherwise.
func (cg *couchesGLB) textureCanaux(doc *gltfDoc, bin *tamponGLB, bitmap uint32, role roleImage, textures map[uint32]Texture) (int, int, error) {
	if m := canauxDeRole(role); m > 0 {
		if b := textures[bitmap].Blocs; b != nil && b.FormatSortie() == formatBC7 {
			tex, err := cg.texture(doc, bin, cleImage{bitmap, imageBrutBC}, textures)
			return tex, m, err
		}
	}
	tex, err := cg.texture(doc, bin, cleImage{bitmap, role}, textures)
	return tex, 0, err
}

func roleEmissionCanal(mask uint8) roleImage {
	mask &= MasqueCanalR | MasqueCanalV | MasqueCanalB
	if mask == 0 {
		return imageCouleur
	}
	return imageEmissionCanalBase + roleImage(mask-1)
}

// pasDeTexture : index de texture d'une carte absente dans `extras.couches`.
const pasDeTexture = -1

type cleImage struct {
	bitmap uint32
	role   roleImage
}

// descImage est l'ecriture d'une image de couche : sa description de couche, l'index de texture de
// sa couleur et, pour une decoupe, l'index de sa carte de decoupe (un de ses canaux, role imageSans).
type descImage struct {
	couche    map[string]any
	tex       int
	masqueTex int
}

// couchesGLB accumule les images de couche d'un export.
type couchesGLB struct {
	images map[cleImage]int
	// styles (LOCAL-CHANGE (infinite-theater-3d)): the composed masks of Forge style materials.
	styles map[MasqueStyle]int
	// decoupees (LOCAL-CHANGE (infinite-theater-3d)): the color images with a cut's alpha
	// (couleurMasque), written once per (layer bitmap, cut): the materials a Forge style repaints
	// share them.
	decoupees map[cleDecoupee]int
	// decals (LOCAL-CHANGE (infinite-theater-3d, onyx)): a decal sheet's baked print
	// (decalFeuille), written once per (sheet, colors).
	decals map[cleDecalFeuille]int
}

// ecritPNG (LOCAL-CHANGE (infinite-theater-3d, onyx)) writes an image as a PNG texture of the
// document and returns its index.
func (cg *couchesGLB) ecritPNG(doc *gltfDoc, bin *tamponGLB, img image.Image) (int, error) {
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the encode is deferred to ecritImagesDifferees.
	return doc.ajoutePNG(doc.encodeurPNG(), img), nil
}

// encodeurPNG (LOCAL-CHANGE (infinite-theater-3d)) packs a picture of the document, or leaves it
// uncompressed when the next pass encodes it again (MaillageMonde.ImagesRecodees).
func (doc *gltfDoc) encodeurPNG() *png.Encoder {
	if doc.recodees {
		return &png.Encoder{CompressionLevel: png.NoCompression}
	}
	return &png.Encoder{}
}

// ajoutePNG (LOCAL-CHANGE (infinite-theater-3d)) adds the picture img, encoded by enc beside the others
// (ajouteImageDifferee), and returns its texture's index; pasDeTexture for one without a pixel, which
// PNG cannot hold.
func (doc *gltfDoc) ajoutePNG(enc *png.Encoder, img image.Image) int {
	if img.Bounds().Empty() {
		return pasDeTexture
	}
	return doc.ajouteImageDifferee(func() ([]byte, error) {
		var buf bytes.Buffer
		if err := enc.Encode(&buf, img); err != nil {
			return nil, err
		}
		return buf.Bytes(), nil
	}, mimePNG)
}

// cleDecoupee (LOCAL-CHANGE (infinite-theater-3d)): a layer's color bitmap and the cut laid on it.
type cleDecoupee struct {
	couleur uint32
	decoupe Decoupe
	// touffe (LOCAL-CHANGE (onyx)): the copy is of the clump control's image (couleurMasque).
	touffe bool
}

// applique ajoute a g les couches c. Une couche dont la texture n'a pas ete lue est omise ;
// sans aucune couche lisible, g reste inchange. Quand le materiau porte une decoupe, l'alpha de
// son masque est ecrit dans l'image de couleur de base : le lecteur applique un alpha test sur
// cette image au lieu de changer de materiau MASK.
func (cg *couchesGLB) applique(doc *gltfDoc, bin *tamponGLB, g *gltfMaterial, c *Couches, textures map[uint32]Texture, d decoupeCouches) error {
	if cg.images == nil {
		cg.images = map[cleImage]int{}
	}
	var descs []descImage
	if len(c.Couches) == 0 {
		return nil
	}
	// LOCAL-CHANGE (infinite-theater-3d): a Forge style material's cut (the ASG alpha) lives on
	// UV1 with its masks: it goes in the composed mask's alpha (`decoupeMasque`), not in a copy
	// of the first layer's color, which repeats on the layers' coordinates.
	decoupeMasque := false
	if dp, ok := d.(decoupePose); ok && c.Style != nil && dp.decoupe.AlphaSeul {
		decoupeMasque, d = true, sansDecoupe{}
	}
	for _, k := range c.Couches {
		if _, ok := textures[k.Bitmap]; !ok {
			continue
		}
		desc, err := cg.couche(doc, bin, k, textures, d, len(descs) == 0)
		if err != nil {
			return err
		}
		if len(descs) == 0 {
			baseGenerique(g, k, desc.tex, c.JeuUV)
		}
		// LOCAL-CHANGE (infinite-theater-3d): a layer after a skipped one keeps its template rank
		// (mask channel and height blend index), written only when it differs from its position.
		if k.Rang > len(descs) {
			desc.couche["rang"] = k.Rang
		}
		descs = append(descs, desc)
	}
	if len(descs) == 0 {
		return nil
	}
	roleMasque := imageMacro
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a material with a coh base height also needs the
	// macro mask's game red (traces f0399499 S2.r/S2.g/S2.b, 7ac74a0a S3.r/S3.g drive layers 2-4),
	// so imageMacroHauteur carries it even when the base layer has no heightscale of its own.
	// The base layer's second control map's weight reads the mask's game red too (Couche.ControleUV2).
	// A terrain's height blend reads its first layer's own mask from that red (HauteurTerrain).
	// A Default material's layers 2, 3, 4 read the mask's R, G, B whatever its height settings
	// (726131b2 pixel 23b6bdff L888-950, aabac17b c93c3d98 L867-929: the weights [1, R, G, B];
	// 7e1afa31 f0399499 L837-840; 4a4ee76a, ddfa4fe6), so its game red is exported too: without a
	// height blend, imageMacro left it out (A = 1) and layer 2 drew the game's green.
	if c.Couches[0].Hauteur != nil && c.Couches[0].Controle != 0 || c.HauteurNiveau != nil || c.Couches[0].ControleUV2 != nil || c.Couches[0].HauteurTerrain != nil || c.Traitement == "Default" {
		roleMasque = imageMacroHauteur
	}
	masqueMacro, err := cg.texture(doc, bin, cleImage{c.Masque, roleMasque}, textures)
	if err != nil {
		return err
	}
	// LOCAL-CHANGE (infinite-theater-3d): a Forge style material's mask is composed from its own
	// textures, on the layers' coordinates (couches_style.go).
	if c.Style != nil {
		ms := *c.Style
		ms.Decoupe = decoupeMasque
		if masqueMacro, err = cg.masqueStyle(doc, bin, ms, textures); err != nil {
			return err
		}
	}
	// La couleur de base porte la decoupe : les vues qui lisaient l'image d'origine lisent la
	// copie avec masque (les images du tampon ne sont jamais reecrites, uniquement ajoutees).
	first := descs[0]
	if first.masqueTex >= 0 {
		first.couche["texture"] = first.masqueTex
		delete(first.couche, "canauxTexture") // LOCAL-CHANGE (onyx): the cut copy is in its own order
		g.PBR.BaseColorTexture = &gltfTextureInfo{Index: first.masqueTex, TexCoord: c.JeuUV, Extensions: map[string]any{
			extTextureTransform: map[string]any{"offset": c.Couches[0].Transfo.Decalage, "scale": c.Couches[0].Transfo.Echelle},
		}}
	}
	couches := make([]map[string]any, len(descs))
	for i, desc := range descs {
		couches[i] = desc.couche
	}
	extra := map[string]any{"masque": masqueMacro, "couches": couches,
		"jeuMasque": jeuUVMacro, "jeuCouches": c.JeuUV}
	if decoupeMasque && masqueMacro != pasDeTexture {
		extra["decoupeMasque"] = true
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the layers' UV0 is stretched by the placed
	// object's scale (Couches.EtirementObjet).
	if c.EtirementObjet {
		extra["etirementObjet"] = true
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge style material's own normal map, on the
	// mask's coordinates, added once over the layers' normal chain (Couches.NormaleBase).
	if c.NormaleBase != 0 {
		if _, ok := textures[c.NormaleBase]; ok {
			role := imageNormale
			if b := textures[c.NormaleBase].Blocs; b != nil && b.Format == formatBC5S {
				role = imageNormaleBC
			}
			base, err := cg.texture(doc, bin, cleImage{c.NormaleBase, role}, textures)
			if err != nil {
				return err
			}
			if base != pasDeTexture {
				extra["normaleBase"] = base
			}
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the shader's material processing kind
	// (couches_traitement.go), which picks the template layers' height blend in the viewer.
	if c.Traitement != "" {
		extra["traitement"] = c.Traitement
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a clump shader's foliage translucency
	// (couches_translucidite.go).
	if c.Translucidite != nil {
		tr := exportTranslucidite(c.Translucidite)
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge foliage bush's world tint map, sRGB color.
		if te := c.Translucidite.Teinte; te != nil {
			carte, err := cg.texture(doc, bin, cleImage{te.Carte, imageCouleur}, textures)
			if err != nil {
				return err
			}
			if carte != pasDeTexture {
				tr["teinte"] = exportTeinteMonde(te, carte)
			}
		}
		extra["translucidite"] = tr
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a clump's far roughness (couches_touffe.go).
	if c.RugositeDistance != nil {
		extra["rugositeDistance"] = exportRugositeDistance(c.RugositeDistance)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library ef1eda7: the shader's
	// detail block (Couches.Detail), written the way a layer is.
	if c.Detail != nil {
		if _, ok := textures[c.Detail.Bitmap]; ok {
			desc, err := cg.couche(doc, bin, *c.Detail, textures, sansDecoupe{}, false)
			if err != nil {
				return err
			}
			extra["detail"] = desc.couche
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the base layer's coh height source and the layer
	// constants the game blends it with. The coh image's mean (curvature, occlusion, height) in
	// 0..1 is always written, exact for the shaders' 1x1 default (7e8f084b, couches_noms.go
	// defautsDetail); a material's own coh texture is also written as an image (below). A material
	// whose coh texture was not read keeps the old blend (no hauteurNiveau).
	if h := c.HauteurNiveau; h != nil {
		if t, ok := textures[h.Texture]; ok && h.Texture != 0 {
			hn := map[string]any{
				"variante":         h.Variante,
				"coh":              moyenneCoh(t),
				"hauteur":          h.Echelle,
				"intensiteNormale": h.IntensiteNormale,
			}
			// LOCAL-CHANGE (infinite-theater-3d, onyx): a material's own coh texture (Recharge's
			// ceiling and hallway bind bitm acf0ebf4, 2048 x 2048: panel relief, infinite-library
			// coh-binding.md) is exported as an image the viewer samples per pixel, with its
			// transform (coord x scale + offset); the 1x1 shader default stays a constant.
			if b := t.Image.Bounds(); b.Dx() > 1 || b.Dy() > 1 {
				tex, err := cg.texture(doc, bin, cleImage{h.Texture, imageCoh}, textures)
				if err != nil {
					return err
				}
				if tex != pasDeTexture {
					hn["texture"] = tex
					hn["echelle"] = h.Transfo.Echelle
					hn["decalage"] = h.Transfo.Decalage
				}
			}
			extra["hauteurNiveau"] = hn
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the wetness layer (couches_mouillure.go). The mask is
	// linear data (its red is the water height), the puddle normal a normal map; a material whose
	// mask was not read keeps no wetness.
	if w := c.Mouillure; w != nil {
		if _, ok := textures[w.Masque]; ok {
			masque, err := cg.texture(doc, bin, cleImage{w.Masque, imageCoh}, textures)
			if err != nil {
				return err
			}
			normale := pasDeTexture
			if _, ok := textures[w.Normale]; ok && w.Normale != 0 {
				if normale, err = cg.texture(doc, bin, cleImage{w.Normale, imageNormale}, textures); err != nil {
					return err
				}
			}
			// The water's own height map (Mouillure.Rohg), linear data read in its blue.
			rohg := pasDeTexture
			if _, ok := textures[w.Rohg]; ok && w.Rohg != 0 && w.EchelleHauteur != 0 {
				if rohg, err = cg.texture(doc, bin, cleImage{w.Rohg, imageCoh}, textures); err != nil {
					return err
				}
			}
			if masque != pasDeTexture {
				extra["mouille"] = exportMouillure(w, masque, normale, rohg)
			}
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the macro control map (Couches.MacroControle), a
	// control-family map (imageControle: R, V, B = raw A, G, R), on mesh UV0.
	if mc := c.MacroControle; mc != nil {
		if _, ok := textures[mc.Bitmap]; ok {
			tex, canaux, err := cg.textureCanaux(doc, bin, mc.Bitmap, imageControle, textures)
			if err != nil {
				return err
			}
			if tex != pasDeTexture {
				extra["macroControle"] = exportMacroControle(mc, tex, canaux)
			}
		}
	}
	g.Extras["couches"] = extra
	return nil
}

// couche ecrit les images d'une couche et rend sa description. Pour une premiere couche a decoupe,
// elle ecrit aussi la copie de son image de couleur avec l'alpha du masque (un canal du masque,
// ecrit une fois) dans `masqueTex` ; l'index de texture de la couleur reste celui de l'image
// d'origine, que le lecteur remplacera quand la decoupe est posee.
func (cg *couchesGLB) couche(doc *gltfDoc, bin *tamponGLB, k Couche, textures map[uint32]Texture, d decoupeCouches, premier bool) (descImage, error) {
	role, sorte, roleControle := imageCouleur, sorteCouleurG, imageControle
	if k.Sorte == CoucheDegrade {
		sorte = sorteDegradeG
		role = imageControle
		if k.IndiceRouge {
			role, roleControle = imageControleRouge, imageControleRouge
		}
		if k.IndiceVert { // LOCAL-CHANGE (infinite-theater-3d, onyx)
			role, roleControle = imageControleVert, imageControleVert
		}
		if k.ControleTouffe { // LOCAL-CHANGE (infinite-theater-3d, onyx)
			role = imageControleTouffe
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a clump's control map, gradient or color form.
	if k.ControleTouffe {
		roleControle = imageControleTouffe
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a height-aware texture bombing (Couche.Bombe) and a
	// terrain's height blend (Couche.HauteurTerrain) read the packed map's raw blue too.
	if (k.Hauteur != nil || (k.Bombe != nil && k.Bombe.Hauteur) || k.HauteurTerrain != nil) && k.Controle != 0 && !k.IndiceRouge && !k.IndiceVert && !k.ControleTouffe {
		roleControle = imageControleHauteur
		if k.Sorte == CoucheDegrade {
			role = imageControleHauteur
		}
	}
	if k.ControleASG { // LOCAL-CHANGE (infinite-theater-3d)
		roleControle = imageASG
	}
	if k.ControleMetalBleu { // LOCAL-CHANGE (infinite-theater-3d)
		roleControle = imageControleBleu
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the game's blocks when the map kept them.
	if b := textures[k.Bitmap].Blocs; role == imageCouleur && b != nil && b.FormatSortie() == formatBC7 {
		role = imageCouleurBC
	}
	roleNormale := imageNormale
	if b := textures[k.Normale].Blocs; b != nil && b.Format == formatBC5S {
		roleNormale = imageNormaleBC
	} else if k.NormaleAlpha {
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a normal whose alpha the shader reads (nnrt.a):
		// the game's BC7 blocks raw (R, G the normal as imageNormale writes them, A kept), else a PNG
		// with its alpha.
		roleNormale = imageNormaleAlpha
		if b := textures[k.Normale].Blocs; b != nil && b.FormatSortie() == formatBC7 {
			roleNormale = imageBrutBC
		}
	}
	tex, canauxTex, err := cg.textureCanaux(doc, bin, k.Bitmap, role, textures)
	if err != nil {
		return descImage{}, err
	}
	normale, err := cg.texture(doc, bin, cleImage{k.Normale, roleNormale}, textures)
	if err != nil {
		return descImage{}, err
	}
	controle, canauxCtl, err := cg.textureCanaux(doc, bin, k.Controle, roleControle, textures)
	if err != nil {
		return descImage{}, err
	}
	out := map[string]any{
		"sorte": sorte, "texture": tex, "echelle": k.Transfo.Echelle, "decalage": k.Transfo.Decalage,
		"teinte": k.Teinte, "haut": k.Haut, "milieu": k.Milieu, "bas": k.Bas,
		"melange": k.Melange, "opacite": k.Opacite,
		"normale": normale, "echelleNormale": k.TransfoNormale.Echelle, "decalageNormale": k.TransfoNormale.Decalage,
		"intensiteNormale": k.IntensiteNormale, "melangeNormale": k.MelangeNormale,
		"controle": controle, "echelleControle": k.TransfoControle.Echelle, "decalageControle": k.TransfoControle.Decalage,
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a raw image's channel order (imageBrutBC).
	if canauxTex > 0 {
		out["canauxTexture"] = canauxTex
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the layer's own UV set where it differs from the
	// material's jeuCouches (Couche.JeuUV).
	if k.JeuUV != nil {
		out["jeu"] = *k.JeuUV
	}
	if canauxCtl > 0 {
		out["canauxControle"] = canauxCtl
	}
	if k.Hauteur != nil {
		out["hauteur"] = []float32{k.Hauteur.Echelle, k.Hauteur.Plage, k.Hauteur.Accumulation}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the layer's coh-blend settings, written only
		// when the shader declared at least one (a template layer without a coh source keeps its
		// old "hauteur" shape, so the old reader is unchanged).
		if k.Hauteur.Decalage != 0 || k.Hauteur.Courbure != 0 || k.Hauteur.Occlusion != 0 ||
			k.Hauteur.Inversion != 0 || k.Hauteur.Precedente != 0 || k.Hauteur.OccludeMacro != 0 {
			out["hauteurNiveau"] = map[string]any{
				"decalage":     k.Hauteur.Decalage,
				"courbure":     k.Hauteur.Courbure,
				"occlusion":    k.Hauteur.Occlusion,
				"inversion":    k.Hauteur.Inversion,
				"precedente":   k.Hauteur.Precedente,
				"occludeMacro": k.Hauteur.OccludeMacro,
			}
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d): a Forge material's own normal and ASG are read on the
	// mask's coordinates (UV1), not the layer's.
	if k.NormaleObjet && normale != pasDeTexture {
		out["normaleMacro"] = true
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the base layer's second control map
	// (Couche.ControleUV2), written beside a primary control image with the same channel order
	// (imageControle / imageControleHauteur: R, V, B = raw A, G, R), so the viewer's per-channel lerp
	// is the game's lerp on the raw channels; its alpha is the raw blue the blend weight reads.
	if u := k.ControleUV2; u != nil && controle != pasDeTexture && (roleControle == imageControle || roleControle == imageControleHauteur) {
		tex2, canaux2, err := cg.textureCanaux(doc, bin, u.Bitmap, imageControleHauteur, textures)
		if err != nil {
			return descImage{}, err
		}
		if tex2 != pasDeTexture {
			c2 := exportControleUV2(u, tex2, k.Sorte == CoucheDegrade && k.Bitmap == k.Controle)
			if canaux2 > 0 { // LOCAL-CHANGE (infinite-theater-3d, onyx): imageBrutBC
				c2["canaux"] = canaux2
			}
			out["controleUV2"] = c2
		}
	}
	if k.ControleASG && controle != pasDeTexture {
		out["controleMacro"] = true
	}
	// LOCAL-CHANGE: retain declared zero as well as nonzero reflectance.
	if k.F0 != nil {
		out["f0"] = *k.F0
	}
	// LOCAL-CHANGE (infinite-theater-3d): the switches (infinite-library 4aacabf): the layer
	// leaves the roughness or the metal of the layer below.
	if k.SansRugosite {
		out["sansRugosite"] = true
	}
	if k.SansMetal {
		out["sansMetal"] = true
	}
	if k.Matiere != nil {
		out["matiere"] = []float32{k.Matiere.Blanc, k.Matiere.Noir, k.Matiere.Metal}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the roughness is remapped, the metal stays the
		// raw control channel (MatiereCouche.MetalBrut).
		if k.Matiere.MetalBrut {
			out["metalBrut"] = true
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the texture bombing (BombeCouche): amplitude,
	// contrast, 1 when height-aware (the control image then carries the raw blue in alpha).
	if b := k.Bombe; b != nil {
		h := float32(0)
		if b.Hauteur && roleControle == imageControleHauteur {
			h = 1
		}
		out["bombe"] = []float32{b.Amplitude, b.Contraste, h}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the terrain height blend (HauteurTerrain): height
	// scale and width, written only when the control image carries the raw blue it reads.
	if t := k.HauteurTerrain; t != nil && roleControle == imageControleHauteur {
		out["hauteurTerrain"] = []float32{t.Echelle, t.Largeur}
	}
	masqueTex := pasDeTexture
	if premier {
		if dp, ok := d.(decoupePose); ok {
			cle := cleDecoupee{k.Bitmap, *dp.decoupe, k.ControleTouffe && k.Sorte == CoucheDegrade}
			if t, deja := cg.decoupees[cle]; deja {
				masqueTex = t
			} else {
				masqueTex = couleurMasque(doc, bin, textures, k, dp)
				if cg.decoupees == nil {
					cg.decoupees = map[cleDecoupee]int{}
				}
				cg.decoupees[cle] = masqueTex
			}
		}
	}
	return descImage{couche: out, tex: tex, masqueTex: masqueTex}, nil
}

// baseGenerique : la couleur de base glTF d'un materiau en couches, sa premiere couche seule.
func baseGenerique(g *gltfMaterial, k Couche, tex, jeu int) {
	if k.Sorte == CoucheDegrade {
		g.PBR.BaseColorFactor = [4]float32{k.Milieu[0], k.Milieu[1], k.Milieu[2], 1}
		return
	}
	g.PBR.BaseColorFactor = [4]float32{k.Teinte[0], k.Teinte[1], k.Teinte[2], 1}
	g.PBR.BaseColorTexture = &gltfTextureInfo{Index: tex, TexCoord: jeu, Extensions: map[string]any{
		extTextureTransform: map[string]any{"offset": k.Transfo.Decalage, "scale": k.Transfo.Echelle},
	}}
}

// texture rend l'index de texture glTF de (bitmap, role), en ecrivant l'image la premiere fois ;
// pasDeTexture pour un bitmap absent ou non lu.
func (cg *couchesGLB) texture(doc *gltfDoc, bin *tamponGLB, cle cleImage, textures map[uint32]Texture) (int, error) {
	if cg.images == nil { // LOCAL-CHANGE (infinite-theater-3d): also called for a light's mask, before any layer
		cg.images = map[cleImage]int{}
	}
	if tex, ok := cg.images[cle]; ok {
		return tex, nil
	}
	t, ok := textures[cle.bitmap]
	if !ok || cle.bitmap == 0 {
		return pasDeTexture, nil
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the game's blocks, written as they are (blocs_bc.go).
	if (cle.role == imageCouleurBC || cle.role == imageNormaleBC || cle.role == imageBrutBC) && t.Blocs != nil {
		vk := vkBC5SNorm
		switch {
		case cle.role == imageBrutBC:
			vk = vkBC7UNorm // data, read raw
		case cle.role == imageCouleurBC && t.SRGB:
			vk = vkBC7SRGB
		case cle.role == imageCouleurBC:
			vk = vkBC7UNorm
		}
		b := t.Blocs
		tex := doc.ajouteImageDifferee(func() ([]byte, error) {
			s, err := b.Sortie() // BC1 conversion and tail, in the parallel encodes
			if err != nil {
				return nil, fmt.Errorf("image of bitmap %08x: %w", cle.bitmap, err)
			}
			return ktx2BC(s, vk), nil
		}, mimeKTX2)
		doc.Textures[tex].Extensions = map[string]any{extBasisu: map[string]any{"source": doc.Textures[tex].Source}}
		if !slices.Contains(doc.ExtUsed, extBasisu) {
			doc.ExtUsed = append(doc.ExtUsed, extBasisu)
		}
		cg.images[cle] = tex
		return tex, nil
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the encode is deferred to ecritImagesDifferees.
	// The closures only read the decoded Texture (read-only during writing) and return freshly
	// allocated images, so each encode is independent and its bytes are byte-identical to the
	// serial encode it replaces.
	enc := doc.encodeurPNG()
	encode := func() ([]byte, error) {
		var buf bytes.Buffer
		var err error
		switch cle.role {
		case imageCouleur:
			err = jpeg.Encode(&buf, t.Image, &jpeg.Options{Quality: qualiteJPEG})
		case imageEmissionEcran: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = jpeg.Encode(&buf, couleurOpaque(t.Image), &jpeg.Options{Quality: qualiteJPEG})
		case imageControle:
			err = enc.Encode(&buf, canauxControle(t))
		case imageControleHauteur:
			img := canauxControle(t)
			for i := 0; i+3 < len(img.Pix); i += 4 {
				img.Pix[i+3] = t.Image.Pix[i+2]
			}
			err = enc.Encode(&buf, img)
		case imageControleRouge:
			err = enc.Encode(&buf, canauxControleRouge(t))
		case imageControleVert: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = enc.Encode(&buf, canauxControleVert(t))
		case imageControleTouffe: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = enc.Encode(&buf, canauxControleTouffe(t))
		case imageControleBleu: // LOCAL-CHANGE (infinite-theater-3d)
			err = enc.Encode(&buf, canauxControleBleu(t))
		case imageNormale:
			err = enc.Encode(&buf, canauxNormale(t.Image))
		case imageNormaleAlpha: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			img := canauxNormale(t.Image)
			for i := 3; i < len(img.Pix) && i < len(t.Image.Pix); i += 4 {
				img.Pix[i] = t.Image.Pix[i]
			}
			err = enc.Encode(&buf, img)
		case imageMacroHauteur:
			img := canauxMacro(t.Image)
			for i := 0; i+3 < len(img.Pix); i += 4 {
				img.Pix[i+3] = t.Image.Pix[i]
			}
			err = enc.Encode(&buf, img)
		case imageMacro:
			err = enc.Encode(&buf, canauxMacro(t.Image))
		case imageCoh: // LOCAL-CHANGE (infinite-theater-3d, onyx): linear, all four channels kept
			err = enc.Encode(&buf, canauxCoh(t))
		case imageASG:
			err = enc.Encode(&buf, canauxASG(t))
		case imageEmissionAlpha: // LOCAL-CHANGE (infinite-theater-3d)
			err = jpeg.Encode(&buf, couleurFoisAlpha(t), &jpeg.Options{Quality: qualiteJPEG})
		case imageHologram: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = enc.Encode(&buf, canauxHologram(t))
		case imageCouleurAlpha: // LOCAL-CHANGE (infinite-theater-3d, onyx): decal.go decalCouches
			err = enc.Encode(&buf, t.Image)
		case imageEmissionMasqueVert: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = enc.Encode(&buf, masqueVertAlpha(t))
		case imageEmissionMasque: // LOCAL-CHANGE (infinite-theater-3d, onyx)
			err = enc.Encode(&buf, masqueEmissionAlpha(t))
		case imageMasqueDecal: // LOCAL-CHANGE (infinite-theater-3d, onyx): decal.go
			err = enc.Encode(&buf, masqueDecal(t))
		default:
			if cle.role >= imageEmissionCanalBase && cle.role <= imageEmissionCanalFin {
				err = enc.Encode(&buf, masqueCanalEmission(t, uint8(cle.role-imageEmissionCanalBase+1)))
			}
		}
		if err != nil {
			return nil, fmt.Errorf("image of bitmap %08x: %w", cle.bitmap, err)
		}
		return buf.Bytes(), nil
	}
	tex := doc.ajouteImageDifferee(encode, mimeDeRole(cle.role))
	cg.images[cle] = tex
	return tex, nil
}

// couleurOpaque (LOCAL-CHANGE (infinite-theater-3d, onyx)): a picture's RGB as it is, opaque, for a
// screen's picture (imageEmissionEcran) only. A JPEG keeps no alpha, and image/jpeg reads an NRGBA
// through At().RGBA(), which premultiplies: a picture whose alpha is not full came out as RGB x
// alpha. Recharge's Elevator screen (bitmap 2a2bdabc, alpha mostly under 64) lost its line art and
// text that way while its logo (alpha near 1) kept its brightness. Every pixel program of the
// screens family (170fd0e8) samples the emissive map's components 0 to 2 only (01f8ba5a: $Globals
// +104, sample %207). Applied to every opaque picture (c6fbbecb), it broke Streets' neon signs:
// the neon family (fa04e237) reads its detail map's red and green, and bitmap 4483f670's red and
// blue, unrelated to its green, were hidden by its alpha.
func couleurOpaque(src *image.NRGBA) *image.NRGBA {
	if alphaPlein(src) {
		return src
	}
	dst := image.NewNRGBA(src.Rect)
	w := 4 * src.Rect.Dx()
	for y := range src.Rect.Dy() {
		copy(dst.Pix[y*dst.Stride:y*dst.Stride+w], src.Pix[y*src.Stride:y*src.Stride+w])
	}
	for i := 3; i < len(dst.Pix); i += 4 {
		dst.Pix[i] = 255
	}
	return dst
}

// couleurFoisAlpha (LOCAL-CHANGE (infinite-theater-3d)): the RGB of a picture times its alpha, opaque;
// a one-channel format (no alpha of its own) is kept as it is.
func couleurFoisAlpha(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		a := uint32(src.Pix[i+3])
		if t.Monocanal {
			a = 255
		}
		for k := range 3 {
			dst.Pix[i+k] = uint8((uint32(src.Pix[i+k])*a + 127) / 255)
		}
		dst.Pix[i+3] = 255
	}
	return dst
}

// masqueVertAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f): keeps the
// sRGB color channels and writes linear(G) into alpha, matching shdv 8d92ecba (DXIL shbc fa3ea30f)
// where the green channel of the sRGB emissive map is the linear coverage mask while raw alpha is 255.
func masqueVertAlpha(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2] = src.Pix[i], src.Pix[i+1], src.Pix[i+2]
		a := srgbVersLineaire(src.Pix[i+1])
		dst.Pix[i+3] = uint8(math.Round(255 * float64(min(max(a, 0), 1))))
	}
	return dst
}

// masqueEmissionAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f): keeps
// an alpha-blended emitter's real alpha channel when it has one, falling back to masqueVertAlpha
// when opaque or one-channel.
func masqueEmissionAlpha(t Texture) *image.NRGBA {
	if t.Monocanal || alphaPlein(t.Image) {
		return masqueVertAlpha(t)
	}
	return t.Image
}

// masqueCanalEmission (LOCAL-CHANGE (infinite-theater-3d)): sums the linear channel weights
// selected by `mask` (bits 0, 1, 2 = R, G, B) of a coating Mask0/Mask1 texture into an opaque
// greyscale sRGB image so glTF's sRGB emissiveTexture decode recovers the linear mask weight on
// all three RGB channels (shbc 20a7e4f9: emissive = sum(slot_k_emissive_intensity * mask_k)).
func masqueCanalEmission(t Texture, mask uint8) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		var w float64
		for c := range 3 {
			if mask&(1<<c) == 0 || (t.Monocanal && c > 0) {
				continue
			}
			// LOCAL-CHANGE (infinite-theater-3d, onyx): the game samples a curve-5 bitmap through its
			// sRGB view whatever the role (infinite-library emissive-picture-channels.md, exe
			// 0x1408270f0), so its channel weight is the decoded value; curve 3 is read raw.
			if t.SRGB {
				w += float64(srgbVersLineaire(src.Pix[i+c]))
			} else {
				w += float64(src.Pix[i+c]) / 255
			}
		}
		g := lineaireVersSRGB(w)
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = g, g, g, 255
	}
	return dst
}

// lineaireVersSRGB converts a linear scalar in [0, 1] to its IEC 61966-2-1 sRGB byte.
func lineaireVersSRGB(v float64) uint8 {
	v = min(max(v, 0), 1)
	var s float64
	if v <= 0.0031308 {
		s = v * 12.92
	} else {
		s = 1.055*math.Pow(v, 1/2.4) - 0.055
	}
	return uint8(math.Round(s * 255))
}

// rugositeMonocanal : la rugosite d'une carte de controle a un canal, qui n'en porte pas.
const rugositeMonocanal = 153

// canauxControle : l'alpha (degrade ou metal), l'occlusion (V) et la rugosite (R) d'une carte
// de controle dans une image opaque ; un format a un canal donne son canal, occlusion 1 et une
// rugosite moyenne.
func canauxControle(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		p := src.Pix[i : i+4 : i+4]
		if t.Monocanal {
			copy(dst.Pix[i:i+4], []uint8{p[0], 255, rugositeMonocanal, 255})
			continue
		}
		copy(dst.Pix[i:i+4], []uint8{p[3], p[1], p[0], 255})
	}
	return dst
}

// canauxControleRouge : comme canauxControle, mais le ROUGE porte l'indice du degrade (le rouge
// de la carte), pas son alpha : les shaders de vegetation ont un alpha constant et portent le
// degrade en rouge. V reste l'occlusion, B la rugosite.
func canauxControleRouge(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		p := src.Pix[i : i+4 : i+4]
		if t.Monocanal {
			copy(dst.Pix[i:i+4], []uint8{p[0], 255, rugositeMonocanal, 255})
			continue
		}
		copy(dst.Pix[i:i+4], []uint8{p[0], p[1], p[2], 255})
	}
	return dst
}

// canauxControleBleu (LOCAL-CHANGE (infinite-theater-3d)) : comme canauxControle, mais le ROUGE de
// sortie (le metal) porte le BLEU d'origine, pas l'alpha (diffusGenerique's own control map,
// Couche.ControleMetalBleu ; 41bbd6ad DXIL CONFIRMED). V reste l'occlusion, B la rugosite.
func canauxControleBleu(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		p := src.Pix[i : i+4 : i+4]
		if t.Monocanal {
			copy(dst.Pix[i:i+4], []uint8{p[0], 255, rugositeMonocanal, 255})
			continue
		}
		copy(dst.Pix[i:i+4], []uint8{p[2], p[1], p[0], 255})
	}
	return dst
}

// canauxControleVert (LOCAL-CHANGE (infinite-theater-3d, onyx)) : a control map whose GREEN carries
// the gradient index and whose red the roughness (base_control_map of Breaker's frigate hull and
// Deadlock's family 20277774, infinite-library breaker-frigate-shader.md register table): R = the
// green, V = 255 (the template's occlusion is the coh texture's, not this map's), B = the red.
func canauxControleVert(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		p := src.Pix[i : i+4 : i+4]
		if t.Monocanal {
			copy(dst.Pix[i:i+4], []uint8{p[0], 255, rugositeMonocanal, 255})
			continue
		}
		copy(dst.Pix[i:i+4], []uint8{p[1], 255, p[0], 255})
	}
	return dst
}

// canauxNormale : X, Y d'une carte normale a deux canaux et Z = sqrt(1 - X^2 - Y^2).
func canauxNormale(src *image.NRGBA) *image.NRGBA {
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		x, y := float64(src.Pix[i])/127.5-1, float64(src.Pix[i+1])/127.5-1
		z := math.Sqrt(max(0, 1-x*x-y*y))
		copy(dst.Pix[i:i+4], []uint8{src.Pix[i], src.Pix[i+1], uint8(math.Round((z + 1) * 127.5)), 255})
	}
	return dst
}

// canauxCoh (LOCAL-CHANGE (infinite-theater-3d, onyx)) : la texture « coh » de la couche de base,
// LINEAR, R = courbure, V = occlusion, B = hauteur, alpha opaque (255) pour qu'aucun navigateur ne
// premultiplie le canal ; le jeu ne lit que coh.r/g/b (traces f0399499 L893-L907, 7ac74a0a
// L954-L1071). Un format a un canal repete son canal sur les trois.
func canauxCoh(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		if t.Monocanal {
			v := src.Pix[i]
			dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = v, v, v, 255
			continue
		}
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = src.Pix[i], src.Pix[i+1], src.Pix[i+2], 255
	}
	return dst
}

// moyenneCoh (LOCAL-CHANGE (infinite-theater-3d, onyx)): the mean R, G, B of a linear coh image
// in 0..1 (a one-channel image repeats its channel).
func moyenneCoh(t Texture) [3]float32 {
	src := t.Image
	var s [3]float64
	n := 0
	for i := 0; i+3 < len(src.Pix); i += 4 {
		for c := range 3 {
			v := src.Pix[i+c]
			if t.Monocanal {
				v = src.Pix[i]
			}
			s[c] += float64(v)
		}
		n++
	}
	if n == 0 {
		return [3]float32{}
	}
	return [3]float32{float32(s[0] / float64(n) / 255), float32(s[1] / float64(n) / 255), float32(s[2] / float64(n) / 255)}
}

// canauxMacro : les poids des couches 2, 3, 4 (V, B, A du masque) dans une image opaque, pour
// qu'aucun navigateur ne premultiplie l'alpha.
func canauxMacro(src *image.NRGBA) *image.NRGBA {
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = src.Pix[i+1], src.Pix[i+2], src.Pix[i+3], 255
	}
	return dst
}

// decoupeCouches est la decoupe d'un materiau en couches, regroupee pour que `couche` et
// `applique` ne portent que deux arguments de decoupe. Le lecteur applique un alpha test sur la
// couleur de base au lieu de changer de materiau MASK.
type decoupeCouches interface{ decoupeCouches() }

type sansDecoupe struct{}

func (sansDecoupe) decoupeCouches() {}

type decoupePose struct {
	masque  Texture
	decoupe *Decoupe
}

func (decoupePose) decoupeCouches() {}

func nouveauDecoupe(masque *Texture, decoupe *Decoupe) decoupeCouches {
	if masque == nil || decoupe == nil {
		return sansDecoupe{}
	}
	return decoupePose{masque: *masque, decoupe: decoupe}
}

// couleurMasque ecrit, une fois, la copie de l'image de couleur de la premiere couche avec l'alpha
// du masque de decoupe et rend l'index de texture qui la lit. Les images du tampon ne sont jamais
// reecrites sur place (un reecrit ferait defiler les vues qui suivent) : la copie est ajoutee a la
// suite, et seules les vues qui lisaient l'image d'origine sont remplacees par le lecteur.
func couleurMasque(doc *gltfDoc, bin *tamponGLB, textures map[uint32]Texture, k Couche, d decoupePose) int {
	can := canalOctet(d.decoupe.Canal)
	if can < 0 {
		can = 3
		if d.masque.Monocanal || alphaPlein(d.masque.Image) {
			can = 0
		}
	}
	src := k.Bitmap
	if src == 0 {
		return pasDeTexture
	}
	t, ok := textures[src]
	if !ok || t.Image == nil {
		return pasDeTexture
	}
	if t.Image.Rect.Empty() {
		return pasDeTexture
	}
	enc := doc.encodeurPNG()
	// LOCAL-CHANGE (infinite-theater-3d): made and encoded beside the other pictures (ajouteImageDifferee).
	return doc.ajouteImageDifferee(func() ([]byte, error) {
		// Copie des canaux couleur : l'alpha est remplace par le masque, sans toucher l'image d'origine.
		// LOCAL-CHANGE (infinite-theater-3d): a mask of another size is read at the same place.
		nrgba := image.NewNRGBA(t.Image.Rect)
		copy(nrgba.Pix, t.Image.Pix)
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a clump's gradient reads its index from the
		// control's alpha, which the cut replaces: the copy is of the role's image (index in red).
		if k.ControleTouffe && k.Sorte == CoucheDegrade {
			copy(nrgba.Pix, canauxControleTouffe(t).Pix)
		}
		w, h := t.Image.Rect.Dx(), t.Image.Rect.Dy()
		for i := 0; i+3 < len(nrgba.Pix); i += 4 {
			p := i / 4
			a := float64(pixelA(d.masque.Image, p%w, p/w, w, h)[can]) / 255
			a = math.Pow(a, float64(d.decoupe.Puissance)) + float64(d.decoupe.Ajout)
			nrgba.Pix[i+3] = uint8(math.Round(255 * min(max(a, 0), 1)))
		}
		var buf bytes.Buffer
		if err := enc.Encode(&buf, nrgba); err != nil {
			return nil, err
		}
		return buf.Bytes(), nil
	}, mimePNG)
}

// mimeDeRole rend le mime d'une image du role (JPEG pour les roles couleur, PNG sinon).
// LOCAL-CHANGE (infinite-theater-3d, onyx): partage par texture et ajouteImageDifferee.
func mimeDeRole(role roleImage) string {
	if role == imageCouleur || role == imageEmissionAlpha || role == imageEmissionEcran {
		return mimeJPEG
	}
	return mimePNG
}

// ajouteImage ecrit une image encodee dans le tampon (alignee sur 4 octets) et rend l'index de
// la texture qui la lit avec l'echantillonneur repete du document.
func ajouteImage(doc *gltfDoc, bin *tamponGLB, data []byte, mime string) int {
	if len(doc.Samplers) == 0 {
		doc.Samplers = []gltfSampler{{MagFilter: glLinear, MinFilter: glLinearMipmapLin, WrapS: glRepeat, WrapT: glRepeat}}
		doc.ExtUsed = append(doc.ExtUsed, extTextureTransform)
	}
	off := bin.Len()
	bin.ajoute(data)
	bin.aligne4()
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: off, ByteLength: len(data)})
	doc.Images = append(doc.Images, gltfImage{BufferView: len(doc.BufferViews) - 1, MimeType: mime})
	doc.Textures = append(doc.Textures, gltfTexture{Sampler: 0, Source: len(doc.Images) - 1})
	return len(doc.Textures) - 1
}

// ajouteImageDifferee (LOCAL-CHANGE (infinite-theater-3d, onyx)) : la variante differee
// d'ajouteImage. Elle pose immediatement la vue tampon (emetteur de place, offset et longueur 0),
// l'image et la texture (meme echantillonneur et meme extension que ajouteImage), enregistre
// l'encode en attente et rend l'index de texture. Les octets ne partent dans le tampon qu'a
// l'ecritImagesDifferees, en ordre d'attente.
func (doc *gltfDoc) ajouteImageDifferee(encode func() ([]byte, error), mime string) int {
	if len(doc.Samplers) == 0 {
		doc.Samplers = []gltfSampler{{MagFilter: glLinear, MinFilter: glLinearMipmapLin, WrapS: glRepeat, WrapT: glRepeat}}
		doc.ExtUsed = append(doc.ExtUsed, extTextureTransform)
	}
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: 0, ByteLength: 0})
	doc.Images = append(doc.Images, gltfImage{BufferView: len(doc.BufferViews) - 1, MimeType: mime})
	doc.Textures = append(doc.Textures, gltfTexture{Sampler: 0, Source: len(doc.Images) - 1})
	doc.imagesDifferees = append(doc.imagesDifferees, imageDiffere{bufferView: len(doc.BufferViews) - 1, encode: encode})
	return len(doc.Textures) - 1
}

// ecritImagesDifferees (LOCAL-CHANGE (infinite-theater-3d, onyx)) : fait tourner tous les
// encodes en attente sur une bornee de workers (GOMAXPROCS), puis, EN ORDRE D'ATTENTE, ajoute
// chaque resultat au tampon (comme ajouteImage) et remplit la vue tampon d'emetteur. Rend la
// premiere erreur d'encode ; vide la liste d'attente.
func (doc *gltfDoc) ecritImagesDifferees(bin *tamponGLB) error {
	if doc == nil {
		return nil
	}
	n := len(doc.imagesDifferees)
	if n == 0 {
		return nil
	}
	octets := make([][]byte, n)
	erreurs := make([]error, n)
	var wg sync.WaitGroup
	jobs := make(chan int, n)
	for i := range doc.imagesDifferees {
		jobs <- i
	}
	close(jobs)
	for w := 0; w < runtime.GOMAXPROCS(0); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				data, err := doc.imagesDifferees[i].encode()
				if err != nil {
					erreurs[i] = err
					continue
				}
				octets[i] = data
			}
		}()
	}
	wg.Wait()
	for i := 0; i < n; i++ {
		if erreurs[i] != nil {
			doc.imagesDifferees = nil
			return erreurs[i]
		}
	}
	// En ordre d'attente : les vues des images differees se suivent dans le tampon.
	for i := 0; i < n; i++ {
		data := octets[i]
		bv := &doc.BufferViews[doc.imagesDifferees[i].bufferView]
		bv.ByteOffset = bin.Len()
		bv.ByteLength = len(data)
		bin.ajoute(data)
		bin.aligne4()
	}
	doc.imagesDifferees = nil
	return nil
}

// pixelA (LOCAL-CHANGE (infinite-theater-3d)) : the pixel of img at the place of pixel (x, y) of
// a w x h image (nearest), as R, G, B, A.
func pixelA(img *image.NRGBA, x, y, w, h int) [4]uint8 {
	iw, ih := img.Rect.Dx(), img.Rect.Dy()
	if iw == 0 || ih == 0 {
		return [4]uint8{255, 255, 255, 255}
	}
	sx, sy := x*iw/max(w, 1), y*ih/max(h, 1)
	o := sy*img.Stride + sx*4
	return [4]uint8{img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3]}
}

// canauxASG (LOCAL-CHANGE (infinite-theater-3d)) : a Forge ASG texture as a control map: the
// ambient occlusion (its red) in green, a middle roughness in blue; a one-channel format gives
// its channel as the occlusion.
// canauxHologram (LOCAL-CHANGE (infinite-theater-3d, onyx)): the decoded image exactly, all four
// channels (the decoder already fills R, V, B alike for a one-channel format, bitmap.go).
func canauxHologram(t Texture) *image.NRGBA {
	dst := image.NewNRGBA(t.Image.Rect)
	copy(dst.Pix, t.Image.Pix)
	return dst
}

func canauxASG(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		copy(dst.Pix[i:i+4], []uint8{0, src.Pix[i], 128, 255})
	}
	return dst
}

// masqueStyle (LOCAL-CHANGE (infinite-theater-3d)) rend l'index de texture du masque compose
// d'un materiau de style Forge (MasqueStyle), ecrit une fois par composition : R, V, B = poids
// des couches 2, 3, 4. pasDeTexture quand aucune de ses textures n'est lue.
func (cg *couchesGLB) masqueStyle(doc *gltfDoc, bin *tamponGLB, ms MasqueStyle, textures map[uint32]Texture) (int, error) {
	if cg.styles == nil {
		cg.styles = map[MasqueStyle]int{}
	}
	if tex, ok := cg.styles[ms]; ok {
		return tex, nil
	}
	img := composeMasqueStyle(ms, textures)
	if img == nil {
		cg.styles[ms] = pasDeTexture
		return pasDeTexture, nil
	}
	tex := doc.ajoutePNG(doc.encodeurPNG(), img) // LOCAL-CHANGE (infinite-theater-3d)
	cg.styles[ms] = tex
	return tex, nil
}

// composeMasqueStyle : the weights of ms's channels at the size of its largest texture, and in
// alpha the opacity of a cut, the ASG's alpha (opaque otherwise); nil when none of its textures
// is read. A missing texture weighs 0.
func composeMasqueStyle(ms MasqueStyle, textures map[uint32]Texture) *image.NRGBA {
	var srcs [3]*image.NRGBA
	w, h := 0, 0
	for i, id := range []uint32{ms.Masque0, ms.Masque1, ms.ASG} {
		if t, ok := textures[id]; ok && id != 0 && t.Image != nil {
			srcs[i] = t.Image
			w, h = max(w, t.Image.Rect.Dx()), max(h, t.Image.Rect.Dy())
		}
	}
	if w == 0 || h == 0 {
		return nil
	}
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			var px [3][4]uint8
			for i, s := range srcs {
				if s != nil {
					px[i] = pixelA(s, x, y, w, h)
				}
			}
			o := y*dst.Stride + x*4
			for c, src := range ms.Canaux {
				dst.Pix[o+c] = poidsStyle(src, px, ms.Salete)
			}
			dst.Pix[o+3] = 255
			if ms.Decoupe && srcs[2] != nil {
				// LOCAL-CHANGE (infinite-theater-3d): the ASG alpha is the coverage (high on an
				// ivy leaf, low between leaves), so it is the opacity as is, not inverted.
				dst.Pix[o+3] = px[2][3]
			}
		}
	}
	return dst
}

// poidsStyle : the weight `src` reads in the pixels of Mask0, Mask1 and ASG.
func poidsStyle(src SourcePoids, px [3][4]uint8, salete float32) uint8 {
	switch src {
	case poidsMasque0R, poidsMasque0V, poidsMasque0B:
		return px[0][src-poidsMasque0R]
	case poidsMasque1R, poidsMasque1V, poidsMasque1B:
		return px[1][src-poidsMasque1R]
	case poidsSalete:
		g := float64(px[2][2])/255 + float64(salete) - 1
		return uint8(math.Round(255 * min(max(g, 0), 1)))
	}
	return 0
}
