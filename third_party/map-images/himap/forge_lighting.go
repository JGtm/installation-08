package himap

// LOCAL-CHANGE: Forge lighting metadata ported from infinite-library 4bb2f03.

// AtmosphereForge (LOCAL-CHANGE (infinite-theater-3d)) is a Forge variant's Light & Atmosphere
// settings beyond the Sun (root[1][39]; mapextractor/internal/filesreader/mapvar's Lighting doc
// comment, CONFIRMED against Forge's own panel on Solitude, 2026-11-23). Absent floats default
// to zero when read from a variant; absent color picks and Enabled stay nil. The volumetric
// fields override the level's fog (Brouillard.AppliqueForge); the rest is exported as read:
// the Atmospheric Fog section feeds the game's height-fog table and fake in-scattering, which the
// viewers do not draw yet.
type AtmosphereForge struct {
	BounceIntensity, SkyLightIntensity                                *float64
	WindYaw, WindPitch, WindSpeed                                     *float64
	SkyIntensity, SkySunIntensity, SkyTintIntensity, SunTintIntensity *float64
	SkyTint, SunTint, InscatterTint                                   *ForgeColorPick
	// SkyTintRgb, SunTintRgb and InscatterTintRgb are the tints' colors resolved in the Forge
	// lighting palette (forg 00000051), the same palette, space and 0-1 range as the resolved
	// sun color; nil when the pick names another palette.
	SkyTintRgb, SunTintRgb, InscatterTintRgb *[3]float64
	// BounceTint is the Light Bounce section's Bounce Tint pick and BounceTintRgb its resolved color;
	// the game's pick replaces the canvas Static Tint (Library sun-intensity-fill.md round 8).
	BounceTint                                                  *ForgeColorPick
	BounceTintRgb                                               *[3]float64
	FogOffset, FogNearFalloff, FogIntensity, FogDepthScale      *float64
	FogFalloffUp, FogFalloffDown, SkyFogIntensity, FogInscatter *float64
	VolumetricEnabled                                           *bool
	VolumetricDensity, VolumetricNear, VolumetricFar            *float64
	// LOCAL-CHANGE (infinite-theater-3d, onyx, fix/look-audit): the Sky Light section's tint and
	// directional tints, and the volumetric fog color (mapvar SkyLightTint, SkyDirectionalTint,
	// VolumetricColor). SkyLightTintRgb replaces the canvas Sky Tint (DWS 0x56, dwsg +0x7C);
	// SkyDirectionalRgb holds the five directional sky colors in the export's axis order
	// "+Z,+X,-X,+Y,-Y" (dwsg +0x88..+0xB8), each nil where the pick is "no color" or unresolved so
	// the canvas color stays (the game's fallback table 0x144e51b20 is the canvas's own colors,
	// filled by 0x140ac9f5c); VolumetricColorRgb replaces both volumetric fog colors (DWS 0x3f, 0x40).
	SkyLightTint       *ForgeColorPick
	SkyLightTintRgb    *[3]float64
	SkyDirectionalRgb  *[5]*[3]float64
	VolumetricColor    *ForgeColorPick
	VolumetricColorRgb *[3]float64
}

// ForgeColorPick (LOCAL-CHANGE (infinite-theater-3d)) is a Forge color override: an index and the
// palette selector it resolves in. Palette 2 is the Forge lighting palette, the same one the sun
// color resolves in; meshbuild resolves those picks to the sibling *Rgb fields. Picks naming
// another palette stay unresolved here.
type ForgeColorPick struct {
	Index, Palette int
}

// CleAtmosphereForgeGLB : la cle de `scenes[0].extras` qui porte les reglages Forge de lumiere et
// d'atmosphere de la carte (LOCAL-CHANGE (infinite-theater-3d) : voir AtmosphereForge).
const CleAtmosphereForgeGLB = "levelupForgeLighting"

// extrasAtmosphereForge rend les reglages par section du panneau Forge : lightBounce, skyLight,
// skyRendering, atmosphericFog, volumetric ; chaque valeur absente est omise, et nil sans aucune.
func extrasAtmosphereForge(a *AtmosphereForge) map[string]any {
	if a == nil {
		return nil
	}
	section := func(kv ...any) map[string]any {
		m := map[string]any{}
		for i := 0; i+1 < len(kv); i += 2 {
			switch x := kv[i+1].(type) {
			case *float64:
				if x != nil {
					m[kv[i].(string)] = *x
				}
			case *bool:
				if x != nil {
					m[kv[i].(string)] = *x
				}
			case *ForgeColorPick:
				if x != nil {
					m[kv[i].(string)] = map[string]any{"index": x.Index, "palette": x.Palette}
				}
			case *[3]float64:
				if x != nil {
					m[kv[i].(string)] = []any{x[0], x[1], x[2]}
				}
			case *[5]*[3]float64:
				// LOCAL-CHANGE (fix/look-audit): five colors, each null where the canvas keeps its own.
				if x != nil {
					l := make([]any, len(x))
					for k, c := range x {
						if c != nil {
							l[k] = []any{c[0], c[1], c[2]}
						}
					}
					m[kv[i].(string)] = l
				}
			}
		}
		return m
	}
	v := map[string]any{}
	for k, s := range map[string]map[string]any{
		"lightBounce": section("intensity", a.BounceIntensity, "tint", a.BounceTint, "tintRgb", a.BounceTintRgb),
		"skyLight":    section("intensity", a.SkyLightIntensity, "tint", a.SkyLightTint, "tintRgb", a.SkyLightTintRgb, "directionalRgb", a.SkyDirectionalRgb),
		"wind":        section("yaw", a.WindYaw, "pitch", a.WindPitch, "speed", a.WindSpeed),
		"skyRendering": section("skyIntensity", a.SkyIntensity, "sunIntensity", a.SkySunIntensity, "skyTint", a.SkyTint,
			"skyTintRgb", a.SkyTintRgb, "skyTintIntensity", a.SkyTintIntensity, "sunTint", a.SunTint,
			"sunTintRgb", a.SunTintRgb, "sunTintIntensity", a.SunTintIntensity),
		"atmosphericFog": section("offset", a.FogOffset, "nearFalloff", a.FogNearFalloff, "intensity", a.FogIntensity,
			"depthScale", a.FogDepthScale, "falloffUp", a.FogFalloffUp, "falloffDown", a.FogFalloffDown,
			"skyFogIntensity", a.SkyFogIntensity, "inscattering", a.FogInscatter, "inscatterTint", a.InscatterTint,
			"inscatterTintRgb", a.InscatterTintRgb),
		"volumetric": section("enabled", a.VolumetricEnabled, "density", a.VolumetricDensity, "nearRange", a.VolumetricNear,
			"farRange", a.VolumetricFar, "color", a.VolumetricColor, "colorRgb", a.VolumetricColorRgb),
	} {
		if len(s) > 0 {
			v[k] = s
		}
	}
	if len(v) == 0 {
		return nil
	}
	return map[string]any{CleAtmosphereForgeGLB: v}
}
