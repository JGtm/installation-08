package himap

import (
	"image"
	"math"
	"testing"
)

func uni(l, h int, r, g, b uint8) *Texture {
	img := image.NewNRGBA(image.Rect(0, 0, l, h))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = r, g, b, 255
	}
	return &Texture{Image: img}
}

func TestSurfaceDureDuShader(t *testing.T) {
	tex := map[int]uint32{4: 1, 12: 2, 20: 3, 28: 4, 36: 5}
	s := surfaceDureDuShader(0xa12c98fe, tex)
	if s == nil || *s != (SurfaceDure{MasqueA: 1, MasqueB: 2, Normale: 3, ASG: 4}) {
		t.Fatalf("surface = %+v", s)
	}
	// Le second shader range les memes images 4 octets plus tot.
	tot := surfaceDureDuShader(0x4dac018a, map[int]uint32{0: 1, 8: 2, 16: 3, 24: 4, 48: 5})
	if tot == nil || *tot != (SurfaceDure{MasqueA: 1, MasqueB: 2, Normale: 3, ASG: 4}) {
		t.Fatalf("surface 4dac018a = %+v", tot)
	}
	if surfaceDureDuShader(0x1234, tex) != nil {
		t.Error("un autre shader n'est pas une surface dure")
	}
	if surfaceDureDuShader(0xa12c98fe, map[int]uint32{36: 5}) != nil {
		t.Error("sans image liee, pas de surface")
	}
}

func TestPixelSurface(t *testing.T) {
	rev := &RevetementSurface{
		Densite:    [2]float32{4, 4},
		RayureAmt:  0.5,
		RayureClip: 255,
		SaleteAmt:  0.5,
		SaleteClip: 255,
		Zones: [zonesMax]ZoneSurface{
			0: {
				Actif: true, MelangeCouleur: true,
				Haut: [3]float32{0.1, 0.2, 0.4}, Milieu: [3]float32{0.05, 0.1, 0.2}, Bas: [3]float32{0.02, 0.04, 0.08},
				RugBlanc: 0.56, RugNoir: 0.30, Metal: 1.0,
				RayureCouleur: [3]float32{0.8, 0.8, 0.8}, RayureRug: 0.2, RayureMetal: 1.0,
			},
			2: {
				Actif: true, MelangeCouleur: true,
				Haut: [3]float32{0.06, 0.04, 0.21}, Milieu: [3]float32{0.05, 0.03, 0.18}, Bas: [3]float32{0.04, 0.02, 0.15},
				RugBlanc: 0.32, RugNoir: 0.06, Metal: 0.5,
				RayureCouleur: [3]float32{0.5, 0.5, 0.5}, RayureRug: 0.3, RayureMetal: 1.0,
			},
			3: {
				Actif: true, MelangeCouleur: false, // color_blend = false: leaves albedo untouched, blends rough/metal
				Haut: [3]float32{1, 0, 0}, Milieu: [3]float32{1, 0, 0}, Bas: [3]float32{1, 0, 0},
				RugBlanc: 0.2, RugNoir: 0.1, Metal: 0.0,
			},
		},
		Salete: ZoneSurface{
			Actif: true, MelangeCouleur: true,
			Haut: [3]float32{0.05, 0.04, 0.03}, Milieu: [3]float32{0.05, 0.04, 0.03}, Bas: [3]float32{0.05, 0.04, 0.03},
			RugBlanc: 0.9, RugNoir: 0.9, Metal: 0.0,
		},
	}
	zero := [3]float64{}
	var grads [zonesMax][3]float64
	for k := range grads {
		grads[k] = [3]float64{0.5, 1.0, 0.5} // R=0.5 (mid), G=1.0 (full weight), B=0.5 (mid roughness)
	}
	gradSalete := [3]float64{0.5, 1.0, 0.5}

	// Base zone at grad.R=0.5 -> mid color, rough = lerp(0.30, 0.56, 0.5) = 0.43, metal = 1.0.
	base, rug, met := pixelSurface(rev, zero, zero, [3]float64{1, 0, 0}, grads, gradSalete)
	if math.Abs(base[0]-0.05) > 1e-6 || math.Abs(base[2]-0.2) > 1e-6 || math.Abs(rug-0.43) > 1e-6 || math.Abs(met-1.0) > 1e-6 {
		t.Fatalf("base = rgb=%v rug=%v met=%v", base, rug, met)
	}

	// Zone 2 (Mask0.G = 1) at grad.R=1.0 -> top color [0.06, 0.04, 0.21], grad.B=0 -> rough 0.06, metal 0.5.
	gradsZ2 := grads
	gradsZ2[2] = [3]float64{1.0, 1.0, 0.0}
	z2, rug2, met2 := pixelSurface(rev, [3]float64{0, 1, 0}, zero, [3]float64{1, 0, 0}, gradsZ2, gradSalete)
	if math.Abs(z2[2]-0.21) > 1e-6 || math.Abs(rug2-0.06) > 1e-6 || math.Abs(met2-0.5) > 1e-6 {
		t.Fatalf("zone 2 = rgb=%v rug=%v met=%v", z2, rug2, met2)
	}

	// Zone 3 (color_blend=false): albedo stays base, roughness/metallic blend toward zone 3.
	z3, rug3, met3 := pixelSurface(rev, [3]float64{0, 0, 1}, zero, [3]float64{1, 0, 0}, grads, gradSalete)
	if math.Abs(z3[0]-base[0]) > 1e-6 || math.Abs(z3[2]-base[2]) > 1e-6 || math.Abs(rug3-0.15) > 1e-6 || math.Abs(met3-0.0) > 1e-6 {
		t.Fatalf("zone 3 color_blend=false = rgb=%v rug=%v met=%v", z3, rug3, met3)
	}

	// AO (ASG.R = 0.5) halves linear albedo without changing roughness/metal.
	creux, _, _ := pixelSurface(rev, zero, zero, [3]float64{0.5, 0, 0}, grads, gradSalete)
	if math.Abs(creux[2]-base[2]*0.5) > 1e-6 {
		t.Fatalf("AO = %v, want %v", creux[2], base[2]*0.5)
	}

	// Scratch (ASG.G = 1, RayureAmt = 0.5 -> s0 = 0.5) blends halfway toward scratch color/rough.
	use, rugS, _ := pixelSurface(rev, zero, zero, [3]float64{1, 1, 0}, grads, gradSalete)
	if use[0] <= base[0] || rugS >= rug {
		t.Fatalf("scratch should brighten toward 0.8 and smooth toward 0.2: rgb=%v rug=%v", use, rugS)
	}

	// Grime (ASG.B = 1, SaleteAmt = 0.5 -> wg = 0.5) shifts toward grime roughness (0.9) and lower metal (0.5).
	_, rugG, metG := pixelSurface(rev, zero, zero, [3]float64{1, 0, 1}, grads, gradSalete)
	if rugG <= rug || metG >= met {
		t.Fatalf("grime should roughen and reduce metal: rug=%v met=%v", rugG, metG)
	}
}

