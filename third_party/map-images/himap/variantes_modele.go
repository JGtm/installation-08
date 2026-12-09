// Package himap — variantes_modele.go : la VARIANTE de modele qu'un objet pose choisit.
//
// Un `mode` (render_model) range ses sections par region et par permutation ; la permutation 0
// de chaque region est le modele par defaut. Un objet pose par le scenario nomme une VARIANTE
// (StringID, record de placement +0x194) que son `hlmt` (model) traduit, region par region, en
// une permutation : une palette chargee y prend ses caisses au lieu de ses bidons, et une region
// dont la permutation choisie manque au `mode` ne dessine rien.
//
// Grammaire du `hlmt`, lue sur Recharge (palette `hlmt 7fa76b1a`) :
//
//	root +0xf4 : variantes, 364 o (nom @+0, regions @+0x34)
//	region      : 32 o (nom de la region @+0, permutations @+0x8)
//	permutation : 44 o (nom @+0, probabilite f32 @+0xc)
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"context"
	"fmt"
	"log/slog"
)

// Grammaire des variantes d'un `hlmt`.
const (
	hlmtOffVariantes      = 0xf4
	varianteStride        = 364
	varianteOffRegions    = 0x34
	regionVarStride       = 32
	regionVarOffPerms     = 0x8
	permVarStride         = 44
	permVarOffProbabilite = 0xc
)

// VarianteModele : nom de region -> nom de la permutation que la variante y dessine. Une region
// absente de la table garde sa permutation par defaut.
type VarianteModele map[uint32]uint32

// LitVarianteModele lit la variante `nom` d'un tag `hlmt` deja decompresse. ok faux quand le tag
// ne porte pas cette variante.
func LitVarianteModele(hlmt []byte, nom uint32) (VarianteModele, bool, error) {
	return litVarianteOu(hlmt, func(nomK uint32, _ int) bool { return nomK == nom })
}

// LitVarianteModeleRang0 reads the hlmt's variants[0] (the variant at index 0, whatever its name);
// ok false when the tag has no variant.
// LOCAL-CHANGE (onyx, fix/default-variant): the game's last resolution step (decode/q-variant
// 39fbff42).
func LitVarianteModeleRang0(hlmt []byte) (VarianteModele, bool, error) {
	return litVarianteOu(hlmt, func(_ uint32, k int) bool { return k == 0 })
}

// litVarianteOu reads the first variant of the hlmt's variants block that `retient` accepts (by
// name and index).
func litVarianteOu(hlmt []byte, retient func(nom uint32, k int) bool) (VarianteModele, bool, error) {
	ti, err := meilleurTagInfo(hlmt)
	if err != nil {
		return nil, false, fmt.Errorf("himap: hlmt header: %w", err)
	}
	offs, cibles, err := ti.rootBlockRefs()
	if err != nil {
		return nil, false, err
	}
	for i, o := range offs {
		if o != hlmtOffVariantes {
			continue
		}
		abs, taille := ti.blockAbs(cibles[i])
		for k := 0; abs >= 0 && (k+1)*varianteStride <= taille; k++ {
			if retient(uint32(u32(ti.tag, abs+k*varianteStride)), k) {
				return regionsDeLaVariante(ti, cibles[i], k), true, nil
			}
		}
	}
	return nil, false, nil
}

// regionsDeLaVariante lit les regions de la variante de rang k du bloc `bloc`.
func regionsDeLaVariante(ti tagInfo, bloc, k int) VarianteModele {
	out := VarianteModele{}
	regions := ti.subBlockTarget(bloc, k*varianteStride+varianteOffRegions)
	if regions < 0 {
		return out
	}
	abs, taille := ti.blockAbs(regions)
	for r := 0; abs >= 0 && (r+1)*regionVarStride <= taille; r++ {
		nomRegion := uint32(u32(ti.tag, abs+r*regionVarStride))
		if perm, ok := permutationRetenue(ti, ti.subBlockTarget(regions, r*regionVarStride+regionVarOffPerms)); ok {
			out[nomRegion] = perm
		}
	}
	return out
}

// permutationRetenue rend la permutation la plus probable du bloc (la premiere a egalite) : le
// jeu tire au sort entre plusieurs, la vue fixe n'en montre qu'une.
func permutationRetenue(ti tagInfo, bloc int) (uint32, bool) {
	if bloc < 0 {
		return 0, false
	}
	abs, taille := ti.blockAbs(bloc)
	var nom uint32
	meilleure, lu := -1.0, false
	for p := 0; abs >= 0 && (p+1)*permVarStride <= taille; p++ {
		o := abs + p*permVarStride
		if prob := f32(ti.tag, o+permVarOffProbabilite); prob > meilleure {
			nom, meilleure, lu = uint32(u32(ti.tag, o)), prob, true
		}
	}
	return nom, lu
}

// varianteDuPlacement resout la variante `nom` d'un objet par ses `hlmt` (le premier qui la
// porte). nil sans variante nommee ni `hlmt` qui la porte : le modele garde ses permutations par
// defaut.
func varianteDuPlacement(ctx context.Context, idx *ModuleIndex, objet []byte, nom uint32) VarianteModele {
	if nom == 0 {
		return nil
	}
	v, _ := lecteurVariantes(ctx, idx, objet).nom(nom)
	return v
}

