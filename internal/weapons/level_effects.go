// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"context"
	"fmt"
	"log/slog"
	"slices"

	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"
)

type LevelPlacement struct {
	Effect      string     `json:"effect"`
	Position    [3]float64 `json:"position"`
	Orientation [3]float64 `json:"orientation"`
	// Flags are the placement's flags (himap EffetScenario.Drapeaux; bit 0 "Don't create
	// automatically": the game or a script starts it, it does not play from the map's start).
	// Absent when zero.
	Flags uint16 `json:"flags,omitempty"`
}

// LevelLensFlare is one distinct `lens` tag a map scenario places, decoded the same way the
// equipment pad's glow is (pad_glow.go padFlare): its falloff/fade angles and its drawn
// reflections, each with its fx-<bitmap>.png texture written into the sidecar dir. A reflection
// flagged "do not render" is left out, like the pad's.
type LevelLensFlare struct {
	Flags       uint16          `json:"flags"`
	Falloff     [2]float32      `json:"falloff"` // falloff, cutoff angles (radians)
	FarFade     [2]float32      `json:"farFade"`
	NearFade    [2]float32      `json:"nearFade"`
	Occlusion   FlareOcclusion  `json:"occlusion"`
	Reflections []PadReflection `json:"reflections"`
}

// LevelLensPlacement is one lens flare placed by the map scenario (himap.LensFlareScenario): the
// id of its decoded LevelLensFlare, its position (Halo axes, game units) and its orientation
// (radians, the lights' convention, lumieres.go).
type LevelLensPlacement struct {
	Lens        string     `json:"lens"`
	Position    [3]float64 `json:"position"`
	Orientation [3]float64 `json:"orientation"`
	// Flags are the placement's flags (himap EffetScenario.Drapeaux; bit 0 "Don't create
	// automatically": the game or a script starts it, it does not play from the map's start).
	// Absent when zero.
	Flags uint16 `json:"flags,omitempty"`
}

type LevelEffects struct {
	Effects    map[string]ShotEffect `json:"effects"`
	Placements []LevelPlacement      `json:"placements"`
	// LensFlares and LensPlacements: the map scenario's placed lens flares (LitLensFlaresScenario),
	// additive to Effects/Placements above. Both are omitted (not just empty) when the scenario
	// places none, or none of its lens tags are readable, so older sidecars and a build without
	// any stay the same shape.
	LensFlares     map[string]LevelLensFlare `json:"lensFlares,omitempty"`
	LensPlacements []LevelLensPlacement      `json:"lensPlacements,omitempty"`
}

// WriteLevelEffects decodes the map's scenario effects and writes their shared assets to dir.
func WriteLevelEffects(ctx context.Context, gameRoot, mapModule, dir string, placements []himap.EffetScenario) (*LevelEffects, error) {
	paths, err := himap.GeometrySearchPathMonde(gameRoot, mapModule)
	if err != nil {
		return nil, err
	}
	gm, err := library.OpenModules(paths...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = gm.Close() }()
	a, err := himap.OuvreArsenal(gameRoot, mapModule)
	if err != nil {
		return nil, err
	}
	defer func() { _ = a.Close() }()
	w := newEffectWriter(ctx, a, dir)
	w.gm = gm
	// The effects a placement starts, a second one that repeats the first left out.
	var starts []LevelPlacement
	var ids []uint32
	for _, p := range placements {
		for i, id := range p.Effets {
			if id != 0 && (i != 1 || id != p.Effets[0]) {
				starts = append(starts, LevelPlacement{fmt.Sprintf("%08x", id), p.Position, p.Orientation, p.Drapeaux})
				ids = append(ids, id)
			}
		}
	}
	out := &LevelEffects{Placements: []LevelPlacement{}}
	out.Effects, err = eachOnce(ctx, ids, func(ctx context.Context, id uint32) (ShotEffect, bool) {
		return w.levelEffect(ctx, gm, generatorShaders{}, id)
	})
	if err != nil {
		return nil, err
	}
	for _, p := range starts {
		if _, ok := out.Effects[p.Effect]; ok {
			out.Placements = append(out.Placements, p)
		}
	}
	lenses, err := himap.LitLensFlaresScenario(mapModule)
	if err != nil {
		slog.WarnContext(ctx, "placed lens flares unreadable, sidecar written without them", "err", err)
		return out, nil
	}
	ids = ids[:0]
	for _, lp := range lenses {
		if lp.Lens != 0 {
			ids = append(ids, lp.Lens)
		}
	}
	out.LensFlares, err = eachOnce(ctx, ids, func(ctx context.Context, id uint32) (LevelLensFlare, bool) {
		return levelLensFlareEntry(ctx, a, w, id)
	})
	if err != nil {
		return nil, err
	}
	for _, lp := range lenses {
		key := fmt.Sprintf("%08x", lp.Lens)
		if _, ok := out.LensFlares[key]; ok {
			out.LensPlacements = append(out.LensPlacements, LevelLensPlacement{Lens: key, Position: lp.Position, Orientation: lp.Orientation})
		}
	}
	return out, nil
}

