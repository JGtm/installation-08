// Package himap — glb_lumieres.go : les lumieres posees publiees dans le GLB.
//
// `scenes[0].extras.levelupLights` : une entree par lampe omni ou projecteur (les autres types
// ne sont pas publies), `{"type": "omni" | "spot", "position": [x, y, z], "direction": [x, y,
// z], "color": [r, g, b], "energy": e, "range": r, "cone": [interieur, exterieur], "fogIntensity": f}`.
// La part de la lumiere que diffuse le brouillard volumetrique (lumieres.go) ; absente a 0.
// Position et direction du faisceau (DirectionProjecteur) en AXES HALO, cones entiers en degres.
//
// LOCAL-CHANGE (infinite-theater-3d): `Lumiere.Rays` publishes a Forge light's god-ray cone
// (RaysLumiere, read from mapvar.LightRays) as a `rays` sub-object; absent when the light
// has none. `{"intensity", "length", "width", "choice": "<hex>", "fadeStart", "fadeEnd",
// "nearFadeStart", "nearFadeEnd"}` (world units, onyx). A Forge light also carries `forge`:
// `{"active", "staticShadows", "dynamicShadows", "box": {"min", "max", "yawPitchRoll"?}, "gobo": "<hex>"}`
// (ForgeLampe, forge_lumieres.go; box and gobo only when present). A native light carries
// `staticShadows` and `dynamicShadows` at the top level (record +0x158 / +0x159).
package himap

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
)

// LOCAL-CHANGE: export the INFERRED near window (Library d992cb0) and spot light gobos (Library 76c8ae9).

// CleLumieresGLB : la cle de `scenes[0].extras` qui porte les lumieres posees.
const CleLumieresGLB = "levelupLights"

var nomsTypesLumiere = map[TypeLumiere]string{LumiereOmni: "omni", LumiereProjecteur: "spot"}

// RaysLumiere (LOCAL-CHANGE (infinite-theater-3d)) is a Forge light's god-ray cone, published
// in a `levelupLights` entry's `rays` field (mapvar.LightRays: the bag's cone fields, raw world
// units, each its registered default when left out). nil = the light has no cone.
type RaysLumiere struct {
	Intensity float64
	Length    float64
	Width     float64
	// Choice is the cone's `licn` id (0x9e8739fa for "Light Rays [Static]").
	Choice uint32
	// FadeStart, FadeEnd, NearFadeStart, NearFadeEnd (LOCAL-CHANGE (infinite-theater-3d, onyx)):
	// the cone's camera fades (mapvar.LightRays, bag .25 / .26 / .36 / .37), raw world units,
	// published as `fadeStart` / `fadeEnd` / `nearFadeStart` / `nearFadeEnd`.
	FadeStart, FadeEnd, NearFadeStart, NearFadeEnd float64
}

