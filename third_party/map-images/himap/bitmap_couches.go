// Package himap — bitmap_couches.go : une COUCHE d'un tableau de textures (`bitm` a profondeur).
//
// Disposition lue sur le tableau des emblemes d'equipe (932de821, 8 couches 512 x 512 BC7, pixels
// en ligne) : les niveaux de mip sont ranges NIVEAU PAR NIVEAU, toutes les couches d'un niveau
// a la suite ; la couche k du plus grand niveau commence donc a k fois sa taille. Seuls les
// formats compresses par blocs (taille calculable) et les pixels en ligne sont lus.
package himap

// LOCAL-CHANGE: user-visible strings translated to English.
// LOCAL-CHANGE (infinite-theater-3d): the layer size and its decode come from ../bitmapdecode.

import (
	"fmt"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/bitmapdecode"
)

// enteteDe lit l'en-tete du bitmap `id` et ses octets bruts.
func enteteDe(idx *ModuleIndex, id uint32) (enteteBitmap, []byte, error) {
	m, f, ok := idx.entree(id)
	if !ok || f.Group != GroupeBitmap {
		return enteteBitmap{}, nil, fmt.Errorf("himap: bitmap %#x absent from the indexed modules", id)
	}
	brut, err := m.Extract(f)
	if err != nil {
		return enteteBitmap{}, nil, err
	}
	tag := brut
	if n := f.HeaderSize + f.TagDataSize; n > 0 && n <= len(brut) {
		tag = brut[:n]
	}
	e, err := litEnteteBitmap(tag)
	if err != nil {
		return enteteBitmap{}, nil, err
	}
	if f.ActualResourceSize <= 0 {
		return e, nil, nil
	}
	return e, f.Donnees(brut), nil
}

// profondeurBitmap : le nombre de couches et le format du bitmap `id`.
func (a *Arsenal) profondeurBitmap(id uint32) (prof, format int, ok bool) {
	e, _, err := enteteDe(a.geo, id)
	if err != nil {
		return 0, 0, false
	}
	return e.prof, e.format, true
}

// FormatBitmap is the pixel format code of bitmap `id` (bitmapdecode's table: 0 is a8_unorm),
// false when its header is unreadable. LOCAL-CHANGE (infinite-theater-3d, fix/camo-activation).
func (a *Arsenal) FormatBitmap(id uint32) (int, bool) {
	_, format, ok := a.profondeurBitmap(id)
	return format, ok
}

// LitCoucheBitmap decode la couche `couche` du premier bitmap d'un tableau de textures, a son plus
// grand niveau, reduite sous la cote.
func LitCoucheBitmap(idx *ModuleIndex, id uint32, couche, cote int) (Texture, error) {
	e, donnees, err := enteteDe(idx, id)
	if err != nil {
		return Texture{}, err
	}
	return litCouche(id, e, donnees, couche, cote)
}

// litCouche decode la couche `couche` du bitmap `id` deja extrait, d'en-tete `e` et de pixels
// `donnees`. LOCAL-CHANGE (infinite-theater-3d): split out of LitCoucheBitmap for LitFeuille.
func litCouche(id uint32, e enteteBitmap, donnees []byte, couche, cote int) (Texture, error) {
	if couche < 0 || couche >= e.prof {
		return Texture{}, fmt.Errorf("himap: bitmap %#x: layer %d outside its %d", id, couche, e.prof)
	}
	fm, ok := bitmapdecode.Lookup(e.format)
	// LOCAL-CHANGE (infinite-theater-3d, onyx/nit-grenades2): an uncompressed array whose rows need
	// no pitch padding is read too, at the same level-major offsets: 112e6ca9 (512x512x4
	// b8g8r8a8_unorm, the Skewer's, Mangler's and Spiker's firing sprites) holds its four largest
	// levels first, each a whole centered sprite at k x 1 MiB (gamefiles probe, 2026-12-01).
	if !ok || (!fm.Compressed() && fm.PitchedSize(e.larg, e.haut) != fm.LevelSize(e.larg, e.haut)) {
		return Texture{}, fmt.Errorf("%w : %d", ErrFormatBitmap, e.format)
	}
	if donnees == nil {
		return Texture{}, fmt.Errorf("himap: bitmap %#x: pixels outside the tag, not read", id)
	}
	taille := fm.LevelSize(e.larg, e.haut)
	debut := couche * taille
	if debut+taille > len(donnees) {
		return Texture{}, fmt.Errorf("himap: bitmap %#x: layer %d outside the data", id, couche)
	}
	return decodeNiveau(donnees[debut:debut+taille], e.larg, e.haut, fm, bitmapdecode.Tight, cote)
}

// LitFeuille (LOCAL-CHANGE (infinite-theater-3d)) hands the layers of the bitmap `id` to `couche` in
// order, each at most `cote` texels on a side, with their number, and answers how a shader reads
// the bitmap: what BitmapParticule gives for each layer and EspaceBitmap for the bitmap, the tag
// unpacked once instead of once an answer.
func (a *Arsenal) LitFeuille(id uint32, cote int, couche func(k, nombre int, t Texture) error) (srgb, signe bool, err error) {
	m, f, ok := a.geo.entree(id)
	if !ok || f.Group != GroupeBitmap {
		return false, false, fmt.Errorf("himap: unreadable bitmap %08x", id)
	}
	brut, err := m.Extract(f)
	if err != nil {
		return false, false, fmt.Errorf("himap: unreadable bitmap %08x: %w", id, err)
	}
	tag := brut
	if n := f.HeaderSize + f.TagDataSize; n > 0 && n <= len(brut) {
		tag = brut[:n]
	}
	e, err := litEnteteBitmap(tag)
	if err != nil {
		return false, false, fmt.Errorf("himap: unreadable bitmap %08x: %w", id, err)
	}
	srgb, signe = courbeEnSRGB(e.courbe) || formatTonemappe(e.format), formatsSignes[e.format]
	var donnees []byte
	if f.ActualResourceSize > 0 {
		donnees = f.Donnees(brut)
	}
	for k := 0; k < e.prof; k++ {
		var t Texture
		if e.prof == 1 {
			t, err = litPremier(m, f, brut, e, cote)
		} else {
			t, err = litCouche(id, e, donnees, k, cote)
		}
		if err != nil {
			return false, false, err
		}
		if err := couche(k, e.prof, t); err != nil {
			return false, false, err
		}
	}
	return srgb, signe, nil
}
