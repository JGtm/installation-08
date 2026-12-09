// Package himap — glb_surface.go : le rendu d'une surface dure (surface_dure.go) dans le GLB.
//
// Quand le materiau porte un revetement resolu (`SurfaceDure.Revetement`, decode depuis
// `style_info -> mwsy -> mwpl -> mwsw`), chaque pixel suit le pixel shader differe du jeu
// (`shdv 0x4dac018a`, DXIL `shbc 0xdc0f2c8a`) :
//   - degrade 3 points (bas/milieu/haut selon grad.R), couverture grad.G et rugosite
//     `rugNoir + grad.B * (rugBlanc - rugNoir)` (shbc dc0f2c8a L1127-L1183) ;
//   - empilement des 7 zones (base puis Mask0.RGB puis Mask1.RGB) avec `slot_k_color_blend`
//     (L1184-L2026) et usure par zone `s_k = saturate(w_k * scratch_global)` (L1104-L1113,
//     L1201-L1233, L1343-L1375, ..., L2053-L2085) ;
//   - passe salissure `grime_global = saturate(((ASG.B - 1) + grunge_amt) / (grunge_clip / 255))`
//     (L2167-L2272) ;
//   - occlusion ambiante `ASG.R` (ecrite dans SV_Target4.g a L4424, repliee dans `baseColorTexture`
//     faute d'occlusionTexture glTF), puis encodage lineaire -> sRGB IEC 61966-2-1.
//
// Sans revetement resolu (ex. `rucs` non lu ou test synthetique), un rendu neutre de repli peint
// les zones en niveaux de gris (`grisZones`) pour eviter une surface noire. La couleur est cuite
// en JPEG sRGB, rugosite et metal en PNG `metallicRoughness` (V = rugosite, B = metal), et la
// normale de base en `normalTexture` (Y retourne pour glTF). Toutes sur `TEXCOORD_0`.
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"math"
)

// grisZones : repli neutre quand aucun revetement `mwsy` n'a ete resolu (octet sRGB / 255).
var grisZones = [7]float64{0.14, 0.26, 0.08, 0.19, 0.11, 0.32, 0.05}

const (
	grisMetalNu      = 0.5
	partOcclusion    = 0.7
	partUsure        = 0.85
	partSalissure    = 0.4
	rugositePeinture = 0.62
	rugositeMetalNu  = 0.3
	partRugositeSale = 0.3
	metalPeinture    = 0.25
	metalNu          = 0.9
	// coteSurfaceVide : le cote d'une image cuite sans aucune image source (teinte de base unie).
	coteSurfaceVide = 4
)

// cleSurface identifie de facon unique une cuisson couleur+matiere dans le cache de `surfacesGLB`.
type cleSurface struct {
	masqueA, masqueB, asg uint32
	aRevetement           bool
	rev                   RevetementSurface
}

// surfacesGLB accumule les images des surfaces dures d'un export : une couleur et une matiere par
// (masque A, masque B, ASG, revetement), une normale par bitmap.
type surfacesGLB struct {
	cuites   map[cleSurface][2]int
	normales map[uint32]int
}

