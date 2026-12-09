package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

// LOCAL-CHANGE (infinite-theater-3d, onyx): the wetness layer reader (couches_mouillure.go).

func TestMouillureParNoms(t *testing.T) {
	c := make([]byte, 256)
	put := func(o int, v float32) { binary.LittleEndian.PutUint32(c[o:], math.Float32bits(v)) }
	// Streets' ad1c73c1 defaults (wetness-dxil.md section 3), at made-up offsets.
	put(32, 0)   // height offset
	put(36, 1)   // previous height influence
	put(40, 0.1) // height blend contrast
	put(48, 1)
	put(52, 1)
	put(56, 1)   // color tint
	put(60, 0.5) // puddle offset
	put(64, 0.5) // puddle contrast
	put(96, 4)   // puddle normal uv scale
	put(100, 0.25)
	put(104, -0.5) // panning speed
	put(108, 0.5)  // puddle normal intensity
	put(140, 0)    // sediment opacity
	put(144, 0.8)  // wetness_heightScale (c2517e5a's)
	params := ParametresShader{
		nomMouillureMasque: 200, nomMouillureDecalage: 32, nomMouillurePrecedente: 36, nomMouillureContraste: 40,
		nomMouillureTeinte: 48, nomFlaqueDecalage: 60, nomFlaqueContraste: 64, nomFlaqueNormale: 204,
		nomFlaqueEchelleNormale: 96, nomFlaqueDefilement: 100, nomFlaqueIntensiteNormale: 108, nomSedimentOpacite: 140,
		nomMouillureRohg: 208, nomMouillureEchelle: 144,
	}
	pp := postprocessLu{constantes: c, textures: map[int]uint32{200: 0x2d00ad47, 204: 0x00002756, 208: 0xd5910b2a}}
	m := mouillureParNoms(params, pp, lecteurConstantes(c))
	if m == nil {
		t.Fatal("no wetness read")
	}
	if m.Masque != 0x2d00ad47 || m.Normale != 0x00002756 {
		t.Errorf("textures %#x %#x", m.Masque, m.Normale)
	}
	if m.Precedente != 1 || m.Contraste != 0.1 || m.DecalageFlaque != 0.5 || m.ContrasteFlaque != 0.5 || m.EchelleNormale != 4 || m.IntensiteNormal != 0.5 {
		t.Errorf("constants %+v", m)
	}
	if m.Rohg != 0xd5910b2a || m.EchelleHauteur != 0.8 {
		t.Errorf("water height %#x %v", m.Rohg, m.EchelleHauteur)
	}
	if m.Defilement != [2]float32{0.25, -0.5} || m.Teinte != [3]float32{1, 1, 1} {
		t.Errorf("panning %v tint %v", m.Defilement, m.Teinte)
	}
	// Undeclared fields take the shader's defaults.
	if m.ProfondeurSediment != 3 || m.CouleurSediment != [3]float32{1, 1, 1} || m.DecalageSediment != 0.5 {
		t.Errorf("defaults %+v", m)
	}

	// The "_texture" spelling of the mask is read too.
	alt := ParametresShader{nomMouillureMasqueTexture: 200, nomMouillureDecalage: 32}
	if m := mouillureParNoms(alt, pp, lecteurConstantes(c)); m == nil || m.Masque != 0x2d00ad47 || m.Normale != 0 {
		t.Errorf("alt spelling %+v", m)
	}
	// Without the block, or without a bound mask: nil.
	if mouillureParNoms(ParametresShader{nomMouillureMasque: 200}, pp, lecteurConstantes(c)) != nil {
		t.Error("wetness without its height offset")
	}
	if mouillureParNoms(ParametresShader{nomMouillureDecalage: 32}, pp, lecteurConstantes(c)) != nil {
		t.Error("wetness without a mask")
	}
}

func TestExportMouillure(t *testing.T) {
	m := &Mouillure{TransfoMasque: transfoNeutre, TransfoNormal: Transfo{Echelle: [2]float32{2, 2}}, Contraste: 0.1, EchelleNormale: 4}
	if got := exportMouillure(m, 5, pasDeTexture, pasDeTexture); got["masque"] != 5 || got["normale"] != nil {
		t.Errorf("without a normal: %v", got)
	}
	if got := exportMouillure(m, 5, 7, pasDeTexture); got["normale"] != 7 || got["normaleUV"] != float32(4) {
		t.Errorf("with a normal: %v", got)
	}
	// The water's own height: exported with its map and a nonzero scale only.
	m.EchelleHauteur = 0.8
	m.TransfoRohg = Transfo{Echelle: [2]float32{0.6, 0.4}}
	if got := exportMouillure(m, 5, pasDeTexture, 9); got["rohg"] != 9 || got["echelleHauteur"] != float32(0.8) || got["rohgEchelle"] != [2]float32{0.6, 0.4} {
		t.Errorf("with a water height: %v", got)
	}
	if got := exportMouillure(m, 5, pasDeTexture, pasDeTexture); got["rohg"] != nil {
		t.Errorf("height without its map: %v", got)
	}
	m.EchelleHauteur = 0
	if got := exportMouillure(m, 5, pasDeTexture, 9); got["rohg"] != nil {
		t.Errorf("height at scale 0: %v", got)
	}
}
