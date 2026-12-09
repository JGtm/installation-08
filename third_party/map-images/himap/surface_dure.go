// Package himap — surface_dure.go : les textures des materiaux de surface dure (armes).
//
// Le shader de surface dure ne porte pas les couches des shaders de niveau : la couleur d'une arme
// vient du systeme de revetements du jeu (styles de materiau du modele, non lus ici). Le materiau
// lie quatre images, aux emplacements de son bloc postprocess :
//
//	masque A, masque B : les zones de revetement (une zone par canal R, V, B ; noir = zone de base)
//	ASG                : occlusion (R), rayures d'usure (V), salissure (B)
//	normale            : X, Y (convention DirectX, V vers le bas de l'image)
//
// Les noms des parametres du shader (hachages) ne sont pas resolus : la table tient les
// emplacements, lus sur le shader. Le role de chaque image est celui des noms des fichiers
// extraits par la communaute (`asg_control`, `mask_0_control`, `mask_1_control`, `normal`).
package himap

// emplacementsSurface : les emplacements des quatre images dans le bloc postprocess d'un shader de
// surface dure.
type emplacementsSurface struct {
	masqueA, masqueB, normale, asg int
}

// shadersSurfaceDure : les shaders de surface dure des armes, par GlobalID. Les deux portent les
// memes images dans le meme ordre ; le second les range 4 octets plus tot (constate sur leurs
// images : zones a aplats, zones a liseres, normale, occlusion a rayures).
var shadersSurfaceDure = map[uint32]emplacementsSurface{
	0xa12c98fe: {masqueA: 4, masqueB: 12, normale: 20, asg: 28},
	0x4dac018a: {masqueA: 0, masqueB: 8, normale: 16, asg: 24},
}

// ZoneSurface (LOCAL-CHANGE (infinite-theater-3d)): one decoded coating zone (or grime layer) of
// a hard-surface material (`mwsy -> mwpl -> mwsw`), matching shdv 0x4dac018a / shbc 0xdc0f2c8a.
// All RGB colors are linear.
type ZoneSurface struct {
	Actif          bool
	MelangeCouleur bool       // slot_k_color_blend (shbc dc0f2c8a L1184, L1296, ...)
	Degrade        uint32     // mwsw +0x28 gradient bitmap GlobalID (0: neutral mid-gradient)
	Echelle        [2]float32 // mwsw +0x10 swatch UV scale (multiplied by Densite)
	Haut           [3]float32 // linear top_color    (mwsw +0x94 variant +0x04)
	Milieu         [3]float32 // linear mid_color    (mwsw +0x94 variant +0x10)
	Bas            [3]float32 // linear bottom_color (mwsw +0x94 variant +0x1C)
	RugBlanc       float32    // mwsw +0x3C roughness at grad.B = 1
	RugNoir        float32    // mwsw +0x40 roughness at grad.B = 0
	Metal          float32    // mwsw +0x60 metallic
	RayureCouleur  [3]float32 // mwsw +0x70 scratch_color (linear RGB)
	RayureRug      float32    // mwsw +0x80 scratch_roughness
	RayureMetal    float32    // mwsw +0x84 scratch_metallic
}

// RevetementSurface (LOCAL-CHANGE (infinite-theater-3d)): decoded 7-zone coating, grime, and
// scratch parameters for a hard-surface material (`mwsy -> mwpl -> mwsw` + `mat ` texel density
// and postprocess clip/blend constants).
type RevetementSurface struct {
	Zones      [zonesMax]ZoneSurface
	Salete     ZoneSurface // Actif when grime_amount > 0 and grime swatch resolves
	Densite    [2]float32  // mat parameter texel_density (default [1, 1])
	RayureAmt  float32     // mwsy style +0x30 scratch_amount
	RayureClip float32     // postprocess scratch_clip (default 255)
	SaleteAmt  float32     // mwsy style +0x38 grime_amount
	SaleteClip float32     // postprocess grunge_clip (default 255)
}

// SurfaceDure : les images d'un materiau de surface dure, par GlobalID de bitmap (0 : absente),
// et son revetement resolu (`Revetement`, nil sans style `mwsy` lisible).
type SurfaceDure struct {
	MasqueA    uint32
	MasqueB    uint32
	ASG        uint32
	Normale    uint32
	Revetement *RevetementSurface
}

// surfaceDureDuShader rend les images d'un materiau de surface dure ; nil pour un autre shader, ou
// quand le materiau ne lie aucune image.
func surfaceDureDuShader(shader uint32, textures map[int]uint32) *SurfaceDure {
	e, ok := shadersSurfaceDure[shader]
	if !ok {
		return nil
	}
	s := SurfaceDure{
		MasqueA: textures[e.masqueA],
		MasqueB: textures[e.masqueB],
		ASG:     textures[e.asg],
		Normale: textures[e.normale],
	}
	if s == (SurfaceDure{}) {
		return nil
	}
	return &s
}

// bitmaps rend les images liees, sans les absentes.
func (s SurfaceDure) bitmaps() []uint32 {
	var out []uint32
	for _, id := range []uint32{s.MasqueA, s.MasqueB, s.ASG, s.Normale} {
		if id != 0 {
			out = append(out, id)
		}
	}
	return out
}

// bitmapsDegrades rend les bitmaps de degrade (`mwsw +0x28`) des zones actives et de la salissure
// du revetement, sans doublon ni zero.
func (s SurfaceDure) bitmapsDegrades() []uint32 {
	if s.Revetement == nil {
		return nil
	}
	vu := map[uint32]bool{}
	var out []uint32
	ajoute := func(z ZoneSurface) {
		if z.Actif && z.Degrade != 0 && !vu[z.Degrade] {
			vu[z.Degrade] = true
			out = append(out, z.Degrade)
		}
	}
	for _, z := range s.Revetement.Zones {
		ajoute(z)
	}
	ajoute(s.Revetement.Salete)
	return out
}