// applique peint g de la surface s, textures lues dans `textures` (absente = zone de base, sans
// usure).
func (sg *surfacesGLB) applique(doc *gltfDoc, bin *tamponGLB, g *gltfMaterial, s *SurfaceDure, textures map[uint32]Texture) error {
	if sg.cuites == nil {
		sg.cuites, sg.normales = map[cleSurface][2]int{}, map[uint32]int{}
	}
	cle := cleSurface{masqueA: s.MasqueA, masqueB: s.MasqueB, asg: s.ASG}
	if s.Revetement != nil {
		cle.aRevetement = true
		cle.rev = *s.Revetement
	}
	tex, ok := sg.cuites[cle]
	if !ok {
		base, matiere := cuitSurface(lue(textures, s.MasqueA), lue(textures, s.MasqueB), lue(textures, s.ASG), s.Revetement, textures)
		var jb, pm bytes.Buffer
		if err := jpeg.Encode(&jb, base, &jpeg.Options{Quality: qualiteJPEG}); err != nil {
			return fmt.Errorf("color of surface %08x: %w", s.ASG, err)
		}
		if err := png.Encode(&pm, matiere); err != nil {
			return fmt.Errorf("material of surface %08x: %w", s.ASG, err)
		}
		tex = [2]int{ajouteImage(doc, bin, jb.Bytes(), mimeJPEG), ajouteImage(doc, bin, pm.Bytes(), mimePNG)}
		sg.cuites[cle] = tex
	}
	g.PBR.BaseColorFactor = [4]float32{1, 1, 1, 1}
	g.PBR.MetallicFactor, g.PBR.RoughnessFactor = 1, 1
	g.PBR.BaseColorTexture = &gltfTextureInfo{Index: tex[0]}
	g.PBR.MetallicRoughnessTexture = &gltfTextureInfo{Index: tex[1]}
	g.Extras["surfaceDure"] = true
	t, ok := textures[s.Normale]
	if !ok || s.Normale == 0 {
		return nil
	}
	n, deja := sg.normales[s.Normale]
	if !deja {
		var buf bytes.Buffer
		if err := png.Encode(&buf, normaleGLTF(t.Image)); err != nil {
			return fmt.Errorf("normal %08x: %w", s.Normale, err)
		}
		n = ajouteImage(doc, bin, buf.Bytes(), mimePNG)
		sg.normales[s.Normale] = n
	}
	g.NormalTexture = &gltfTextureInfo{Index: n}
	return nil
}

// lue rend la texture `id` de la table, nil quand elle n'y est pas.
func lue(textures map[uint32]Texture, id uint32) *Texture {
	if t, ok := textures[id]; ok && id != 0 {
		return &t
	}
	return nil
}

// cuitSurface rend la couleur de base (sRGB) et la matiere (V = rugosite, B = metal) d'une
// surface dure, a la taille de la plus grande image source (masques / ASG). Quand `rev` est non
// nil, suit les formules du shader `shbc dc0f2c8a` ; sinon utilise le repli neutre.
func cuitSurface(masqueA, masqueB, asg *Texture, rev *RevetementSurface, textures map[uint32]Texture) (base, matiere *image.NRGBA) {
	l, h := coteSurfaceVide, coteSurfaceVide
	for _, t := range []*Texture{masqueA, masqueB, asg} {
		if t != nil {
			l, h = max(l, t.Image.Rect.Dx()), max(h, t.Image.Rect.Dy())
		}
	}
	base, matiere = image.NewNRGBA(image.Rect(0, 0, l, h)), image.NewNRGBA(image.Rect(0, 0, l, h))
	if rev == nil {
		for y := 0; y < h; y++ {
			for x := 0; x < l; x++ {
				u, v := (float64(x)+0.5)/float64(l), (float64(y)+0.5)/float64(h)
				a, b, s := canaux(masqueA, u, v, 0), canaux(masqueB, u, v, 0), canaux(asg, u, v, 1)
				if asg == nil {
					s = [3]float64{1, 0, 0}
				}
				c, rug, met := pixelSurfaceNeutre(a, b, s)
				i := base.PixOffset(x, y)
				gris := octet(c)
				copy(base.Pix[i:i+4], []uint8{gris, gris, gris, 255})
				copy(matiere.Pix[i:i+4], []uint8{0, octet(rug), octet(met), 255})
			}
		}
		return base, matiere
	}
	var gradTex [zonesMax]*Texture
	for k, z := range rev.Zones {
		if z.Actif && z.Degrade != 0 {
			gradTex[k] = lue(textures, z.Degrade)
		}
	}
	var saleteTex *Texture
	if rev.Salete.Actif && rev.Salete.Degrade != 0 {
		saleteTex = lue(textures, rev.Salete.Degrade)
	}
	for y := 0; y < h; y++ {
		v := (float64(y) + 0.5) / float64(h)
		for x := 0; x < l; x++ {
			u := (float64(x) + 0.5) / float64(l)
			a, b, s := canaux(masqueA, u, v, 0), canaux(masqueB, u, v, 0), canaux(asg, u, v, 1)
			if asg == nil {
				s = [3]float64{1, 0, 0}
			}
			var grads [zonesMax][3]float64
			for k, z := range rev.Zones {
				if !z.Actif {
					continue
				}
				grads[k] = echantillonneZone(gradTex[k], rev.Densite, z.Echelle, u, v)
			}
			gradSalete := [3]float64{0.5, 1, 0.5}
			if rev.Salete.Actif {
				gradSalete = echantillonneZone(saleteTex, rev.Densite, rev.Salete.Echelle, u, v)
			}
			rgb, rug, met := pixelSurface(rev, a, b, s, grads, gradSalete)
			i := base.PixOffset(x, y)
			copy(base.Pix[i:i+4], []uint8{
				lineaireVersSRGB(rgb[0]),
				lineaireVersSRGB(rgb[1]),
				lineaireVersSRGB(rgb[2]),
				255,
			})
			copy(matiere.Pix[i:i+4], []uint8{0, octet(rug), octet(met), 255})
		}
	}
	return base, matiere
}

