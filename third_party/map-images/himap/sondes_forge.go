// Package himap — sondes_forge.go : la lumiere cuite d'une carte Forge, son `lightprobes.blob`.
//
// Une carte publiee sur un canevas fo* porte, a cote de son `map.mvar`, un `lightprobes.blob` :
// les sondes cuites POUR les objets places (celles du `stlm` du canevas l'ont ete pour le canevas
// vide). Meme nature de sonde que le `stlm` (sondes.go) : grilles par region, trois tuiles
// octaedriques par sonde. Mesure le 2026-11-22 sur cinq cartes (Solitude, Empyrean, Aqueduct,
// The Pit, Isolation ; docs/SOLVED.md « Forge light probes blob »), chaque compte tombant a
// l'octet.
//
// ENVELOPPE (gros-boutiste) : [u32 2][u32 taille - 12][u32 0x001FFFFF], puis une structure Bond
// CompactBinary v2 precedee de sa longueur (varint) : champ 0 int32, champ 1 list<int8> = un flux
// zlib, fin de structure.
//
// CHARGE INFLATEE (petit-boutiste, sauf le compte) :
//
//	+0 u32 0 ; +4 u32 GROS-boutiste : nombre de regions ; puis, par region :
//	  +0  3 x f32 min (axes Halo), +12 u32 0
//	  +16 3 x f32 max,             +28 u32 0
//	  +32 3 x u32 sondes en X, Y, Z
//	  +44 / +48 f32 : fondu horizontal / vertical (0,5 partout)
//	  +52 u32 priorite (0 la grille de la carte, 1 celle d'un « Light probe marker »)
//	  +56 u32 taille des donnees = sondes x OctetsSondeForge
//	  +60 u32 non initialise (ignore)
//	  puis les sondes, X d'abord, puis Y, puis Z, OctetsSondeForge chacune :
//	    +0    tuile 8x8 R11G11B10 flottant : l'irradiance (bordure octaedrique d'un texel)
//	    +256  tuile 16x16 RG16F : distance moyenne et son carre (moments de visibilite)
//	    +1280 tuile 8x8 d'octets : la vue du ciel
//
// Les sondes sont au centre des cellules, comme celles du `stlm`. REPERE DES TUILES : centre +Z,
// i croissant +X, j croissant -Y, l'oppose du `stlm` sur Y (trois mesures concordantes, SOLVED).
// LitSondesForge rend l'irradiance au rangement et au repere du `stlm` : la carte Forge se publie
// sous la meme cle GLB que ses sondes de canevas (glb_sondes.go). Les moments et la vue du ciel
// (LOCAL-CHANGE, onyx) suivent le meme rangement.
package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library ec1b6d8.

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
)

// FichierSondesForge : le nom du fichier de sondes dans le dossier d'une carte Forge publiee.
const FichierSondesForge = "lightprobes.blob"

const (
	// OctetsSondeForge : une sonde du blob, ses trois tuiles (cf. l'en-tete).
	OctetsSondeForge = 8*8*4 + 16*16*4 + 8*8

	enveloppeVersion = 2
	enveloppeMagie   = 0x001FFFFF
	enteteForge      = 8
	regionForge      = 64
	// inflateMax borne la charge inflatee (la plus grosse mesuree : 18 Mo).
	inflateMax = 256 << 20
)

var errEnveloppe = errors.New("himap: enveloppe de sondes Forge invalide")

// LitSondesForge decode un `lightprobes.blob` (cf. l'en-tete). Erreur si l'enveloppe, le flux ou
// un compte ne tombe pas juste.
func LitSondesForge(blob []byte) (SondesLumiere, error) {
	z, err := fluxEnveloppe(blob)
	if err != nil {
		return SondesLumiere{}, err
	}
	zr, err := zlib.NewReader(bytes.NewReader(z))
	if err != nil {
		return SondesLumiere{}, fmt.Errorf("himap: sondes Forge : %w", err)
	}
	charge, err := io.ReadAll(io.LimitReader(zr, inflateMax+1))
	if err != nil {
		return SondesLumiere{}, fmt.Errorf("himap: sondes Forge : %w", err)
	}
	if len(charge) > inflateMax {
		return SondesLumiere{}, fmt.Errorf("himap: sondes Forge : charge inflatee au-dela de %d o", inflateMax)
	}
	return litChargeSondesForge(charge)
}