// eachOnce reads each distinct tag of ids beside the others, and keeps by name (%08x) those that read.
func eachOnce[T any](ctx context.Context, ids []uint32, read func(context.Context, uint32) (T, bool)) (map[string]T, error) {
	ids = slices.Compact(slices.Sorted(slices.Values(ids)))
	entries, kept := make([]T, len(ids)), make([]bool, len(ids))
	err := parallel.Run(ctx, parallel.Sequence(len(ids)), parallel.WorkersFor(ctx), nil, func(ctx context.Context, k int) error {
		entries[k], kept[k] = read(ctx, ids[k])
		return nil
	})
	if err != nil {
		return nil, err
	}
	out := map[string]T{}
	for k, id := range ids {
		if kept[k] {
			out[fmt.Sprintf("%08x", id)] = entries[k]
		}
	}
	return out, nil
}

// levelEffect decodes effect `id` for a level sidecar (its systems, generators and lights), writing
// its shared assets through w; false when nothing of it is drawable.
func (w effectWriter) levelEffect(ctx context.Context, gm *library.Game, shaders generatorShaders, id uint32) (ShotEffect, bool) {
	key := fmt.Sprintf("%08x", id)
	fx, readErr := gm.ParticleEffect(id)
	if fx != nil {
		e := ShotEffect{Effect: key, CameraRange: fx.CameraRange, CameraCurve: cameraCurveOf(fx.CameraCurve), Systems: []IdleSystem{}}
		for _, skipped := range fx.Skipped {
			slog.WarnContext(ctx, "level effect system skipped", "effect", key, "why", skipped)
		}
		for _, s := range fx.Systems {
			sys, ok, err := w.libSystems(ctx, gm, key, s)
			if err != nil {
				slog.WarnContext(ctx, "level effect system could not be written", "effect", key, "err", err)
				continue
			}
			if ok {
				e.Systems = append(e.Systems, sys...)
			}
		}
		withEffectScale(e.Systems, fx)
		var err error
		e.Generators, err = w.libGenerators(ctx, gm, shaders, id, fx.Parts)
		if err != nil {
			slog.WarnContext(ctx, "level effect generators could not be written", "effect", key, "err", err)
		}
		e.Lights = readShotLights(ctx, fx, gm.CheapLight)
		if len(e.Systems)+len(e.Generators)+len(e.Lights) > 0 {
			return e, true
		}
	}
	slog.WarnContext(ctx, "level effect has nothing drawable", "effect", key, "err", readErr)
	return ShotEffect{}, false
}

// levelLensFlareEntry reads the lens tag `id` the same way the pad glow does (pad_glow.go
// padFlare) and writes its reflections' textures into w's dir; false when the tag is unreadable.
func levelLensFlareEntry(ctx context.Context, a *himap.Arsenal, w effectWriter, id uint32) (LevelLensFlare, bool) {
	l, err := a.LensFlareTag(id)
	if err != nil {
		slog.WarnContext(ctx, "level lens flare unreadable", "lens", fmt.Sprintf("%08x", id), "err", err)
		return LevelLensFlare{}, false
	}
	out := LevelLensFlare{Flags: l.Flags, Falloff: [2]float32{l.FalloffAngle, l.CutoffAngle}, FarFade: l.FarFade, NearFade: l.NearFade, Occlusion: flareOcclusionOf(l)}
	for _, r := range l.Reflections {
		if r.Flags&himap.LensReflectionNoRender != 0 {
			continue
		}
		s, err := w.sheet(r.Bitmap)
		if err != nil {
			slog.WarnContext(ctx, "level lens flare texture unreadable", "lens", fmt.Sprintf("%08x", id), "bitm", fmt.Sprintf("%08x", r.Bitmap), "err", err)
			continue
		}
		out.Reflections = append(out.Reflections, PadReflection{LensReflection: r, Texture: s.file, SRGB: s.srgb})
	}
	return out, true
}