// LOCAL-CHANGE (onyx, fix/default-variant): the game's variant resolution for a placed object,
// CONFIRMED in the exe by the Library (decode/q-variant 39fbff42), in order:
//  1. the placement's variant name (placement data +0xc, scenario record +0x194), if nonzero and
//     the hlmt has it;
//  2. else the object's `default model variant` (object root +0x70), if nonzero and the hlmt has
//     it (a nonzero placement name the hlmt lacks also retries with +0x70);
//  3. else the hlmt's variants[0], the variant at INDEX 0 (variants block hlmt +0xf4, count
//     +0x104, stride 0x16c), whatever its name.
// Live Fire's S7 pad (mach fca8a400, placement variant 0, +0x70 at 0) thus takes hlmt 4dc28d8e
// variants[0]: permutation 8b341226, ring 811b3953.

// lecteurVariante reads variants from an object's hlmt(s): `nom` the first that carries the name,
// `rang0` the first hlmt's variants[0]; ok false when none.
type lecteurVariante struct {
	nom   func(nom uint32) (VarianteModele, bool)
	rang0 func() (VarianteModele, bool)
}

// lecteurVariantes reads variants from the object's hlmt tags.
func lecteurVariantes(ctx context.Context, idx *ModuleIndex, objet []byte) lecteurVariante {
	lit := func(lis func([]byte) (VarianteModele, bool, error)) (VarianteModele, bool) {
		for _, h := range refsVehicule(objet, idx, "hlmt") {
			tag, err := idx.Extract(h)
			if err != nil {
				slog.DebugContext(ctx, "unreadable hlmt", "id", fmt.Sprintf("%08x", h), "err", err)
				continue
			}
			v, ok, err := lis(tag)
			if err != nil {
				slog.DebugContext(ctx, "unreadable hlmt variants", "id", fmt.Sprintf("%08x", h), "err", err)
				continue
			}
			if ok {
				return v, true
			}
		}
		return nil, false
	}
	return lecteurVariante{
		nom: func(nom uint32) (VarianteModele, bool) {
			return lit(func(t []byte) (VarianteModele, bool, error) { return LitVarianteModele(t, nom) })
		},
		rang0: func() (VarianteModele, bool) { return lit(LitVarianteModeleRang0) },
	}
}

// resoutVariante applies the three steps to placement name `nom` and the object's +0x70 `defaut`.
// repli is true when the variant came from step 2 or 3 (or none was found): onyx used to draw each
// region's first permutation there.
func resoutVariante(nom, defaut uint32, lit lecteurVariante) (v VarianteModele, repli bool) {
	if nom != 0 {
		if v, ok := lit.nom(nom); ok {
			return v, false
		}
	}
	if defaut != 0 {
		if v, ok := lit.nom(defaut); ok {
			return v, true
		}
	}
	if v, ok := lit.rang0(); ok {
		return v, true
	}
	return nil, true
}

// variantePosee is resoutVariante on an object tag's hlmt(s) and its own +0x70.
func variantePosee(ctx context.Context, idx *ModuleIndex, objet []byte, nom uint32) (VarianteModele, bool) {
	return resoutVariante(nom, varianteParDefautObjet(objet), lecteurVariantes(ctx, idx, objet))
}

// varianteDuMode is variant `v` as drawn on asset `a`: for a variant resolved by step 2 or 3
// (repli), a region whose named permutation the `mode` lacks keeps its first permutation.
// INFERRED (OPEN in the game: the hlmt bakes such a permutation as runtime index 0xffffffff, e.g.
// hlmt daf7f543 / object 000161b2, and what the renderer then draws is not decoded): this keeps
// onyx's earlier drawing for those regions (the first permutation) rather than make parts vanish.
// A variant named by the placement itself (step 1) keeps the old rule: the region draws nothing.
func varianteDuMode(a *RuntimeGeoAsset, groupe string, v VarianteModele, repli bool) VarianteModele {
	if !repli || len(v) == 0 || groupe != GroupeMode {
		return v
	}
	regions, err := ModeRegions(a.info.tag)
	if err != nil {
		return v
	}
	out, _ := sansPermutationsManquantes(regions, v)
	return out
}

// sansPermutationsManquantes returns `v` without the regions whose permutation the render model's
// `regions` lack (they fall back to their first permutation, permutationDeLaRegion), and how many
// it dropped. `v` is not modified.
func sansPermutationsManquantes(regions []Region, v VarianteModele) (VarianteModele, int) {
	out, manquantes := VarianteModele{}, 0
	for r, p := range v {
		out[r] = p
	}
	for _, r := range regions {
		p, nommee := out[r.Name]
		if !nommee {
			continue
		}
		trouvee := false
		for _, perm := range r.Permutations {
			if perm.Name == p {
				trouvee = true
				break
			}
		}
		if !trouvee {
			delete(out, r.Name)
			manquantes++
		}
	}
	return out, manquantes
}