// couleurDegrade evaluates the 3-stop piecewise-linear gradient of shbc dc0f2c8a
// (slot_0 L1139-L1169, slot_1 L1257-L1281, ..., grime L2204-L2228):
//
//	g < 0.5  -> lerp(bas, milieu, 2*g)
//	g >= 0.5 -> lerp(milieu, haut, 2*g - 1)
func couleurDegrade(haut, milieu, bas [3]float32, g float64) [3]float64 {
	var out [3]float64
	if g >= 0.5 {
		t := (g - 0.5) * 2
		for c := range 3 {
			out[c] = lerp64(float64(milieu[c]), float64(haut[c]), t)
		}
		return out
	}
	t := g * 2
	for c := range 3 {
		out[c] = lerp64(float64(bas[c]), float64(milieu[c]), t)
	}
	return out
}

// pixelSurface composes one coated hard-surface pixel in linear RGB + roughness + metallic,
// matching the deferred G-buffer pixel shader shdv 0x4dac018a / shbc 0xdc0f2c8a:
//   - scratch_global = saturate(((ASG.G - 1) + scratch_amt) / (scratch_clip / 255)) (L1104-L1113)
//   - slot 0 base + color_blend + per-slot scratch (L1127-L1233)
//   - slots 1..6 masked by Mask0.RGB / Mask1.RGB + color_blend + per-slot scratch (L1245-L2085)
//   - grime pass from ASG.B + grunge_amt / grunge_clip (L2167-L2272)
//   - ambient occlusion ASG.R (SV_Target4.g L4424, folded into baseColor for glTF)
func pixelSurface(rev *RevetementSurface, a, b, asg [3]float64, grads [zonesMax][3]float64, gradSalete [3]float64) (rgb [3]float64, rugosite, metal float64) {
	scratchClip := float64(rev.RayureClip)
	if scratchClip <= 0 {
		scratchClip = 255
	}
	scratchGlobal := clamp01(((asg[1] - 1) + float64(rev.RayureAmt)) / (scratchClip / 255))

	// Slot 0 (base zone): shbc dc0f2c8a L1127-L1233.
	if z0 := rev.Zones[0]; z0.Actif {
		w0 := grads[0][1]
		if z0.MelangeCouleur {
			col0 := couleurDegrade(z0.Haut, z0.Milieu, z0.Bas, grads[0][0])
			for c := range 3 {
				rgb[c] = col0[c] * w0
			}
		}
		rug0 := float64(z0.RugNoir) + grads[0][2]*float64(z0.RugBlanc-z0.RugNoir)
		rugosite = rug0 * w0
		metal = float64(z0.Metal) * w0
		s0 := clamp01(w0 * scratchGlobal)
		rugosite = lerp64(rugosite, float64(z0.RayureRug), s0)
		metal = lerp64(metal, float64(z0.RayureMetal), s0)
		for c := range 3 {
			rgb[c] = lerp64(rgb[c], float64(z0.RayureCouleur[c]), s0)
		}
	} else {
		rugosite = 0.6
	}

	// Slots 1..6 (Mask0.RGB, Mask1.RGB): shbc dc0f2c8a L1245-L2085.
	masks := [zonesMax]float64{1, a[0], a[1], a[2], b[0], b[1], b[2]}
	for k := 1; k < zonesMax; k++ {
		zk := rev.Zones[k]
		if !zk.Actif {
			continue
		}
		wk := grads[k][1] * masks[k]
		if zk.MelangeCouleur {
			colk := couleurDegrade(zk.Haut, zk.Milieu, zk.Bas, grads[k][0])
			for c := range 3 {
				rgb[c] = lerp64(rgb[c], colk[c], wk)
			}
		}
		rugk := float64(zk.RugNoir) + grads[k][2]*float64(zk.RugBlanc-zk.RugNoir)
		rugosite = lerp64(rugosite, rugk, wk)
		metal = lerp64(metal, float64(zk.Metal), wk)
		sk := clamp01(wk * scratchGlobal)
		rugosite = lerp64(rugosite, float64(zk.RayureRug), sk)
		metal = lerp64(metal, float64(zk.RayureMetal), sk)
		for c := range 3 {
			rgb[c] = lerp64(rgb[c], float64(zk.RayureCouleur[c]), sk)
		}
	}

	// Grime pass (ASG.B): shbc dc0f2c8a L2167-L2272.
	if rev.Salete.Actif && rev.SaleteAmt > 0 {
		grimeClip := float64(rev.SaleteClip)
		if grimeClip <= 0 {
			grimeClip = 255
		}
		grimeGlobal := clamp01(((asg[2] - 1) + float64(rev.SaleteAmt)) / (grimeClip / 255))
		wg := gradSalete[1] * grimeGlobal
		colg := couleurDegrade(rev.Salete.Haut, rev.Salete.Milieu, rev.Salete.Bas, gradSalete[0])
		rugg := float64(rev.Salete.RugNoir) + gradSalete[2]*float64(rev.Salete.RugBlanc-rev.Salete.RugNoir)
		for c := range 3 {
			rgb[c] = lerp64(rgb[c], colg[c], wg)
		}
		rugosite = lerp64(rugosite, rugg, wg)
		metal = lerp64(metal, float64(rev.Salete.Metal), wg)
	}

	// Ambient occlusion (ASG.R): shbc dc0f2c8a writes ASG.R to SV_Target4.g (L4424); folded into
	// baseColor here because glb_surface.go exports no separate occlusionTexture.
	ao := clamp01(asg[0])
	for c := range 3 {
		rgb[c] = clamp01(rgb[c] * ao)
	}
	return rgb, clamp01(rugosite), clamp01(metal)
}