func TestCuitSurface(t *testing.T) {
	// Neutral fallback when Revetement == nil.
	base, matiere := cuitSurface(uni(2, 2, 0, 0, 0), nil, uni(8, 4, 255, 0, 0), nil, nil)
	if base.Rect.Dx() != 8 || base.Rect.Dy() != 4 || matiere.Rect != base.Rect {
		t.Fatalf("taille = %v / %v, attendu celle de l'ASG", base.Rect, matiere.Rect)
	}
	if got, want := base.Pix[0], octet(grisZones[0]); got != want {
		t.Errorf("gris = %d, attendu %d", got, want)
	}
	vide, _ := cuitSurface(nil, nil, nil, nil, nil)
	if vide.Rect.Dx() != coteSurfaceVide || vide.Pix[0] != octet(grisZones[0]) {
		t.Errorf("sans image : %v, gris %d", vide.Rect, vide.Pix[0])
	}

	// Coated bake: linear zone color is encoded as sRGB in baseColorTexture, and rough/metal in G/B.
	const gradID uint32 = 0x1111
	rev := &RevetementSurface{
		Densite: [2]float32{2, 2},
		Zones: [zonesMax]ZoneSurface{
			0: {
				Actif: true, MelangeCouleur: true, Degrade: gradID, Echelle: [2]float32{1, 1},
				Haut: [3]float32{0.05, 0.17, 0.41}, Milieu: [3]float32{0.05, 0.17, 0.41}, Bas: [3]float32{0.05, 0.17, 0.41},
				RugBlanc: 0.32, RugNoir: 0.06, Metal: 0.5,
			},
		},
	}
	tex := map[uint32]Texture{gradID: *uni(2, 2, 255, 255, 0)} // R=1, G=1, B=0 -> top color, rough=0.06
	cBase, cMat := cuitSurface(uni(4, 4, 0, 0, 0), nil, uni(4, 4, 255, 0, 0), rev, tex)
	if cBase.Pix[0] != lineaireVersSRGB(0.05) || cBase.Pix[1] != lineaireVersSRGB(0.17) || cBase.Pix[2] != lineaireVersSRGB(0.41) {
		t.Fatalf("coated base sRGB = %v, want [%d %d %d]",
			cBase.Pix[:3], lineaireVersSRGB(0.05), lineaireVersSRGB(0.17), lineaireVersSRGB(0.41))
	}
	if cMat.Pix[1] != octet(0.06) || cMat.Pix[2] != octet(0.5) {
		t.Fatalf("coated MR = G=%d B=%d, want G=%d B=%d", cMat.Pix[1], cMat.Pix[2], octet(0.06), octet(0.5))
	}
}

func TestNormaleGLTF(t *testing.T) {
	// Le vert de la normale du jeu est retourne pour glTF ; le rouge reste.
	n := normaleGLTF(uni(1, 1, 128, 255, 0).Image)
	if n.Pix[0] != 128 || n.Pix[1] != 0 {
		t.Errorf("normale = %v, attendu R 128, V retourne 0", n.Pix[:4])
	}
}
