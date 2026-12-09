package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library ec1b6d8.

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"strings"
	"testing"
)

// regionSynth : une region du blob synthetique ; chaque octet de la sonde p vaut une marque de
// (region, p, position dans la tuile) pour suivre la recopie.
type regionSynth struct {
	min, max [3]float32
	n        [3]uint32
	prio     uint32
}

func chargeSynth(t *testing.T, regions []regionSynth, queue []byte) []byte {
	t.Helper()
	var c bytes.Buffer
	le := binary.LittleEndian
	_ = binary.Write(&c, le, uint32(0))
	_ = binary.Write(&c, binary.BigEndian, uint32(len(regions)))
	for ri, r := range regions {
		total := int(r.n[0] * r.n[1] * r.n[2])
		for _, v := range []any{r.min, uint32(0), r.max, uint32(0), r.n, float32(0.5), float32(0.5), r.prio,
			uint32(total * OctetsSondeForge), uint32(0x7ff7)} {
			_ = binary.Write(&c, le, v)
		}
		for p := 0; p < total; p++ {
			for k := 0; k < OctetsSondeForge; k++ {
				c.WriteByte(byte(ri*97 + p*31 + k))
			}
		}
	}
	c.Write(queue)
	return c.Bytes()
}

// enveloppeSynth enveloppe une charge comme un blob UGC (cf. l'en-tete de sondes_forge.go).
func enveloppeSynth(t *testing.T, charge []byte) []byte {
	t.Helper()
	var z bytes.Buffer
	w := zlib.NewWriter(&z)
	_, _ = w.Write(charge)
	_ = w.Close()
	var s bytes.Buffer
	s.WriteByte(0x10) // champ 0, int32
	s.WriteByte(0x03) // -2 en zigzag
	s.WriteByte(0x2b) // champ 1, liste
	s.WriteByte(bondInt8)
	s.Write(binary.AppendUvarint(nil, uint64(z.Len())))
	s.Write(z.Bytes())
	s.WriteByte(bondFin)
	corps := append(binary.AppendUvarint(nil, uint64(s.Len())), s.Bytes()...)
	out := binary.BigEndian.AppendUint32(nil, enveloppeVersion)
	out = binary.BigEndian.AppendUint32(out, uint32(len(corps)))
	out = binary.BigEndian.AppendUint32(out, enveloppeMagie)
	return append(out, corps...)
}

var regionsSynth = []regionSynth{
	{min: [3]float32{-4, -2, 0}, max: [3]float32{4, 2, 3}, n: [3]uint32{2, 1, 1}, prio: 0},
	{min: [3]float32{-1, -1, 1}, max: [3]float32{1, 1, 2}, n: [3]uint32{1, 2, 3}, prio: 1},
}

