// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library
// release/shafts mapextractor/internal/himap/glb_cones.go.

// Package himap — glb_cones.go: a level's or Forge variant's light cones in the GLB (cones.go).
//
// `scenes[0].extras.levelupLightCones`: `{"kinds": [...], "cones": [...]}`. A kind is one `licn`
// (DefinitionCone): `{"licn": "45e64481", "base": t, "detail": t, "baseTransform": [sx, sy, ox,
// oy], "detailTransform": [...], "black": b, "white": w, "depthFade": r, "depthFadeInvert": bool,
// "angleFade": [range, cutoff], "animations": [AnimationCone...]}`, t an index in `doc.textures`
// (one PNG per bitmap, shared; "detail" absent for a shader without one), with "baseSRGB" and
// "detailSRGB" saying whether the bitmap's curve is sRGB (Texture.SRGB), and
// "writeLightingIntensity" whether the cone writes the exposure meter's target, "manualExposure"
// and "exposureAmount" its material's manual exposure (cones.go). A cone is one placement:
// `{"kind": k, "position": [x, y, z], "direction": [x, y, z], "color": [r, g, b], "intensity": i,
// "size": [width, length], "near": [start, end], "far": [start, end]}`, positions and directions
// in HALO AXES, sizes and distances in game units.
package himap

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"sort"
)

// CleConesGLB is the key of `scenes[0].extras` that carries the light cones.
const CleConesGLB = "levelupLightCones"

// extrasCones returns the publishable light cones; nil when none of cs has a decoded kind.
func extrasCones(doc *gltfDoc, bin *tamponGLB, cs []ConeLumiere, dec ConesDecodes) map[string]any {
	if len(cs) == 0 || len(dec.Definitions) == 0 {
		return nil
	}
	textures := map[uint32]int{}
	texture := func(id uint32, img *image.NRGBA) (int, bool) {
		if t, ok := textures[id]; ok {
			return t, t >= 0
		}
		textures[id] = -1
		if img == nil {
			return 0, false
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return 0, false
		}
		t := ajouteImage(doc, bin, buf.Bytes(), mimePNG)
		textures[id] = t
		return t, true
	}
	// Kinds in GlobalID order, so a build writes the same GLB twice.
	ids := make([]uint32, 0, len(dec.Definitions))
	for id := range dec.Definitions {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	rang := map[uint32]int{}
	var kinds []map[string]any
	for _, id := range ids {
		d := dec.Definitions[id]
		base, ok := texture(d.Base, dec.Images[d.Base])
		if !ok {
			continue
		}
		k := map[string]any{
			"licn": fmt.Sprintf("%08x", id), "base": base, "baseTransform": d.TransformBase,
			"detailTransform": d.TransformDetail, "black": d.Noir, "white": d.Blanc,
			"depthFade": d.FonduProfondeur, "depthFadeInvert": d.FonduInverse, "angleFade": d.AngleFondu,
			"baseSRGB": dec.SRGB[d.Base], "writeLightingIntensity": d.EcritIntensite,
			"manualExposure": d.ExpositionManuelle, "exposureAmount": d.Exposition,
		}
		if d.Detail != 0 {
			if t, ok := texture(d.Detail, dec.Images[d.Detail]); ok {
				k["detail"] = t
				k["detailSRGB"] = dec.SRGB[d.Detail]
			}
		}
		if len(d.Animations) > 0 {
			k["animations"] = d.Animations
		}
		rang[id] = len(kinds)
		kinds = append(kinds, k)
	}
	var cones []map[string]any
	for _, c := range cs {
		k, ok := rang[c.Licn]
		if !ok {
			continue
		}
		cones = append(cones, map[string]any{
			"kind": k, "position": c.Position, "direction": c.Direction, "color": c.Couleur,
			"intensity": c.Intensite, "size": [2]float64{c.Largeur, c.Longueur}, "near": c.Proche, "far": c.Loin,
		})
	}
	if len(cones) == 0 {
		return nil
	}
	return map[string]any{"kinds": kinds, "cones": cones}
}
