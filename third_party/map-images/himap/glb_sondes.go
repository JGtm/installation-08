// Package himap — glb_sondes.go : la lumiere cuite (sondes d'irradiance) publiee dans le GLB.
//
// `scenes[0].extras.levelupProbes` :
//
//	{"tile": 8, "momentsTile": 16, "regions": [{"min": [x, y, z], "max": [x, y, z],
//	  "count": [nx, ny, nz], "priority": p, "blend": [xy, z], "normalBias": b,
//	  "irradiance": <bufferView>, "skyVis": <bufferView>, "moments": <bufferView>}, ...]}
//
// Bornes en AXES HALO, comme le soleil ; chaque `irradiance` designe une vue du tampon binaire
// qui porte les texels R11G11B10 de la region tels que le jeu les stocke (repere de l'octaedre et
// rangement : en-tete de sondes.go). `skyVis` (LOCAL-CHANGE, onyx) designe, quand la region en
// porte, la vue du ciel lue du rang de l'irradiance + 1 du `bitm` des sondes : meme dimensions et
// rangement que l'irradiance, un octet r8 par texel. `moments` (LOCAL-CHANGE, onyx, porte
// d'infinite-library c0332be5), present quand la region en porte, designe les texels RG16F de ses
// moments de visibilite (R distance moyenne, G carre moyen, demi-flottants petit-boutistes),
// (nx * 16) x (ny * 16) x nz texels serres, X d'abord, puis Y, puis Z, au meme repere ;
// `normalBias` est le `m_normalBias` du jeu pour la region (sondes.go, BiaisNormalSondes). Les
// deux nourrissent le test de Chebyshev de chaque coin (docs/research/native-probe-moments.md de
// la Library).
package himap

// CleSondesGLB : la cle de `scenes[0].extras` qui porte les sondes de la carte.
const CleSondesGLB = "levelupProbes"

// ajouteSondes verse l'irradiance de chaque region dans le tampon, et sa vue du ciel et ses
// moments quand ils existent, et rend la description des regions ; nil sans sondes.
func ajouteSondes(doc *gltfDoc, bin *tamponGLB, s *SondesLumiere) map[string]any {
	if s == nil || len(s.Regions) == 0 {
		return nil
	}
	vue := func(d []byte) int {
		bin.aligne4()
		off := bin.Len()
		bin.ajoute(d)
		doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: off, ByteLength: len(d)})
		return len(doc.BufferViews) - 1
	}
	regions := make([]map[string]any, 0, len(s.Regions))
	for _, r := range s.Regions {
		region := map[string]any{
			"min": r.Min, "max": r.Max, "count": r.Nombre, "priority": r.Priorite,
			"blend": [2]float64{r.FonduXY, r.FonduZ}, "irradiance": vue(r.Irradiance),
			// LOCAL-CHANGE (onyx) : le m_normalBias de la region.
			"normalBias": r.BiaisNormal,
		}
		// LOCAL-CHANGE (onyx) : la vue du ciel, dans sa propre vue du tampon quand la region en porte.
		if r.SkyVis != nil {
			region["skyVis"] = vue(r.SkyVis)
		}
		// LOCAL-CHANGE (onyx) : les moments, absents quand la region n'en porte pas.
		if len(r.Moments) > 0 {
			region["moments"] = vue(r.Moments)
		}
		regions = append(regions, region)
	}
	return map[string]any{"tile": TuileSonde, "momentsTile": TuileMoments, "regions": regions}
}