// fluxEnveloppe rend le flux zlib du champ 1 de l'enveloppe UGC.
func fluxEnveloppe(b []byte) ([]byte, error) {
	if len(b) < 12 || binary.BigEndian.Uint32(b) != enveloppeVersion ||
		int(binary.BigEndian.Uint32(b[4:])) != len(b)-12 || binary.BigEndian.Uint32(b[8:]) != enveloppeMagie {
		return nil, errEnveloppe
	}
	r := lecteurBond{b: b, o: 12}
	if _, ok := r.varint(); !ok { // longueur de la structure
		return nil, errEnveloppe
	}
	for {
		id, typ, ok := r.entete()
		switch {
		case !ok:
			return nil, errEnveloppe
		case typ == bondFin:
			return nil, fmt.Errorf("%w : pas de flux", errEnveloppe)
		case typ == bondInt32:
			if _, ok := r.varint(); !ok {
				return nil, errEnveloppe
			}
		case typ == bondListe && id == 1:
			return r.listeOctets()
		default:
			return nil, fmt.Errorf("%w : champ %d de type %d", errEnveloppe, id, typ)
		}
	}
}

// Types Bond CompactBinary lus par l'enveloppe.
const (
	bondFin   = 0
	bondListe = 11
	bondInt8  = 14
	bondInt32 = 16
)

// lecteurBond lit le peu de CompactBinary v2 que porte l'enveloppe.
type lecteurBond struct {
	b []byte
	o int
}

func (r *lecteurBond) varint() (uint64, bool) {
	v, n := binary.Uvarint(r.b[r.o:])
	if n <= 0 {
		return 0, false
	}
	r.o += n
	return v, true
}

// entete lit l'en-tete d'un champ : identifiant sur les 3 bits hauts (6 et 7 : 1 ou 2 octets a
// suivre), type sur les 5 bas.
func (r *lecteurBond) entete() (id, typ int, ok bool) {
	if r.o >= len(r.b) {
		return 0, 0, false
	}
	h := r.b[r.o]
	r.o++
	id, typ = int(h>>5), int(h&0x1f)
	switch id {
	case 6:
		if r.o+1 > len(r.b) {
			return 0, 0, false
		}
		id = int(r.b[r.o])
		r.o++
	case 7:
		if r.o+2 > len(r.b) {
			return 0, 0, false
		}
		id = int(binary.LittleEndian.Uint16(r.b[r.o:]))
		r.o += 2
	}
	return id, typ, true
}

// listeOctets lit une list<int8> : type d'element sur 5 bits, compte sur les 3 hauts (moins un ;
// 0 : varint a suivre).
func (r *lecteurBond) listeOctets() ([]byte, error) {
	if r.o >= len(r.b) || int(r.b[r.o]&0x1f) != bondInt8 {
		return nil, fmt.Errorf("%w : liste qui n'est pas d'octets", errEnveloppe)
	}
	n := uint64(r.b[r.o] >> 5)
	r.o++
	if n == 0 {
		v, ok := r.varint()
		if !ok {
			return nil, errEnveloppe
		}
		n = v
	} else {
		n--
	}
	if n > uint64(len(r.b)-r.o) {
		return nil, fmt.Errorf("%w : liste de %d o sur %d", errEnveloppe, n, len(r.b)-r.o)
	}
	return r.b[r.o : r.o+int(n)], nil
}

// litChargeSondesForge decode la charge inflatee (cf. l'en-tete) ; elle doit finir sur la
// derniere region.
func litChargeSondesForge(c []byte) (SondesLumiere, error) {
	if len(c) < enteteForge {
		return SondesLumiere{}, fmt.Errorf("himap: sondes Forge : charge de %d o", len(c))
	}
	n := int(binary.BigEndian.Uint32(c[4:]))
	o := enteteForge
	regions := make([]RegionSondes, 0, min(n, 16))
	for i := 0; i < n; i++ {
		r, fin, err := regionSondesForge(c, o)
		if err != nil {
			return SondesLumiere{}, fmt.Errorf("himap: sondes Forge, region %d : %w", i, err)
		}
		regions = append(regions, r)
		o = fin
	}
	if o != len(c) {
		return SondesLumiere{}, fmt.Errorf("himap: sondes Forge : %d regions finissent a %d o sur %d", n, o, len(c))
	}
	return SondesLumiere{Regions: regions}, nil
}

