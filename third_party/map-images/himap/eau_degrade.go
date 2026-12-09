// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-12-01, ported from infinite-library
// ff8181bf (mapextractor/internal/himap/eau.go there; renamed here because onyx's eau.go is the
// forward water shader 0278b76b's decode).
package himap

// Water stopgap (infinite-library docs/research/water-dxil.md, top box, 2026-12-01). Shader
// af9d815d is a live tessellated water shader (hull 0701aa37, domain 604bf3c3, pixel 657d415a) on
// four materials (Live Fire's 5224ce89 and 89775ef0, 59f0e8b1, acf9df3b). Its pixel program draws
// a depth-blended fog color over a screen-space refraction of what lies behind, with two scrolling
// normal layers and foam; none of that is decoded into the drawing yet. The generic reader took
// the ripple normal map 2dd8bc65 as the color (a green-purple sheet). Until the real draw lands,
// the water is a flat layer of its own fog color, the midpoint of fog_color_top and fog_color_btm
// (5224ce89: (0.031, 0.040, 0.028) and (0.017, 0.030, 0.032), linear), and the ripple map that was
// read as color becomes the layer's normal map.

const (
	shaderEau            = 0xaf9d815d
	nomEauBrouillardHaut = 0x1af33263 // fog_color_top
	nomEauBrouillardBas  = 0x206fb94a // fog_color_btm
)

// couchesEau rewrites the layers the generic reader gave a water material: one flat layer of the
// water's fog color, keeping the first layer's map and transform as its normal map. c is returned
// unchanged when the shader does not declare both fog colors.
func couchesEau(c *Couches, params ParametresShader, constantes lecteurConstantes) *Couches {
	haut, okH := params[nomEauBrouillardHaut]
	bas, okB := params[nomEauBrouillardBas]
	if !okH || !okB {
		return c
	}
	h, b := constantes.rgb(haut), constantes.rgb(bas)
	var couleur [3]float32
	for i := range couleur {
		couleur[i] = (h[i] + b[i]) / 2
	}
	k := Couche{
		Sorte: CoucheDegrade, IndiceRouge: true, Opacite: 1, Melange: 1, MelangeNormale: 1,
		Transfo: transfoNeutre, TransfoControle: transfoNeutre, TransfoNormale: transfoNeutre,
		Teinte: [3]float32{1, 1, 1}, Haut: couleur, Milieu: couleur, Bas: couleur,
	}
	if c != nil && len(c.Couches) > 0 {
		premiere := c.Couches[0]
		k.Bitmap, k.Transfo = premiere.Bitmap, premiere.Transfo
		k.Normale, k.TransfoNormale = premiere.Bitmap, premiere.Transfo
	}
	return &Couches{Couches: []Couche{k}}
}
