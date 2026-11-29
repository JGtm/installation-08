// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// serve_weapons.go — the weapon-library routes: the index, a model file, and the build/state
// pair. The weapons job shares the mesh build runner's queue with the map builds, so it never
// runs beside one; the Origin loopback check and the state JSON are the mesh routes' own.

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// weaponCatalogFor resolves the weapon catalog the server builds: the --map flag when given,
// otherwise the first map module in the store (any installed map's index covers the game's
// weapons). It is resolved once at startup, off the game disk.
func weaponCatalogFor(root *store.Root, mapKey string) weapons.Catalog {
	if mapKey == "" {
		if ms, err := root.ListMatches(); err == nil && len(ms) > 0 && ms[0].MapModule != "" {
			mapKey = ms[0].MapModule
		}
	}
	return weapons.Catalog{Map: mapKey}
}

// handleWeaponIndex answers GET /api/weapons with the weapon library's index.json. Before the
// library is built it is a JSON 404 naming weapons_not_built.
func (h serverHandlers) handleWeaponIndex(w http.ResponseWriter, r *http.Request) {
	path := filepath.Join(h.root.Dir(), "weapons", "index.json")
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "weapons_not_built"})
		return
	}
	if err != nil {
		slog.Error("read weapon index", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

// handleWeaponModel answers GET /api/weapons/{file} with one library file: a model GLB
// (range-capable), a coating file (coatings.json, coating-<style>.json, swatch-<gradient>.png,
// the spartanpieces contract beside the Spartan piece routes) or a team banner image
// (banner-<key>-cloth.png, banner-<key>-emblem<rank>.png). A missing file is a JSON 404.
// resolveWeaponFile resolves file to the full path of one weapon-library file (a coating, banner
// or effect file, or a model GLB), saying whether it is a well-formed library name that stays
// inside the weapons folder. The GET route and the bundle route both resolve a name through it.
func resolveWeaponFile(root *store.Root, file string) (string, bool) {
	dir := filepath.Join(root.Dir(), "weapons")
	if weapons.CoatingFile(file) || weapons.BannerFile(file) || weapons.EffectFile(file) {
		return joinInside(dir, file)
	}
	key := strings.TrimSuffix(file, ".glb")
	if !strings.HasSuffix(file, ".glb") || !weapons.ModelKeyValid(key) {
		return "", false
	}
	return joinInside(dir, weapons.FileOf(key))
}

// weaponNotFound is the JSON 404 a weapon file answer with: a coating, banner or effect file
// names the coating, a model file names the key.
func weaponNotFound(file string) map[string]string {
	if weapons.CoatingFile(file) || weapons.BannerFile(file) || weapons.EffectFile(file) {
		return map[string]string{"error": "coating_not_available", "file": file}
	}
	return map[string]string{"error": "weapon_model_not_available", "key": strings.TrimSuffix(file, ".glb")}
}

func (h serverHandlers) handleWeaponModel(w http.ResponseWriter, r *http.Request) {
	file := r.PathValue("file")
	full, ok := resolveWeaponFile(h.root, file)
	if !ok {
		writeJSON(w, http.StatusNotFound, weaponNotFound(file))
		return
	}
	// LOCAL-CHANGE (infinite-theater-3d): a model the viewer wants but the library has not
	// built yet moves to the front of the weapons job's dispatch order (Runner.Prioritize),
	// so the match the viewer actually opened gets its own weapons first. Harmless when the
	// job is not running, not queued, or already past this key.
	if key, isModel := weaponModelKeyOf(file); isModel && h.jobs != nil {
		if _, err := os.Stat(full); err != nil {
			h.jobs.Prioritize(meshjobs.JobWeapons, key)
		}
	}
	h.serveWeaponFile(w, r, file, full, weaponNotFound(file))
}

// weaponModelKeyOf is the weapon key of a model file name (a bare "<key>.glb", not a coating,
// banner or effect file), and whether file is one.
func weaponModelKeyOf(file string) (string, bool) {
	if weapons.CoatingFile(file) || weapons.BannerFile(file) || weapons.EffectFile(file) {
		return "", false
	}
	key := strings.TrimSuffix(file, ".glb")
	if !strings.HasSuffix(file, ".glb") || !weapons.ModelKeyValid(key) {
		return "", false
	}
	return key, true
}

// serveWeaponFile serves one resolved library file (range-capable); a missing file or a
// directory is the JSON 404 notFound.
func (h serverHandlers) serveWeaponFile(w http.ResponseWriter, r *http.Request, file, full string, notFound map[string]string) {
	info, err := os.Stat(full)
	if err != nil || info.IsDir() {
		writeJSON(w, http.StatusNotFound, notFound)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		if os.IsNotExist(err) {
			writeJSON(w, http.StatusNotFound, notFound)
			return
		}
		slog.Error("open weapon library file", "err", err, "file", file)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", spartanpieces.FileType(file))
	http.ServeContent(w, r, file, time.Time{}, f)
}

// handleWeaponBuild answers POST /api/weapons/build: it starts or joins the weapon library
// build and answers 202 with the state JSON. A non-loopback Origin is refused with 403. A build
// is refused when the catalog has no map key (no map in the store and no --map flag).
func (h serverHandlers) handleWeaponBuild(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin_not_allowed"})
		return
	}
	if h.weapKeys.Map == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "no_map_module"})
		return
	}
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	snap := h.jobs.Enqueue(meshjobs.JobWeapons)
	status := http.StatusAccepted
	if snap.Ready() {
		status = http.StatusOK
	}
	writeJSON(w, status, meshStateJSON(snap))
}

// handleWeaponState answers GET /api/weapons/state with the weapon library build state. It
// reports the job even when the route's catalog has no map key (a fresh install with no match
// stored): the startup build resolves the first installed map itself, and the home screen's
// first-start progress follows it here.
func (h serverHandlers) handleWeaponState(w http.ResponseWriter, r *http.Request) {
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, meshStateJSON(h.jobs.Snapshot(meshjobs.JobWeapons)))
}