// extrasLumieres rend la liste publiable ; nil si aucune lampe n'est d'un type publie. gobo, s'il
// n'est pas nil, rend l'indice de texture du gobo d'un projecteur (faux : aucun).
func extrasLumieres(ls []Lumiere, gobo func(uint32) (int, bool)) []map[string]any {
	var out []map[string]any
	for _, l := range ls {
		nom, ok := nomsTypesLumiere[l.Type]
		if !ok {
			continue
		}
		// LOCAL-CHANGE: "Fog Intensity" (lumieres.go), omitted at 0 (infinite-library 2f213ca).
		// LOCAL-CHANGE (onyx/nit-light): "near" is the near window's start and end (+0x44, +0xE8) and
		// "farStart" the far window's start (+0xBC), "range" its end (+0x40): the exe's light fill
		// (lumieres.go, Lumiere fields).
		entree := map[string]any{
			"type": nom, "position": l.Position, "direction": AxeLumiere(l), "color": l.Couleur, // LOCAL-CHANGE: native spot pitch sign (AxeLumiere).
			"near": [2]float64{l.DebutProche, l.DebutLointain}, "farStart": l.LargeurProche, "energy": l.Energie * l.FacteurEnergie(), "range": l.Portee, "cone": [2]float64{l.ConeInterieur, l.ConeExterieur},
		}
		if l.Haut != nil { // LOCAL-CHANGE (onyx, fix/forge-light-cones): the light's own up axis, the gobo's roll.
			entree["up"] = *l.Haut
		}
		// LOCAL-CHANGE (onyx fix/placed-lights): the record's shading terms (CONFIRMED, Library
		// forge-light-bag.md "The light record, field by field"): minRoughness clamped to [0.05, 1]
		// (0x1407095de), the diffuse and specular scalars 0 or 1 from the switches, and the Camera
		// Distance Fade [start, end] (0x1404a9b48), omitted when its end is 0.
		entree["minRoughness"] = min(max(l.RugositeMin, 0.05), 1)
		entree["diffuse"], entree["specular"] = scalaire(l.Diffuse), scalaire(l.Speculaire)
		if l.FonduCamera[1] > 0 {
			entree["cameraFade"] = l.FonduCamera
		}
		// LOCAL-CHANGE (onyx/nit-light): "energy" carries the settled constant terms of the exe's
		// per-frame color (Lumiere.FacteurEnergie); a time-driven Intensity Function (periodic) is
		// published as `intensityFunction` {"fonction": the game function, "period": +0x20C}, its
		// value multiplying the energy at each instant.
		if f := l.Intensite; f != nil && f.Type == fonctionPeriodique {
			entree["intensityFunction"] = map[string]any{"fonction": *f, "period": l.PeriodeIntensite}
		}
		if l.Brouillard != 0 {
			entree["fogIntensity"] = l.Brouillard
		}
		if gobo != nil && l.Type == LumiereProjecteur && l.Gobos != 0 { // LOCAL-CHANGE (onyx, infinite-library 76c8ae9): the spot's projected gobo.
			if t, ok := gobo(l.Gobos); ok {
				entree["texture"] = t
			}
		}
		if r := l.Rays; r != nil { // LOCAL-CHANGE (infinite-theater-3d): the Forge light's god-ray cone.
			entree["rays"] = map[string]any{
				"intensity": r.Intensity, "length": r.Length, "width": r.Width,
				"choice": fmt.Sprintf("%08x", r.Choice),
				// LOCAL-CHANGE (infinite-theater-3d, onyx): the camera fades, raw world units.
				"fadeStart": r.FadeStart, "fadeEnd": r.FadeEnd, "nearFadeStart": r.NearFadeStart, "nearFadeEnd": r.NearFadeEnd,
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge light's switch and shadow flags
		// (ForgeLampe). `active` false: the light is off, the viewer draws no lamp for it.
		// LOCAL-CHANGE (onyx fix/native-lamp-shadows): a native light's shadow switches (record
		// +0x158 / +0x159, lumieres.go), named as the Forge ones; a Forge light keeps them in `forge`.
		if l.Forge == nil {
			entree["staticShadows"], entree["dynamicShadows"] = l.OmbreStatique, l.OmbreDynamique
		}
		if f := l.Forge; f != nil {
			forge := map[string]any{"active": f.Active, "staticShadows": f.StaticShadows, "dynamicShadows": f.DynamicShadows}
			// LOCAL-CHANGE (onyx, fix/forge-light-obb): the OBB's world corners, Halo axes, and
			// its .43 rotation when not zero; the gobo choice.
			if f.Box != nil {
				box := map[string]any{"min": f.Box[0], "max": f.Box[1]}
				if f.BoxYawPitchRoll != ([3]float64{}) {
					box["yawPitchRoll"] = f.BoxYawPitchRoll
				}
				forge["box"] = box
			}
			if f.ShadowStart > 0 {
				forge["shadowStart"] = f.ShadowStart
			}
			if f.Gobo != 0 {
				forge["gobo"] = fmt.Sprintf("%08x", f.Gobo)
			}
			entree["forge"] = forge
		}
		out = append(out, entree)
	}
	return out
}

// scalaire (LOCAL-CHANGE, onyx fix/placed-lights) is a switch as the record's 0 or 1 scalar.
func scalaire(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

// texturesGobos (LOCAL-CHANGE, onyx, infinite-library 76c8ae9) returns the lookup function for
// extrasLumieres that embeds each distinct `GobS` gobo image once as PNG; nil without gobos.
func texturesGobos(doc *gltfDoc, bin *tamponGLB, gobos map[uint32]*image.NRGBA) func(uint32) (int, bool) {
	if len(gobos) == 0 {
		return nil
	}
	faites := map[uint32]int{}
	return func(id uint32) (int, bool) {
		if t, ok := faites[id]; ok {
			return t, t >= 0
		}
		img := gobos[id]
		if img == nil {
			faites[id] = -1
			return 0, false
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			faites[id] = -1
			return 0, false
		}
		t := ajouteImage(doc, bin, buf.Bytes(), mimePNG)
		faites[id] = t
		return t, true
	}
}

// extrasSoleilStatique publishes the type-4 sun in the same Halo axes as spotlights.
func extrasSoleilStatique(ls []Lumiere) map[string]any {
	for _, l := range ls {
		if l.Type == LumiereSoleil {
			return map[string]any{"direction": DirectionProjecteur(l.Orientation), "color": l.Couleur, "energy": l.Energie}
		}
	}
	return nil
}
