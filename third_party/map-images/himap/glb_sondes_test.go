package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"testing"
)

// TestEcritGLBSondes : chaque region sort dans scenes[0].extras.levelupProbes avec ses bornes en
// axes Halo, et sa vue du tampon binaire rend ses texels a l'octet pres, alignee sur 4 octets.
func TestEcritGLBSondes(t *testing.T) {
	irr := func(n int, octet byte) []byte {
		return bytes.Repeat([]byte{octet}, n*TuileSonde*TuileSonde*octetsIrradiance)
	}
	// LOCAL-CHANGE (onyx) : moments et biais normal, portes d'infinite-library c0332be5.
	moments := bytes.Repeat([]byte{1, 2, 3}, 2*TuileMoments*TuileMoments*octetsMoment/3+1)[:2*TuileMoments*TuileMoments*octetsMoment]
	sondes := &SondesLumiere{Regions: []RegionSondes{
		{Min: [3]float64{-1, -2, -3}, Max: [3]float64{1, 2, 3}, Nombre: [3]int{2, 1, 1}, Priorite: 1, FonduXY: 0.5, FonduZ: 0.25, Irradiance: irr(2, 7), Moments: moments, BiaisNormal: 0.1},
		{Min: [3]float64{0, 0, 0}, Max: [3]float64{1, 1, 1}, Nombre: [3]int{1, 1, 1}, Priorite: 3, FonduXY: 0.5, FonduZ: 0.5, Irradiance: irr(1, 9), BiaisNormal: 0.1},
	}}
	m := &MaillageMonde{
		Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
		Sondes:    sondes,
	}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	lenJSON := int(binary.LittleEndian.Uint32(b[12:]))
	bin := b[20+lenJSON+8:]
	var doc struct {
		Scenes []struct {
			Extras struct {
				Probes struct {
					Tile        int `json:"tile"`
					MomentsTile int `json:"momentsTile"`
					Regions     []struct {
						Min        [3]float64 `json:"min"`
						Max        [3]float64 `json:"max"`
						Count      [3]int     `json:"count"`
						Priority   int        `json:"priority"`
						Blend      [2]float64 `json:"blend"`
						NormalBias float64    `json:"normalBias"`
						Irradiance int        `json:"irradiance"`
						Moments    *int       `json:"moments"`
					} `json:"regions"`
				} `json:"levelupProbes"`
			} `json:"extras"`
		} `json:"scenes"`
		BufferViews []gltfBufferView `json:"bufferViews"`
	}
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), &doc); err != nil {
		t.Fatal(err)
	}
	p := doc.Scenes[0].Extras.Probes
	if p.Tile != TuileSonde || p.MomentsTile != TuileMoments || len(p.Regions) != 2 {
		t.Fatalf("levelupProbes : %+v", p)
	}
	for i, r := range p.Regions {
		s := sondes.Regions[i]
		if r.Min != s.Min || r.Max != s.Max || r.Count != s.Nombre || r.Priority != s.Priorite || r.Blend != [2]float64{s.FonduXY, s.FonduZ} || r.NormalBias != s.BiaisNormal {
			t.Fatalf("region %d : %+v", i, r)
		}
		v := doc.BufferViews[r.Irradiance]
		if v.ByteOffset%4 != 0 || !bytes.Equal(bin[v.ByteOffset:v.ByteOffset+v.ByteLength], s.Irradiance) {
			t.Fatalf("region %d : vue %+v ne rend pas les texels", i, v)
		}
		if (r.Moments != nil) != (len(s.Moments) > 0) {
			t.Fatalf("region %d : moments %v pour %d o", i, r.Moments, len(s.Moments))
		}
		if r.Moments != nil {
			v := doc.BufferViews[*r.Moments]
			if v.ByteOffset%4 != 0 || !bytes.Equal(bin[v.ByteOffset:v.ByteOffset+v.ByteLength], s.Moments) {
				t.Fatalf("region %d : vue de moments %+v ne rend pas les texels", i, v)
			}
		}
	}
}

// TestRetourneTranches : chaque tranche Z garde ses lignes, dans l'ordre inverse ; les tranches ne
// se melangent pas et la source reste intacte. LOCAL-CHANGE (onyx), porte d'infinite-library
// c0332be5.
func TestRetourneTranches(t *testing.T) {
	const ligne, h, p = 3, 4, 2
	d := make([]byte, ligne*h*p)
	for i := range d {
		d[i] = byte(i)
	}
	src := bytes.Clone(d)
	out := retourneTranches(d, ligne, h, p)
	if !bytes.Equal(d, src) {
		t.Fatal("source modifiee")
	}
	for z := 0; z < p; z++ {
		for j := 0; j < h; j++ {
			for i := 0; i < ligne; i++ {
				if got, want := out[(z*h+j)*ligne+i], src[(z*h+h-1-j)*ligne+i]; got != want {
					t.Fatalf("tranche %d ligne %d octet %d : %d, attendu %d", z, j, i, got, want)
				}
			}
		}
	}
}

// TestBiaisNormalSondes : le m_normalBias de HaloInfinite.exe (0x140afe916..0x140afe958), 0,1 fois
// la plus petite cellule plafonne a 1, la cellule Z remplacee par le pas des decalages Z.
// LOCAL-CHANGE (onyx), porte d'infinite-library c0332be5.
func TestBiaisNormalSondes(t *testing.T) {
	cas := []struct {
		min, max [3]float64
		n        [3]int
		pasZ     float64
		veut     float32
	}{
		{[3]float64{0, 0, 0}, [3]float64{30, 20, 8}, [3]int{10, 10, 4}, 0, 0.2},    // cellules 3, 2, 2
		{[3]float64{0, 0, 0}, [3]float64{30, 20, 8}, [3]int{20, 10, 4}, 0, 0.15},   // X la plus petite
		{[3]float64{0, 0, 0}, [3]float64{300, 200, 80}, [3]int{10, 10, 4}, 0, 1},   // plafond
		{[3]float64{0, 0, 0}, [3]float64{30, 20, 8}, [3]int{10, 10, 4}, 0.5, 0.05}, // pas Z
		{[3]float64{-5, -5, -5}, [3]float64{5, 5, 5}, [3]int{4, 4, 4}, 0, 0.25},    // bornes negatives
	}
	for i, c := range cas {
		got := float32(BiaisNormalSondes(c.min, c.max, c.n, c.pasZ))
		if d := got - c.veut; d > 1e-7 || d < -1e-7 {
			t.Errorf("cas %d : %v, attendu %v", i, got, c.veut)
		}
	}
}
