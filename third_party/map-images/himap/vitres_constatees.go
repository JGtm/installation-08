// Package himap — vitres_constatees.go : les materiaux dont l'aspect en jeu tranche la question
// « vitre ou non » quand leurs marqueurs lus (`Materiau.Verre`, `PasseTransparente`) se trompent.
//
// Deux erreurs connues. Des vitres dessinees par un shader propre a une carte, qui ne declare
// pas le bloc verre et dont rien dans le tag ne dit la transparence. Et des surfaces opaques
// dessinees par un shader a bloc verre : leurs reglages sont ceux d'une vraie vitre, seul le
// masque de couches (texture de l'emplacement 0) differe.
//
// Chaque entree est un constat dans le jeu, pas une deduction : on n'y ajoute qu'un materiau vu
// en jeu, designe dans la vue 3D par l'inspecteur de surfaces (Alt+clic, poste de
// developpement).
package himap

// vitresConstatees : GlobalID `mat ` -> vitre (true) ou surface opaque (false).
var vitresConstatees = map[uint32]bool{
	0x669f626c: true, // Recharge : vitres du grenier et vitre avant de la turbine (shader 377bfad9)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): 0x8bc0a3d0 (Recharge, corner of the pool, shader
	// ff2a209d) was listed opaque here; its opaque blend mode now says so (Materiau.voitAuTravers).
}

// shadersVitres : les shaders dont tout materiau constate en jeu est une vitre (sept constats sur
// deux cartes, aucune paroi opaque). Un constat par materiau de vitresConstatees l'emporte.
var shadersVitres = map[uint32]bool{
	0x71ea41c5: true,
	// LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-12-10: shader 377bfad9 is on 8 materials in
	// the whole game (libtool `about 377bfad9`), every one blended in its tag (alpha blend mode 3,
	// fe83e339 5), and both seen in game are glass: Recharge's attic windows (669f626c) and
	// Aquarius's Blue Courtyard floor panel over the cyan pipes (8c5613ad, aquarius_tour 35.6 s).
	// The other six are on Aquarius (25d3d004, 5811f87b, 5f62a6f9, 65dd1c35, a07e5971 share
	// 8c5613ad's layer bitmap e358dd07). Their one color layer had them drawn opaque (Opaque).
	0x377bfad9: true,
}