// regionSondesForge decode la region dont l'en-tete est a `o` et rend la fin de ses donnees.
func regionSondesForge(c []byte, o int) (RegionSondes, int, error) {
	if o+regionForge > len(c) {
		return RegionSondes{}, 0, fmt.Errorf("en-tete hors de la charge (%d o)", len(c))
	}
	le := binary.LittleEndian
	f := func(k int) float64 { return float64(math.Float32frombits(le.Uint32(c[o+k:]))) }
	var r RegionSondes
	total := 1
	for k := 0; k < 3; k++ {
		r.Min[k], r.Max[k] = f(4*k), f(16+4*k)
		r.Nombre[k] = int(le.Uint32(c[o+32+4*k:]))
		if r.Nombre[k] <= 0 || r.Nombre[k] > 1<<12 || !(r.Max[k] > r.Min[k]) {
			return RegionSondes{}, 0, fmt.Errorf("incoherente (%v sondes, %v..%v)", r.Nombre, r.Min, r.Max)
		}
		total *= r.Nombre[k]
	}
	r.FonduXY, r.FonduZ = f(44), f(48)
	r.Priorite = int(int32(le.Uint32(c[o+52:])))
	taille := int(le.Uint32(c[o+56:]))
	debut := o + regionForge
	if taille != total*OctetsSondeForge || debut+taille > len(c) {
		return RegionSondes{}, 0, fmt.Errorf("%d o de donnees pour %v sondes (%d o chacune, %d o restants)",
			taille, r.Nombre, OctetsSondeForge, len(c)-debut)
	}
	r.Irradiance = irradianceRangementStlm(c[debut:debut+taille], r.Nombre)
	// LOCAL-CHANGE (onyx), porte d'infinite-library c0332be5 : les moments du blob et le biais
	// normal (meme formule que le `stlm`, INFERE : meme constructeur de regions).
	r.Moments = momentsRangementStlm(c[debut:debut+taille], r.Nombre)
	r.BiaisNormal = BiaisNormalSondes(r.Min, r.Max, r.Nombre, 0)
	// LOCAL-CHANGE (onyx) : la vue du ciel du blob (+1280, 8x8 unorm8, le genre de la texture 2 du
	// `stlm` ; lightprobes-blob.md de la Library), au rangement et au repere de l'irradiance. Sans
	// elle le terme de ciel du jeu restait a zero sur toute carte Forge (pvSkyTint coupe faute de
	// vue du ciel).
	r.SkyVis = visCielRangementStlm(c[debut:debut+taille], r.Nombre)
	return r, debut + taille, nil
}

// decalageVisCielForge : la tuile de vue du ciel dans une sonde du blob, apres l'irradiance et
// les moments. LOCAL-CHANGE (onyx).
const decalageVisCielForge = 8*8*4 + 16*16*4

// visCielRangementStlm : la meme recopie pour la tuile de vue du ciel (+1280, TuileSonde x
// TuileSonde, un octet par texel), lignes retournees comme l'irradiance : elle sort aux dimensions
// et au rangement de RegionSondes.SkyVis du `stlm`. LOCAL-CHANGE (onyx).
func visCielRangementStlm(d []byte, n [3]int) []byte {
	return tuilesRangementStlm(d, n, decalageVisCielForge, TuileSonde, 1)
}

// irradianceRangementStlm recopie la tuile d'irradiance de chaque sonde au rangement du `stlm`
// ((nx x TuileSonde) x (ny x TuileSonde) x nz texels, une tuile par sonde) en retournant ses
// lignes : j croissant -Y dans le blob, +Y dans le `stlm`.
func irradianceRangementStlm(d []byte, n [3]int) []byte {
	return tuilesRangementStlm(d, n, 0, TuileSonde, octetsIrradiance)
}

// momentsRangementStlm : la meme recopie pour la tuile de moments (+256, TuileMoments x
// TuileMoments RG16F). LOCAL-CHANGE (onyx).
func momentsRangementStlm(d []byte, n [3]int) []byte {
	return tuilesRangementStlm(d, n, 8*8*4, TuileMoments, octetsMoment)
}

// tuilesRangementStlm recopie la tuile carree de `tuile` texels de `octets` octets que chaque
// sonde du blob porte a `decalage` au rangement du `stlm`, lignes retournees.
func tuilesRangementStlm(d []byte, n [3]int, decalage, tuile, octets int) []byte {
	ligne := tuile * octets
	l := n[0] * tuile
	out := make([]byte, l*n[1]*tuile*n[2]*octets)
	p := 0
	for z := 0; z < n[2]; z++ {
		for y := 0; y < n[1]; y++ {
			for x := 0; x < n[0]; x++ {
				src := d[p*OctetsSondeForge+decalage:]
				for j := 0; j < tuile; j++ {
					dst := ((z*n[1]*tuile+y*tuile+j)*l + x*tuile) * octets
					s := (tuile - 1 - j) * ligne
					copy(out[dst:dst+ligne], src[s:s+ligne])
				}
				p++
			}
		}
	}
	return out
}
