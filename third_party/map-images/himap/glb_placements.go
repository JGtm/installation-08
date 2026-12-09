// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library
// mapextractor/internal/himap/glb_placements.go.

// Package himap — glb_placements.go: the scenario's other ambient placements published in the
// GLB, beside the effects of glb_annotation.go and the light cones of glb_cones.go (which onyx
// already decodes from the same levl block and draws: this file does not touch it).
//
// `scenes[0].extras.levelupLensFlares` and `levelupFlocks`: one entry per placement whose
// reference is not null — `{"lens": "<hex8>", "position": [x, y, z], "orientation": [yaw, pitch,
// roll]}`, and `{"flock": "<hex8>", "position": [x, y, z]}` plus `"creature"` / `"scenery"` only
// when those references are not null. Position and orientation are in HALO AXES, game units and
// radians, the same convention as the lights (lumieres.go): LensFlareScenario and FlockScenario
// read them that way (lens_scenario.go, flocks_scenario.go).
package himap

import "fmt"

// CleLensFlaresGLB is the key of `scenes[0].extras` that carries the placed lens flares.
const CleLensFlaresGLB = "levelupLensFlares"

// CleFlocksGLB is the key of `scenes[0].extras` that carries the placed flocks.
const CleFlocksGLB = "levelupFlocks"

// extrasLensFlares returns the publishable placed lens flares; nil when ls carries none with a
// non-null reference.
func extrasLensFlares(ls []LensFlareScenario) []map[string]any {
	var out []map[string]any
	for _, l := range ls {
		if l.Lens == 0 {
			continue
		}
		out = append(out, map[string]any{
			"lens":        fmt.Sprintf("%08x", l.Lens),
			"position":    l.Position,
			"orientation": l.Orientation,
		})
	}
	return out
}

// extrasFlocks returns the publishable placed flocks; nil when fs carries none with a non-null
// reference. The "creature" and "scenery" keys appear only when their reference is not null.
func extrasFlocks(fs []FlockScenario) []map[string]any {
	var out []map[string]any
	for _, f := range fs {
		if f.Flck == 0 {
			continue
		}
		entree := map[string]any{
			"flock":    fmt.Sprintf("%08x", f.Flck),
			"position": f.Position,
		}
		if f.Creature != 0 {
			entree["creature"] = fmt.Sprintf("%08x", f.Creature)
		}
		if f.ProxyObject != 0 {
			entree["scenery"] = fmt.Sprintf("%08x", f.ProxyObject)
		}
		out = append(out, entree)
	}
	return out
}
