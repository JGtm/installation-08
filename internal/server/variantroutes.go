// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
	"github.com/llampwall/infinite-theater-3d/internal/meshbuild"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

const variantPrefix = "variant:"

func variantJobID(key string) (string, bool) {
	id, ok := strings.CutPrefix(key, variantPrefix)
	return id, ok && store.MatchIDValid(id)
}

// variantJobKey is a match variant's build key for a texture quality: variant:<id> for standard,
// variant:<id>.high for high (a separate job from standard).
func variantJobKey(id string, quality meshjobs.Quality) string {
	return variantPrefix + meshjobs.JobKey(id, quality)
}

// variantGLBName is a match variant's layer file for a texture quality: variant.glb for
// standard, variant.high.glb for high (a separate file, so a standard build stays valid beside
// a high one).
func variantGLBName(quality meshjobs.Quality) string {
	if quality == meshjobs.QualityHigh {
		return "variant.high.glb"
	}
	return "variant.glb"
}

// variantPreviewName is a match variant layer's preview file for a texture quality, beside
// variantGLBName's file: variant.preview.glb for standard, variant.high.preview.glb for high. It
// exists only while the layer is being built (see buildMatchVariant).
func variantPreviewName(quality meshjobs.Quality) string {
	return mapmesh.PreviewPath(variantGLBName(quality))
}

func variantPath(root *store.Root, id, name string) string {
	meta, _ := root.MatchMetaPath(id)
	return filepath.Join(filepath.Dir(meta), name)
}

// revisionOverride is the build revision a host gave (setBuildRevision); empty when the
// executable's own fingerprint is the revision, which is the standalone app's case.
var revisionOverride atomic.Pointer[string]

// setBuildRevision replaces the executable fingerprint in the variant cache key by the host's own
// revision, so a host that rebuilds its executable without changing the layers' inputs keeps its
// cache. Empty restores the fingerprint.
func setBuildRevision(revision string) { revisionOverride.Store(&revision) }

// variantBuildRevision is the build revision that enters the variant cache key: the host's when
// it gave one, the fingerprint of the running executable otherwise.
func variantBuildRevision() string {
	if r := revisionOverride.Load(); r != nil && *r != "" {
		return *r
	}
	return executableFingerprint()
}

// executableFingerprint is the SHA-256 of the running executable ("" when it cannot be read),
// read once.
var executableFingerprint = sync.OnceValue(func() string {
	path, err := os.Executable()
	if err != nil {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return fmt.Sprintf("%x", h.Sum(nil))
})

// variantCacheKey names a built layer in the shared cache. There is one layer per map: the
// layer holds the objects of every game mode, and the viewer hides the ones the match's mode does
// not create, so the key has no mode. The variant file is the map's own (fetched by asset and
// version, fetchArtifacts), the same for every mode it is played in.
func variantCacheKey(asset, version, module, build string, quality meshjobs.Quality, mvar []byte) string {
	revision := variantBuildRevision()
	if asset == "" || version == "" || module == "" || build == "" || revision == "" || len(mvar) == 0 {
		return ""
	}
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%q:%q:%q:%q:%q:%q:%d:", asset, version, module, build, quality, revision, mapmesh.BuildFormat)
	_, _ = h.Write(mvar)
	return fmt.Sprintf("%x", h.Sum(nil))
}

// matchVariantCacheKey is the content key of a match's variant layer: its map asset and
// version (stats-full.json), the map module and game build of its summary, the quality and its
// variant file (no mode: one layer per map). "" when an input is missing (the layer is then built
// and not cached).
// A stored match and the early build of a fetch (earlyMatches) reach it with the same summary
// fields, so both look up and fill the same cache entry.
func matchVariantCacheKey(root *store.Root, id string, meta store.Match, quality meshjobs.Quality) string {
	var payload matchPayload
	stats, statsErr := os.ReadFile(variantPath(root, id, "stats-full.json"))
	mvar, mvarErr := os.ReadFile(variantPath(root, id, "map.mvar"))
	if statsErr != nil || mvarErr != nil || json.Unmarshal(stats, &payload) != nil {
		return ""
	}
	return variantCacheKey(payload.Info.Map.ID, payload.Info.Map.Version, meta.MapModule, meta.Build, quality, mvar)
}

// buildMatchVariant builds a match's variant layer into `out`. While the full layer is built, its
// image-less preview is written beside it (mapmesh.PreviewPath) for a viewer to show meanwhile;
// the preview is removed when the build starts (one left by a killed build) and when it ends,
// whatever the outcome, so it never outlives the build it stands in for.
func buildMatchVariant(ctx context.Context, root *store.Root, id, game, out string, quality meshjobs.Quality) (meshjobs.BuildResult, error) {
	preview := mapmesh.PreviewPath(out)
	removePreview(preview)
	defer removePreview(preview)
	meta, err := matchMetaForBuild(root, id)
	if err != nil {
		return meshjobs.BuildResult{}, err
	}
	if meta.MapModule == "" {
		return meshjobs.BuildResult{}, fmt.Errorf("no map module for match %s", id)
	}
	cache := ""
	if key := matchVariantCacheKey(root, id, meta, quality); key != "" {
		cache = filepath.Join(root.Dir(), "variant-cache", key+".glb")
		if glbVariantCurrent(cache) && variantTexturesPresent(root, cache) {
			if err := root.WriteCopy(out, cache); err == nil {
				info, err := os.Stat(out)
				if err == nil {
					return meshjobs.BuildResult{Bytes: info.Size()}, nil
				}
			}
		}
	}
	opts := meshbuild.BuildVariantOptions{
		Map: meta.MapModule, Mvar: variantPath(root, id, "map.mvar"), GameRoot: game, Quality: quality,
		TextureDepot: variantTextureDepot(root), Preview: preview,
	}
	summary, err := meshbuild.BuildVariant(ctx, opts, out, nil)
	if err != nil {
		return meshjobs.BuildResult{}, err
	}
	if cache != "" {
		if err := root.WriteCopy(cache, out); err != nil {
			slog.Warn("variant cache write failed", "err", err)
		}
	}
	return meshjobs.BuildResult{Bytes: summary.Bytes, Triangles: summary.Triangles}, nil
}

// removePreview deletes a preview file; an absent one is the normal case. Any other failure is
// logged: a preview that stays is announced by the state route until the next build clears it.
func removePreview(path string) {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("variant preview not removed", "file", filepath.Base(path), "err", err)
	}
}

