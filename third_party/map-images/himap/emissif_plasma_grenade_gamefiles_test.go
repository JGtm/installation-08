//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d): pins the Plasma Grenade projectile material mat_9c640d6b
// (shdv 0x4dac018a, 7-slot coated hard-surface shader):
//  1. Part A: 0x4dac018a declares no `slot_k_emissive_intensity` parameters and writes zero
//     emission in DXIL (shbc 0xdc0f2c8a), so mat_9c640d6b gets NO material emission in himap or
//     its exported GLB.
//  2. Part B: glb_surface.go bakes the decoded `mwsy -> mwpl -> mwsw` coating zones (dark
//     steel-blue base/rings, glossy indigo and cyan-blue sphere zones with metal 0.5 and
//     roughness 0.06..0.32) instead of neutral `grisZones` grays, verified on one sampled baked
//     pixel per active zone from the exported GLB's baseColorTexture and metallicRoughnessTexture.

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"image/jpeg"
	"image/png"
	"math"
	"path/filepath"
	"testing"
)

func TestEmissifPlasmaGrenade(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	mod := filepath.Join(racine, "pc", "levels", "multi", "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	a, err := OuvreArsenal(racine, mod)
	if err != nil {
		t.Skip(err)
	}
	defer a.Close()

	// Plasma Grenade projectile (proj 0x6071a622 -> hlmt 0xd60439b5 -> mode 0x192a55a7).
	const (
		projPlasma   uint32 = 0x6071a622
		matPlasma    uint32 = 0x9c640d6b
		shaderPlasma uint32 = 0x4dac018a
		bmpMask0     uint32 = 0x04144c2c
		bmpMask1     uint32 = 0xe2501b95
		bmpASG       uint32 = 0x313d73a3
		bmpNormal    uint32 = 0xbd257b6d
	)

	m, err := a.objet(context.Background(), projPlasma, "proj")
	if err != nil {
		t.Fatalf("objet %08x: %v", projPlasma, err)
	}
	mat, ok := m.Materiaux[matPlasma]
	if !ok {
		t.Fatalf("material %08x absent from projectile %08x", matPlasma, projPlasma)
	}
	if mat.Shader != shaderPlasma {
		t.Fatalf("shader = %08x, want %08x", mat.Shader, shaderPlasma)
	}
	if mat.Surface == nil || mat.Surface.MasqueA != bmpMask0 || mat.Surface.MasqueB != bmpMask1 ||
		mat.Surface.ASG != bmpASG || mat.Surface.Normale != bmpNormal {
		t.Fatalf("surface = %+v", mat.Surface)
	}
	if mat.Emissif != nil {
		t.Fatalf("mat_%08x Emissif = %+v, want nil (shdv %08x declares no slot_k_emissive_intensity)",
			matPlasma, mat.Emissif, shaderPlasma)
	}

	// Verify decoded coating zones (mwsy 364ccc7a -> mwpl 2b56cffc -> mwsw).
	rev := mat.Surface.Revetement
	if rev == nil {
		t.Fatalf("mat_%08x Surface.Revetement is nil", matPlasma)
	}
	for _, z := range []int{0, 1, 2, 3, 6} {
		if !rev.Zones[z].Actif || !rev.Zones[z].MelangeCouleur {
			t.Fatalf("zone[%d] actif=%v melange=%v, want true/true", z, rev.Zones[z].Actif, rev.Zones[z].MelangeCouleur)
		}
	}
	if rev.Zones[4].Actif || rev.Zones[5].Actif {
		t.Fatalf("zones 4/5 should be disabled: z4=%v z5=%v", rev.Zones[4].Actif, rev.Zones[5].Actif)
	}
	if math.Abs(float64(rev.Zones[2].Metal-0.5)) > 1e-4 || math.Abs(float64(rev.Zones[3].Metal-0.5)) > 1e-4 ||
		math.Abs(float64(rev.Zones[2].RugNoir-0.06)) > 1e-3 || math.Abs(float64(rev.Zones[2].RugBlanc-0.32)) > 1e-3 {
		t.Fatalf("zones 2/3 PBR unexpected: z2=(m=%v rb=%v rw=%v) z3=(m=%v rb=%v rw=%v)",
			rev.Zones[2].Metal, rev.Zones[2].RugNoir, rev.Zones[2].RugBlanc,
			rev.Zones[3].Metal, rev.Zones[3].RugNoir, rev.Zones[3].RugBlanc)
	}

	// Verify GLB export: non-emissive AND baked coating colors in baseColorTexture / metallicRoughnessTexture.
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatalf("EcritGLB: %v", err)
	}
	b := buf.Bytes()
	lenJSON := int(binary.LittleEndian.Uint32(b[12:]))
	var doc gltfDoc
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), &doc); err != nil {
		t.Fatalf("unmarshal GLB JSON: %v", err)
	}
	binData := b[20+lenJSON+8:]
	for _, ext := range doc.ExtUsed {
		if ext == extEmissiveStrength {
			t.Fatalf("unexpected %s in extensionsUsed: %v", extEmissiveStrength, doc.ExtUsed)
		}
	}

	var g *gltfMaterial
	for i := range doc.Materials {
		if doc.Materials[i].Name == "mat_9c640d6b" {
			g = &doc.Materials[i]
			break
		}
	}
	if g == nil {
		t.Fatalf("mat_9c640d6b absent from GLB materials")
	}
	if g.EmissiveFactor != nil || g.EmissiveTexture != nil {
		t.Fatalf("GLB emissive should be nil: factor=%+v texture=%+v", g.EmissiveFactor, g.EmissiveTexture)
	}
	if _, hasExt := g.Extensions[extEmissiveStrength]; hasExt {
		t.Fatalf("GLB unexpected %s extension: %+v", extEmissiveStrength, g.Extensions)
	}
	if g.PBR.BaseColorTexture == nil || g.PBR.MetallicRoughnessTexture == nil || g.NormalTexture == nil {
		t.Fatalf("GLB hard-surface PBR textures missing: base=%v mr=%v norm=%v",
			g.PBR.BaseColorTexture, g.PBR.MetallicRoughnessTexture, g.NormalTexture)
	}

	// Decode baked baseColorTexture (JPEG) and metallicRoughnessTexture (PNG).
	baseMeta := doc.Images[doc.Textures[g.PBR.BaseColorTexture.Index].Source]
	baseBV := doc.BufferViews[baseMeta.BufferView]
	baseImg, err := jpeg.Decode(bytes.NewReader(binData[baseBV.ByteOffset : baseBV.ByteOffset+baseBV.ByteLength]))
	if err != nil {
		t.Fatalf("decode baseColorTexture JPEG: %v", err)
	}
	mrMeta := doc.Images[doc.Textures[g.PBR.MetallicRoughnessTexture.Index].Source]
	mrBV := doc.BufferViews[mrMeta.BufferView]
	mrImg, err := png.Decode(bytes.NewReader(binData[mrBV.ByteOffset : mrBV.ByteOffset+mrBV.ByteLength]))
	if err != nil {
		t.Fatalf("decode metallicRoughnessTexture PNG: %v", err)
	}

	// Pick one representative pixel per active zone directly from Mask0, Mask1, and ASG (high AO,
	// dominant zone mask) and verify the baked sRGB base color + roughness + metal are colored
	// (not neutral gray) and match the decoded swatches.
	mask0 := m.TexturesCouches[bmpMask0].Image
	mask1 := m.TexturesCouches[bmpMask1].Image
	asg := m.TexturesCouches[bmpASG].Image
	w, h := baseImg.Bounds().Dx(), baseImg.Bounds().Dy()

	type bestPx struct {
		x, y  int
		score float64
		found bool
	}
	var picks [zonesMax]bestPx
	for y := range h {
		for x := range w {
			m0o := mask0.PixOffset(x, y)
			m1o := mask1.PixOffset(x, y)
			aoo := asg.PixOffset(x, y)
			r0, g0, b0 := float64(mask0.Pix[m0o])/255, float64(mask0.Pix[m0o+1])/255, float64(mask0.Pix[m0o+2])/255
			b1 := float64(mask1.Pix[m1o+2]) / 255
			ao := float64(asg.Pix[aoo]) / 255
			sc := float64(asg.Pix[aoo+1]) / 255
			if ao < 0.8 || sc > 0.5 {
				continue
			}
			// Score how purely pixel (x,y) belongs to each active zone.
			scores := [zonesMax]float64{
				0: (1 - r0) * (1 - g0) * (1 - b0) * (1 - b1) * ao,
				1: r0 * (1 - g0) * (1 - b0) * (1 - b1) * ao,
				2: g0 * (1 - b0) * (1 - b1) * ao,
				3: b0 * (1 - b1) * ao,
				6: b1 * ao,
			}
			for _, z := range []int{0, 1, 2, 3, 6} {
				if scores[z] > picks[z].score {
					picks[z] = bestPx{x: x, y: y, score: scores[z], found: true}
				}
			}
		}
	}

	sampleBaked := func(z int) (r, gr, bl, rough8, metal8 uint8) {
		t.Helper()
		p := picks[z]
		if !p.found {
			t.Fatalf("no representative pixel found for zone %d", z)
		}
		br, bg, bb, _ := baseImg.At(p.x, p.y).RGBA()
		_, mrg, mrb, _ := mrImg.At(p.x, p.y).RGBA()
		r, gr, bl = uint8(br>>8), uint8(bg>>8), uint8(bb>>8)
		rough8, metal8 = uint8(mrg>>8), uint8(mrb>>8)
		m0o := mask0.PixOffset(p.x, p.y)
		m1o := mask1.PixOffset(p.x, p.y)
		aoo := asg.PixOffset(p.x, p.y)
		t.Logf("zone[%d] px(%d,%d) mask0=(%d,%d,%d) mask1.B=%d asg=(%d,%d,%d) -> baked sRGB=(%d,%d,%d) rough=%.3f(%d) metal=%.3f(%d)",
			z, p.x, p.y,
			mask0.Pix[m0o], mask0.Pix[m0o+1], mask0.Pix[m0o+2], mask1.Pix[m1o+2],
			asg.Pix[aoo], asg.Pix[aoo+1], asg.Pix[aoo+2],
			r, gr, bl, float64(rough8)/255, rough8, float64(metal8)/255, metal8)
		return r, gr, bl, rough8, metal8
	}

	// Zone 0 (base): dark steel-blue (B > R), metal ~1.0, rough in [0.28, 0.58].
	r0, _, b0, rug0, met0 := sampleBaked(0)
	if b0 <= r0+5 || met0 < 240 || rug0 < 70 || rug0 > 150 {
		t.Fatalf("zone[0] base not dark steel-blue metallic: rgb=(%d,?,%d) rough=%d metal=%d", r0, b0, rug0, met0)
	}
	// Zone 1 (Mask0.R): darker steel-blue, metal ~1.0, rough in [0.28, 0.58].
	r1, _, b1, rug1, met1 := sampleBaked(1)
	if b1 <= r1+2 || b1 >= b0 || met1 < 240 || rug1 < 70 || rug1 > 150 {
		t.Fatalf("zone[1] not darker steel-blue metallic: rgb=(%d,?,%d) rough=%d metal=%d", r1, b1, rug1, met1)
	}
	// Zone 2 (Mask0.G): glossy indigo-blue (strong B > R, B > G), lower rough & metal than zone 0/1.
	r2, g2, b2, rug2, met2 := sampleBaked(2)
	if b2 <= r2+15 || b2 <= g2+15 || met2 >= 245 || rug2 >= 130 {
		t.Fatalf("zone[2] not glossy indigo-blue: rgb=(%d,%d,%d) rough=%d metal=%d", r2, g2, b2, rug2, met2)
	}
	// Zone 3 (Mask0.B): glossy cyan-blue (B > G > R).
	r3, g3, b3, rug3, met3 := sampleBaked(3)
	if b3 <= g3 || g3 <= r3 || met3 >= 245 || rug3 >= 130 {
		t.Fatalf("zone[3] not glossy cyan-blue: rgb=(%d,%d,%d) rough=%d metal=%d", r3, g3, b3, rug3, met3)
	}
	// Zone 6 (Mask1.B): magenta-violet albedo (non-emissive, R & B high, G low, metal ~0, rough <= 0.08).
	r6, g6, b6, rug6, met6 := sampleBaked(6)
	if r6 <= g6+100 || b6 <= g6+100 || met6 > 15 || rug6 > 25 {
		t.Fatalf("zone[6] not glossy non-metallic magenta albedo: rgb=(%d,%d,%d) rough=%d metal=%d", r6, g6, b6, rug6, met6)
	}
}