// pixelSurfaceNeutre : repli en niveaux de gris quand aucun revetement n'a ete decode.
func pixelSurfaceNeutre(a, b, asg [3]float64) (c, rugosite, metal float64) {
	c = grisZones[0]
	for k := 0; k < 3; k++ {
		c += (grisZones[1+k] - c) * a[k]
	}
	for k := 0; k < 3; k++ {
		c += (grisZones[4+k] - c) * b[k]
	}
	ao, usure, sale := asg[0], asg[1], asg[2]
	c *= 1 - partOcclusion*(1-ao)
	c += (grisMetalNu - c) * usure * partUsure
	c *= 1 - partSalissure*sale
	rugosite = rugositePeinture + (rugositeMetalNu-rugositePeinture)*usure + partRugositeSale*sale
	metal = metalPeinture + (metalNu-metalPeinture)*usure
	return c, min(1, rugosite), metal
}

// echantillonneZone lit le degrade d'une zone aux coordonnees repetees (uv * densite * echelle),
// avec filtrage bilineaire et rebouclage. Rend un degrade neutre (0.5, 1, 0.5) si l'image manque.
func echantillonneZone(t *Texture, densite, echelle [2]float32, u, v float64) [3]float64 {
	if t == nil || t.Image == nil {
		return [3]float64{0.5, 1, 0.5}
	}
	sx, sy := float64(densite[0])*float64(echelle[0]), float64(densite[1])*float64(echelle[1])
	if sx == 0 {
		sx = 1
	}
	if sy == 0 {
		sy = 1
	}
	r := t.Image.Rect
	w, h := r.Dx(), r.Dy()
	if w <= 0 || h <= 0 {
		return [3]float64{0.5, 1, 0.5}
	}
	fx, fy := u*sx*float64(w)-0.5, v*sy*float64(h)-0.5
	x0, y0 := int(math.Floor(fx)), int(math.Floor(fy))
	tx, ty := fx-float64(x0), fy-float64(y0)
	ix0, iy0 := wrapIndex(x0, w), wrapIndex(y0, h)
	ix1, iy1 := wrapIndex(ix0+1, w), wrapIndex(iy0+1, h)
	p00 := t.Image.Pix[t.Image.PixOffset(r.Min.X+ix0, r.Min.Y+iy0):]
	p10 := t.Image.Pix[t.Image.PixOffset(r.Min.X+ix1, r.Min.Y+iy0):]
	p01 := t.Image.Pix[t.Image.PixOffset(r.Min.X+ix0, r.Min.Y+iy1):]
	p11 := t.Image.Pix[t.Image.PixOffset(r.Min.X+ix1, r.Min.Y+iy1):]
	var out [3]float64
	for c := range 3 {
		top := float64(p00[c])*(1-tx) + float64(p10[c])*tx
		bot := float64(p01[c])*(1-tx) + float64(p11[c])*tx
		out[c] = (top*(1-ty) + bot*ty) / 255
	}
	if t.Monocanal {
		return [3]float64{out[0], 1, 0.5}
	}
	return out
}