// matchGameVariantName reads a stored match's game variant name (its mode) from stats.json; a
// missing file reports ok false, never an error. It names the labels the viewer hides the layer's
// mode-dependent objects by (variantStateJSON); the layer itself holds every mode's objects.
func matchGameVariantName(root *store.Root, id string) (string, bool, error) {
	stats, err := os.ReadFile(variantPath(root, id, "stats.json"))
	if os.IsNotExist(err) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	var facts struct {
		GameVariantName string `json:"gameVariantName"`
	}
	if err = json.Unmarshal(stats, &facts); err != nil {
		return "", false, err
	}
	return facts.GameVariantName, true, nil
}

func (h serverHandlers) variantMatch(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !store.MatchIDValid(id) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid match id"})
		return "", false
	}
	_, err := h.root.MatchMeta(id)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "match_not_found", "id": id})
		return "", false
	}
	if err != nil {
		slog.Error("match meta", "id", id, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return "", false
	}
	return id, true
}

func (h serverHandlers) variantHasMvar(w http.ResponseWriter, id string) bool {
	if hasMatchMvar(h.root, id) {
		return true
	}
	_, err := os.Stat(variantPath(h.root, id, "map.mvar"))
	if !errors.Is(err, os.ErrNotExist) {
		slog.Error("stat map variant", "id", id, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return false
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "variant_no_mvar", "id": id})
	return false
}

func (h serverHandlers) handleVariant(w http.ResponseWriter, r *http.Request) {
	id, ok := h.variantMatch(w, r)
	if !ok {
		return
	}
	quality, ok := meshQualityFromRequest(w, r)
	if !ok {
		return
	}
	name, notBuilt := variantGLBName(quality), "variant_not_built"
	if r.URL.Query().Get("preview") == "1" {
		name, notBuilt = variantPreviewName(quality), "variant_preview_not_built"
	}
	f, err := os.Open(variantPath(h.root, id, name))
	if errors.Is(err, os.ErrNotExist) {
		if h.variantHasMvar(w, id) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": notBuilt, "id": id})
		}
		return
	}
	if err != nil {
		slog.Error("open variant", "id", id, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal_error"})
		return
	}
	defer f.Close()
	serveRevalidated(w, r, name, f)
}

func (h serverHandlers) handleVariantState(w http.ResponseWriter, r *http.Request) {
	id, ok := h.variantMatch(w, r)
	if !ok {
		return
	}
	quality, ok := meshQualityFromRequest(w, r)
	if !ok {
		return
	}
	if _, err := os.Stat(variantPath(h.root, id, variantGLBName(quality))); errors.Is(err, os.ErrNotExist) && !h.variantHasMvar(w, id) {
		return
	}
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	snap := h.jobs.Snapshot(variantJobKey(id, quality))
	state := h.variantStateJSON(id, snap)
	// A layer being built may already have its preview: the viewer shows it until the full layer is ready.
	if (snap.State == meshjobs.StateQueued || snap.State == meshjobs.StateBuilding) && glbVariantCurrent(variantPath(h.root, id, variantPreviewName(quality))) {
		state["preview"] = true
	}
	writeJSON(w, http.StatusOK, state)
}

// variantStateJSON is the variant's state JSON (meshStateJSON) with the labels its match's game
// mode activates (`modeLabels`, mapmesh.ModeLabels): the layer holds the objects of every mode,
// and the viewer hides the ones those labels do not keep. A match with no stored game variant
// name gets no labels, as a match of unknown mode did when the layer was built for one mode.
func (h serverHandlers) variantStateJSON(id string, snap meshjobs.Snapshot) map[string]any {
	out := meshStateJSON(snap)
	mode, _, err := matchGameVariantName(h.root, id)
	if err != nil {
		slog.Warn("variant mode labels: game variant name unreadable", "id", id, "err", err)
	}
	out["modeLabels"] = mapmesh.ModeLabels(mode)
	return out
}

func (h serverHandlers) handleVariantBuild(w http.ResponseWriter, r *http.Request) {
	if !h.originOK(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin_not_allowed"})
		return
	}
	id, ok := h.variantMatch(w, r)
	if !ok {
		return
	}
	quality, ok := meshQualityFromRequest(w, r)
	if !ok {
		return
	}
	if !h.variantHasMvar(w, id) {
		return
	}
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	// The viewer is waiting on this layer: it goes ahead of the background builds.
	snap := h.jobs.EnqueueFirst(variantJobKey(id, quality))
	status := http.StatusAccepted
	if snap.Ready() {
		status = http.StatusOK
	}
	writeJSON(w, status, h.variantStateJSON(id, snap))
}
