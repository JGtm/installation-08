package himap

// LOCAL-CHANGE: tests ported from infinite-library 4bb2f03.

import "testing"

// TestExtrasAtmosphereForge: nil without an AtmosphereForge or with one whose fields are all nil;
// otherwise one section per part of Forge's panel, each holding only the values the variant sets.
func TestExtrasAtmosphereForge(t *testing.T) {
	if extrasAtmosphereForge(nil) != nil {
		t.Fatal("nil AtmosphereForge produced extras")
	}
	if extrasAtmosphereForge(&AtmosphereForge{}) != nil {
		t.Fatal("empty AtmosphereForge produced extras")
	}
	f := func(v float64) *float64 { return &v }
	on := true
	got := extrasAtmosphereForge(&AtmosphereForge{
		SkyLightIntensity: f(5), SkyTint: &ForgeColorPick{Index: 66, Palette: 2},
		WindYaw: f(0), WindPitch: f(90), WindSpeed: f(1),
		FogIntensity: f(1), InscatterTint: &ForgeColorPick{Index: 107, Palette: 2},
		VolumetricEnabled: &on, VolumetricDensity: f(0.002), VolumetricFar: f(60),
	})
	v, ok := got[CleAtmosphereForgeGLB].(map[string]any)
	if !ok {
		t.Fatalf("missing %s: %v", CleAtmosphereForgeGLB, got)
	}
	if _, present := v["lightBounce"]; present {
		t.Fatal("an unset section is present")
	}
	if s := v["skyLight"].(map[string]any); s["intensity"] != 5.0 {
		t.Fatalf("skyLight %v", s)
	}
	if s := v["wind"].(map[string]any); s["yaw"] != 0.0 || s["pitch"] != 90.0 || s["speed"] != 1.0 {
		t.Fatalf("wind %v", s)
	}
	if s := v["skyRendering"].(map[string]any); s["skyTint"].(map[string]any)["index"] != 66 || len(s) != 1 {
		t.Fatalf("skyRendering %v", s)
	}
	// Resolved tint colors are nil here: their RGB keys stay absent.
	sky := v["skyRendering"].(map[string]any)
	if _, present := sky["skyTintRgb"]; present {
		t.Fatalf("nil skyTintRgb exported: %v", sky)
	}
	if _, present := v["skyRendering"].(map[string]any)["sunTintRgb"]; present {
		t.Fatal("nil sunTintRgb exported")
	}
	if s := v["atmosphericFog"].(map[string]any); s["intensity"] != 1.0 || s["inscatterTint"].(map[string]any)["palette"] != 2 {
		t.Fatalf("atmosphericFog %v", s)
	}
	if _, present := v["atmosphericFog"].(map[string]any)["inscatterTintRgb"]; present {
		t.Fatal("nil inscatterTintRgb exported")
	}
	s := v["volumetric"].(map[string]any)
	if s["enabled"] != true || s["density"] != 0.002 || s["farRange"] != 60.0 {
		t.Fatalf("volumetric %v", s)
	}
	if _, present := s["nearRange"]; present {
		t.Fatal("unset nearRange present")
	}
	// Set resolved tint colors export as [r, g, b] arrays next to their picks.
	gotRgb := extrasAtmosphereForge(&AtmosphereForge{
		SkyTint: &ForgeColorPick{Index: 66, Palette: 2}, SkyTintRgb: &[3]float64{0.5, 0.90625, 1},
		SunTint: &ForgeColorPick{Index: 82, Palette: 2}, SunTintRgb: &[3]float64{0.5, 0.53125, 1},
		InscatterTint: &ForgeColorPick{Index: 107, Palette: 2}, InscatterTintRgb: &[3]float64{1, 0.75, 0.984375},
	})
	vRgb, ok := gotRgb[CleAtmosphereForgeGLB].(map[string]any)
	if !ok {
		t.Fatalf("missing %s: %v", CleAtmosphereForgeGLB, gotRgb)
	}
	checkRgb := func(name string, s map[string]any, want [3]float64) {
		t.Helper()
		g, ok := s[name].([]any)
		if !ok || len(g) != 3 || g[0] != want[0] || g[1] != want[1] || g[2] != want[2] {
			t.Fatalf("%s %v, want %v", name, s[name], want)
		}
	}
	checkRgb("skyTintRgb", vRgb["skyRendering"].(map[string]any), [3]float64{0.5, 0.90625, 1})
	checkRgb("sunTintRgb", vRgb["skyRendering"].(map[string]any), [3]float64{0.5, 0.53125, 1})
	checkRgb("inscatterTintRgb", vRgb["atmosphericFog"].(map[string]any), [3]float64{1, 0.75, 0.984375})
}

// TestAppliqueForge: the variant's Volumetric section replaces only the fields it sets.
func TestAppliqueForge(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	b := Brouillard{Actif: true, Densite: 0.01, Proche: 0.1, Lointain: 60, Exposant: 3}
	b.AppliqueForge(nil)
	if b.Forge {
		t.Fatal("nil atmosphere marked the fog")
	}
	b.AppliqueForge(&AtmosphereForge{SkyLightIntensity: f(5)})
	if b.Forge {
		t.Fatal("an atmosphere without a Volumetric section marked the fog")
	}
	off := false
	b.AppliqueForge(&AtmosphereForge{VolumetricEnabled: &off, VolumetricDensity: f(0.002), VolumetricNear: f(0), VolumetricFar: f(40)})
	want := Brouillard{Actif: false, Densite: 0.002, Proche: 0, Lointain: 40, Exposant: 3, Forge: true}
	if b != want {
		t.Fatalf("got %+v, want %+v", b, want)
	}
	var nilFog *Brouillard
	nilFog.AppliqueForge(&AtmosphereForge{VolumetricDensity: f(1)}) // a map without fog stays without
}

// TestForgeSkyLightTintsExtras (fix/look-audit): the Sky Light tint and the five directional
// colors go out under skyLight, null where the canvas keeps its color; the volumetric color sets
// both fog colors.
func TestForgeSkyLightTintsExtras(t *testing.T) {
	tint := [3]float64{0.652, 0.465, 0.267}
	dir := [5]*[3]float64{nil, &tint, nil, nil, nil}
	x := extrasAtmosphereForge(&AtmosphereForge{SkyLightTintRgb: &tint, SkyDirectionalRgb: &dir})
	sky := x[CleAtmosphereForgeGLB].(map[string]any)["skyLight"].(map[string]any)
	if got := sky["tintRgb"].([]any); got[0] != 0.652 || got[2] != 0.267 {
		t.Fatalf("tintRgb %v", got)
	}
	d := sky["directionalRgb"].([]any)
	if len(d) != 5 || d[0] != nil || d[1].([]any)[1] != 0.465 || d[4] != nil {
		t.Fatalf("directionalRgb %v", d)
	}
	b := Brouillard{Actif: true, Couleur1: [3]float64{1, 1, 1}, Couleur2: [3]float64{1, 1, 1}}
	b.AppliqueForge(&AtmosphereForge{VolumetricColorRgb: &tint})
	if !b.Forge || b.Couleur1 != tint || b.Couleur2 != tint {
		t.Fatalf("volumetric color %+v", b)
	}
}
