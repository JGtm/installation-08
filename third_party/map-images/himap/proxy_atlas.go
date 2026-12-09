// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library a664f8e0
// (docs/research/livefire-wall-sharpness.md).
//
// Package himap — proxy_atlas.go : les maillages « proxy » de Live Fire, qu'on ne dessine pas.
//
// docs/research/livefire-wall-sharpness.md. Le shader `2aaf6012` ne lit qu'une carte de couleur,
// une normale et une carte de controle, sur le jeu UV 0 a l'echelle 1 (tous ses programmes DXIL),
// et ses materiaux lient des atlas 2048 cuits de tout un ensemble de batiments (pas une matiere qui
// se repete). Ses 12 maillages visibles (sgh_interlock et academy_tutorial, les seules cartes qui
// l'emploient sur les 31 installees) sont places en fin de liste des instances de chaque structure,
// en categorie d'asset `vista` (11 sur 12), avec un fondu a 8 000-40 000 wu : une doublure de loin.
// Ils COINCIDENT avec la vraie geometrie : 99,8 % de la surface du sol et 67,5 % du mur a moins de
// 0,02 wu (6 mm) d'une autre surface (mesure par echantillons, CONFIRMED). Dessines par-dessus, ils
// recouvrent ou z-combattent la vraie matiere avec leur atlas a 15,6 texels par metre : la « bouillie »
// du mur et du sol de Live Fire. Le jeu montre la vraie matiere de pres ; comment il cache la
// doublure n'est pas trace (INFERRED : par la distance).
package himap

// shaderProxyAtlas : le shader des doublures cuites de Live Fire.
const shaderProxyAtlas = 0x2aaf6012

// retireProxysAtlas retire des groupes visibles les triangles dont le materiau est dessine par
// shaderProxyAtlas, et rend leur nombre. Les sommets restent (non references) : le groupe n'est
// pas recompacte, comme pour un materiau inconnu.
func (m *MaillageMonde) retireProxysAtlas() int {
	n := 0
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the instanced groups too (plantes_instanciees.go).
	for _, g := range append([]*GroupeMaillage{&m.Structure, &m.Decor}, m.groupesPlantes()...) {
		n += g.retireMateriaux(func(id uint32) bool {
			mat, ok := m.Materiaux[id]
			return ok && mat.Shader == shaderProxyAtlas
		})
	}
	return n
}

// retireMateriaux retire du groupe les triangles des materiaux que `retire` designe ; rend le
// nombre de triangles retires.
func (g *GroupeMaillage) retireMateriaux(retire func(uint32) bool) int {
	n := 0
	for id, ix := range g.Indices {
		if retire(id) {
			n += len(ix) / 3
			delete(g.Indices, id)
		}
	}
	return n
}
