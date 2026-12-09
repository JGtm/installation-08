package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the material processing kind of a shader.
//
// A shader's pixel programs name their material processing kind in their reflection metadata
// (the `$Globals` member type `k_MaterialProcessing<kind>`: Default, CompositeDefault,
// VirtualTextureDefault; infinite-library census_quality_names_gamefiles_test.go, SOLVED.md
// "How parameter names are recovered"). The kind is a compile-path label with no data of its own
// (composite-dxil.md section 1), but the two layered kinds blend their template layers on height
// differently (composite-dxil.md, "Follow-up: the height-blend threshold form", CONFIRMED in the
// DXIL of 3b309bf4 / 269c9333 for CompositeDefault and 5b53188f / 72991dc4 for Default), so the
// viewer needs to know which one a material is drawn by. Read once per shader: its bytecode
// references in walk order, the first program whose metadata names a kind gives it.

import "strings"

// prefixeTraitement opens the metadata string that names a program's processing kind.
const prefixeTraitement = "k_MaterialProcessing"

// LecteurTraitements rend le genre de traitement d'un shader ("" quand aucun programme lisible ne
// le nomme).
type LecteurTraitements func(shader uint32) string

// traitementDesChaines rend le genre nomme par les chaines de metadonnees d'un programme : le
// suffixe de la premiere qui commence par k_MaterialProcessing, "" sinon.
func traitementDesChaines(chaines []string) string {
	for _, s := range chaines {
		if k, ok := strings.CutPrefix(s, prefixeTraitement); ok && k != "" {
			return k
		}
	}
	return ""
}

// traitementDuProgramme lit le genre de traitement d'un tag `shbc` deja decompresse : sa
// metadonnee de reflexion (chunk STAT, a defaut DXIL). "" quand il ne se lit pas ou n'en nomme
// aucun.
func traitementDuProgramme(tag []byte) string {
	_, tb, err := readShaderTag(tag, shbcLayout)
	if err != nil {
		return ""
	}
	data, _ := shbcContainer(tag, tb)
	ct, err := parseDXBC(data)
	if err != nil {
		return ""
	}
	prog := ct.chunk("STAT")
	if prog == nil {
		prog = ct.chunk("DXIL")
	}
	if prog == nil {
		return ""
	}
	md, err := readDxilMetadata(prog)
	if err != nil {
		return ""
	}
	return traitementDesChaines(md.strings())
}

// traitementDuShader lit le genre de traitement du tag `shdv` `tag` : ses references de bytecode
// dans l'ordre du parcours, resolues dans `idx` ; le premier programme qui en nomme un le donne.
func traitementDuShader(tag []byte, idx *ModuleIndex) string {
	rd, err := readLayout(tag, shdvLayout)
	if err != nil {
		return ""
	}
	vus := map[uint32]bool{}
	for _, r := range rd.Refs {
		if r.ID == 0 || r.ID == nullGlobalID || vus[r.ID] || (r.Group != "" && r.Group != GroupeShaderBytecode) {
			continue
		}
		vus[r.ID] = true
		if g, _, ok := idx.Lookup(r.ID); !ok || g != GroupeShaderBytecode {
			continue
		}
		b, err := idx.Extract(r.ID)
		if err != nil {
			continue
		}
		if k := traitementDuProgramme(b); k != "" {
			return k
		}
	}
	return ""
}

// lecteurTraitements lit le genre de traitement de chaque shader une fois.
func lecteurTraitements(idx *ModuleIndex) LecteurTraitements {
	lus := map[uint32]string{}
	return func(id uint32) string {
		if k, deja := lus[id]; deja {
			return k
		}
		k := ""
		if g, _, ok := idx.Lookup(id); ok && g == GroupeShader {
			if tag, err := idx.Extract(id); err == nil {
				k = traitementDuShader(tag, idx)
			}
		}
		lus[id] = k
		return k
	}
}
