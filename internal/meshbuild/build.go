// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshbuild

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/panicguard"
	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// capsOfQuality is a build's texture read sizes for its quality: high doubles the standard
// sides (himap.CapsHigh); everything else is standard (himap.CapsStandard, today's output).
func capsOfQuality(q meshjobs.Quality) himap.TextureCaps {
	if q == meshjobs.QualityHigh {
		return himap.CapsHigh
	}
	return himap.CapsStandard
}

// texturesOf is a build's image format: `f`, or texcompress.DefaultFormat when empty.
func texturesOf(f texcompress.Format) texcompress.Format {
	if f == "" {
		return texcompress.DefaultFormat
	}
	return f
}

// BuildMap builds the native map `module`'s world mesh of texture quality `quality` and writes
// it to `out`, its images in `textures` (empty: texcompress.DefaultFormat). `gameRoot` is the game's deploy root; empty resolves it the way the game-file
// reading chain always does (himap.DeployRoot: the LEVELUP_HALO_DEPLOY environment variable,
// else auto-detected Steam or Xbox installs). `announce` (nil accepted) receives each build
// step at its start.
func BuildMap(ctx context.Context, module string, quality meshjobs.Quality, textures texcompress.Format, gameRoot, out string, announce func(mapmesh.Step)) (mapmesh.Summary, error) {
	if gameRoot == "" {
		root, err := himap.DeployRoot()
		if err != nil {
			return mapmesh.Summary{}, fmt.Errorf("game install: %w", err)
		}
		gameRoot = root
	}
	levelsDir := filepath.Join(gameRoot, "pc", "levels", "multi")
	target, err := ResolveTarget(module, gameRoot, levelsDir)
	if err != nil {
		return mapmesh.Summary{}, err
	}
	target.TextureCaps = capsOfQuality(quality)
	target.Textures = texturesOf(textures)
	// The map's effects are written beside its mesh, their index once the mesh is there.
	effectsDir := strings.TrimSuffix(out, filepath.Ext(out)) + ".fx"
	effectsCtx, stopEffects := context.WithCancel(ctx)
	defer stopEffects()
	var index []byte
	effects := make(chan error, 1)
	go func() {
		var err error
		defer func() { effects <- err }()
		defer panicguard.Catch("map effects", &err)
		index, err = writeLevelEffects(effectsCtx, gameRoot, target.MapModule, effectsDir)
	}()
	summary, err := mapmesh.Build(ctx, gameRoot, target, out, generatorTag, announce)
	if err != nil {
		stopEffects()
		<-effects
		return summary, err
	}
	err = <-effects
	if err == nil {
		err = os.WriteFile(filepath.Join(effectsDir, "level_effects.json"), index, 0o644)
	}
	if err != nil {
		slog.WarnContext(ctx, "map effects unavailable", "err", err)
	}
	return summary, nil
}

// writeLevelEffects writes the textures and particle meshes of the effects the map's scenario places
// in `dir`, and returns their index (weapons.LevelEffects).
func writeLevelEffects(ctx context.Context, gameRoot, module, dir string) ([]byte, error) {
	placements, err := himap.LitEffetsScenario(module)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	effects, err := weapons.WriteLevelEffects(ctx, gameRoot, module, dir, placements)
	if err != nil {
		return nil, err
	}
	return json.Marshal(effects)
}

// generatorTag is written into every built GLB's extras, naming the chain that produced it.
const generatorTag = "cmd/infinite-theater-3d build-mesh (halo-infinite-map-images, render mesh triangles)"