func TestLitSondesForge(t *testing.T) {
	s, err := LitSondesForge(enveloppeSynth(t, chargeSynth(t, regionsSynth, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Regions) != 2 {
		t.Fatalf("%d regions, attendu 2", len(s.Regions))
	}
	for ri, r := range s.Regions {
		w := regionsSynth[ri]
		for k := 0; k < 3; k++ {
			if r.Min[k] != float64(w.min[k]) || r.Max[k] != float64(w.max[k]) || r.Nombre[k] != int(w.n[k]) {
				t.Fatalf("region %d : %v..%v %v, attendu %v..%v %v", ri, r.Min, r.Max, r.Nombre, w.min, w.max, w.n)
			}
		}
		if r.Priorite != int(w.prio) || r.FonduXY != 0.5 || r.FonduZ != 0.5 {
			t.Fatalf("region %d : priorite %d fondu %v/%v", ri, r.Priorite, r.FonduXY, r.FonduZ)
		}
		l, h := r.Nombre[0]*TuileSonde, r.Nombre[1]*TuileSonde
		if len(r.Irradiance) != l*h*r.Nombre[2]*octetsIrradiance {
			t.Fatalf("region %d : %d o d'irradiance", ri, len(r.Irradiance))
		}
		// Le texel (i, j) de la sonde (x, y, z) au rangement du stlm est le texel (i, 7 - j) de la
		// tuile du blob.
		p := 0
		for z := 0; z < r.Nombre[2]; z++ {
			for y := 0; y < r.Nombre[1]; y++ {
				for x := 0; x < r.Nombre[0]; x++ {
					for j := 0; j < TuileSonde; j++ {
						for i := 0; i < TuileSonde; i++ {
							dst := ((z*h+y*TuileSonde+j)*l + x*TuileSonde + i) * octetsIrradiance
							src := ((TuileSonde-1-j)*TuileSonde + i) * octetsIrradiance
							if got, want := r.Irradiance[dst], byte(ri*97+p*31+src); got != want {
								t.Fatalf("region %d sonde %d texel (%d, %d) : %#x, attendu %#x", ri, p, i, j, got, want)
							}
						}
					}
					p++
				}
			}
		}
	}
}

// TestLitSondesForgeMoments : la tuile de moments (+256, 16x16 RG16F) sort au rangement du stlm,
// lignes retournees comme l'irradiance, et chaque region porte son biais normal. LOCAL-CHANGE
// (onyx), porte d'infinite-library c0332be5.
func TestLitSondesForgeMoments(t *testing.T) {
	s, err := LitSondesForge(enveloppeSynth(t, chargeSynth(t, regionsSynth, nil)))
	if err != nil {
		t.Fatal(err)
	}
	for ri, r := range s.Regions {
		l, h := r.Nombre[0]*TuileMoments, r.Nombre[1]*TuileMoments
		if len(r.Moments) != l*h*r.Nombre[2]*octetsMoment {
			t.Fatalf("region %d : %d o de moments", ri, len(r.Moments))
		}
		if want := BiaisNormalSondes(r.Min, r.Max, r.Nombre, 0); r.BiaisNormal != want || want <= 0 {
			t.Fatalf("region %d : biais %v, attendu %v", ri, r.BiaisNormal, want)
		}
		p := 0
		for z := 0; z < r.Nombre[2]; z++ {
			for y := 0; y < r.Nombre[1]; y++ {
				for x := 0; x < r.Nombre[0]; x++ {
					for j := 0; j < TuileMoments; j++ {
						for i := 0; i < TuileMoments*octetsMoment; i++ {
							dst := (z*h+y*TuileMoments+j)*l*octetsMoment + x*TuileMoments*octetsMoment + i
							src := 8*8*4 + (TuileMoments-1-j)*TuileMoments*octetsMoment + i
							if got, want := r.Moments[dst], byte(ri*97+p*31+src); got != want {
								t.Fatalf("region %d sonde %d ligne %d octet %d : %#x, attendu %#x", ri, p, j, i, got, want)
							}
						}
					}
					p++
				}
			}
		}
	}
}

// TestLitSondesForgeVisCiel : la tuile de vue du ciel (+1280, 8x8 octets) sort au rangement de
// SkyVis du stlm (un octet par texel, au rangement de l'irradiance), lignes retournees. LOCAL-CHANGE (onyx).
func TestLitSondesForgeVisCiel(t *testing.T) {
	s, err := LitSondesForge(enveloppeSynth(t, chargeSynth(t, regionsSynth, nil)))
	if err != nil {
		t.Fatal(err)
	}
	for ri, r := range s.Regions {
		l, h := r.Nombre[0]*TuileSonde, r.Nombre[1]*TuileSonde
		if len(r.SkyVis) != l*h*r.Nombre[2] || len(r.SkyVis)*octetsIrradiance != len(r.Irradiance) {
			t.Fatalf("region %d : %d o de vue du ciel pour %d o d'irradiance", ri, len(r.SkyVis), len(r.Irradiance))
		}
		p := 0
		for z := 0; z < r.Nombre[2]; z++ {
			for y := 0; y < r.Nombre[1]; y++ {
				for x := 0; x < r.Nombre[0]; x++ {
					for j := 0; j < TuileSonde; j++ {
						for i := 0; i < TuileSonde; i++ {
							dst := (z*h+y*TuileSonde+j)*l + x*TuileSonde + i
							src := decalageVisCielForge + (TuileSonde-1-j)*TuileSonde + i
							if got, want := r.SkyVis[dst], byte(ri*97+p*31+src); got != want {
								t.Fatalf("region %d sonde %d ligne %d texel %d : %#x, attendu %#x", ri, p, j, i, got, want)
							}
						}
					}
					p++
				}
			}
		}
	}
}

// TestLitSondesForgeRefus : une enveloppe ou un compte qui ne tombe pas juste est une erreur,
// jamais des sondes a moitie lues.
func TestLitSondesForgeRefus(t *testing.T) {
	bon := enveloppeSynth(t, chargeSynth(t, regionsSynth, nil))
	magie := bytes.Clone(bon)
	magie[11] = 0
	longueur := bytes.Clone(bon)[:len(bon)-1]
	queue := enveloppeSynth(t, chargeSynth(t, regionsSynth, []byte{0, 0, 0, 0}))
	courte := chargeSynth(t, regionsSynth, nil)
	courte = enveloppeSynth(t, courte[:len(courte)-1])
	plat := []regionSynth{{min: [3]float32{0, 0, 0}, max: [3]float32{1, 0, 1}, n: [3]uint32{1, 1, 1}}}
	for nom, c := range map[string]struct {
		b     []byte
		cause string
	}{
		"magie":    {magie, "enveloppe"},
		"longueur": {longueur, "enveloppe"},
		"queue":    {queue, "finissent"},
		"courte":   {courte, "region 1"},
		"plate":    {enveloppeSynth(t, chargeSynth(t, plat, nil)), "incoherente"},
	} {
		if _, err := LitSondesForge(c.b); err == nil || !strings.Contains(err.Error(), c.cause) {
			t.Errorf("%s : err %v, attendu %q", nom, err, c.cause)
		}
	}
}

// TestFluxEnveloppeListeCourte : une liste de moins de 7 octets porte son compte dans l'en-tete.
func TestFluxEnveloppeListeCourte(t *testing.T) {
	corps := []byte{6, 0x10, 0x03, 0x2b, byte(4<<5) | bondInt8, 1, 2, 3}
	b := binary.BigEndian.AppendUint32(nil, enveloppeVersion)
	b = binary.BigEndian.AppendUint32(b, uint32(len(corps)))
	b = binary.BigEndian.AppendUint32(b, enveloppeMagie)
	z, err := fluxEnveloppe(append(b, corps...))
	if err != nil || !bytes.Equal(z, []byte{1, 2, 3}) {
		t.Fatalf("flux %v, err %v", z, err)
	}
}