func wrapIndex(i, n int) int {
	i %= n
	if i < 0 {
		i += n
	}
	return i
}

func lerp64(a, b, t float64) float64 { return a + (b-a)*t }

func clamp01(v float64) float64 { return max(0, min(1, v)) }

// canaux lit R, V, B (0..1) de t au plus proche de (u, v) ; `defaut` pour une image absente. Une
// image a un canal porte sa valeur en R, les deux autres canaux valent 0.
func canaux(t *Texture, u, v, defaut float64) [3]float64 {
	if t == nil {
		return [3]float64{defaut, defaut, defaut}
	}
	r := t.Image.Rect
	x := r.Min.X + min(r.Dx()-1, int(u*float64(r.Dx())))
	y := r.Min.Y + min(r.Dy()-1, int(v*float64(r.Dy())))
	p := t.Image.Pix[t.Image.PixOffset(x, y):]
	if t.Monocanal {
		return [3]float64{float64(p[0]) / 255, 0, 0}
	}
	return [3]float64{float64(p[0]) / 255, float64(p[1]) / 255, float64(p[2]) / 255}
}

func octet(f float64) uint8 {
	return uint8(math.Round(max(0, min(1, f)) * 255))
}

// normaleGLTF : X, Y de la normale du jeu, Y retourne pour glTF, Z reconstruit.
func normaleGLTF(src *image.NRGBA) *image.NRGBA {
	dst := canauxNormale(src)
	for i := 1; i < len(dst.Pix); i += 4 {
		dst.Pix[i] = 255 - dst.Pix[i]
	}
	return dst
}
