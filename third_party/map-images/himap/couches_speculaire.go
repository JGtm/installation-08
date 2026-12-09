// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE: port the layer reflectance, roughness and metal switches from infinite-library
// 4aacabf (mapextractor/internal/himap/couches_speculaire.go, its TestLectureSpeculaire).
package himap

// A layer above the base changes F0, the roughness or the metal only when its
// layerN_enable_ior / _roughness / _metallic switch, when the shader declares it, is set; a
// shader without the switch always mixes. The roughness is the control map's blue scaled by
// roughness_black + roughness_white (see couches_hauteur.go litMatiere).

// layerN_ior is F0 itself, not an index of refraction.
var nomsF0 = [4]uint32{0x2db3d912, 0x4ad7f02b, 0x402c6b59, 0x0ea1c1f1}

// Per layer, the switches layerN_enable_ior, layerN_enable_roughness and layerN_enable_metallic
// (zero for the base layer, which has no switch: it covers the whole surface).
var nomsF0Actifs = [4][3]uint32{
	{},
	{0x15da646c, 0x4d297415, 0xa08bde87},
	{0x7d64b772, 0xf17fcff3, 0x99cdc308},
	{0xfd4338d5, 0xbb07f959, 0xf89691e9},
}

// litSpeculaire gives k its reflectance (F0, nil when the shader does not declare it or its
// switch cuts it) and cuts its roughness or metal when their switch is zero.
func litSpeculaire(k *Couche, rang int, params ParametresShader, c lecteurConstantes) {
	coupe := func(nom uint32) bool {
		o, ok := octetParam(params, nom)
		return ok && c.u32(o) == 0
	}
	act := nomsF0Actifs[rang]
	if o, ok := octetParam(params, nomsF0[rang]); ok && !coupe(act[0]) {
		f0 := c.f(o)
		k.F0 = &f0
	}
	k.SansRugosite = coupe(act[1])
	k.SansMetal = coupe(act[2])
}
