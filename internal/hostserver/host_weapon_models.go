// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

// host_weapon_models.go - the weapon models a player's armory names, built on the first request of
// their file. A host builds them here, ahead of the generated routes: from its own game folder
// only, under the cross-process lock of the library of their kind, at build priority, one build
// per pair however many ask. They do not wait in the build queue: a player is waiting, and a map
// build ahead of them takes minutes. The generated route then serves the cached file. Written by
// hand: tools/genhostserver never touches it.

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"runtime"

	"github.com/llampwall/infinite-theater-3d/internal/buildlock"
	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
	"github.com/llampwall/infinite-theater-3d/internal/jobpriority"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/panicguard"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

var errHostClosing = errors.New("host: closing")

// newWeaponModels is the batcher over the host's game, each of its builds guarded.
func (x *Host) newWeaponModels() *weaponModelBatcher {
	b := newWeaponModelBatcherAt(x.h.root.Dir(), x.game)
	for kind, build := range b.build {
		b.build[kind] = x.guardedWeaponModelBuild(kind, build)
	}
	return b
}

// guardedWeaponModelBuild runs build under the host's context (not the request's: others wait on
// the same build), the library's build lock and the builds' priority. Close waits for it.
func (x *Host) guardedWeaponModelBuild(kind weaponModelKind, build weaponModelBuildFunc) weaponModelBuildFunc {
	job := meshjobs.JobWeapons
	if kind == weaponModelFirstPerson {
		job = meshjobs.JobFirstPerson
	}
	return func(_ context.Context, mapKey string, pairs []weapons.WeaponModelPair) (files []string, errs []error, err error) {
		done, ok := x.tasks.begin()
		if !ok {
			return nil, nil, errHostClosing
		}
		defer done()
		release, _, err := buildlock.Acquire(x.tasks.ctx, buildLocksDir(x.h.root), buildLockKey(job))
		if err != nil {
			return nil, nil, err
		}
		defer release()
		defer jobpriority.Begin()()
		defer panicguard.Catch("weapon model build", &err)
		return build(parallel.WithWorkerCap(x.tasks.ctx, max(1, runtime.GOMAXPROCS(0))), mapKey, pairs)
	}
}

// withWeaponModels builds the weapon model a file request names, when it is one and is not cached,
// then lets next serve it.
func (x *Host) withWeaponModels(next http.Handler) http.Handler {
	mux := http.NewServeMux()
	for pattern, kind := range map[string]weaponModelKind{
		"GET /api/weapons/{file}":      weaponModelThirdPerson,
		"GET /api/first-person/{file}": weaponModelFirstPerson,
	} {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			pair, ok := weaponModelPairOf(r.PathValue("file"))
			if !ok || x.weaponModels.cached(kind, pair) || x.buildWeaponModel(w, r, kind, pair) {
				next.ServeHTTP(w, r)
			}
		})
	}
	mux.Handle("/", next)
	return mux
}

// buildWeaponModel builds pair and says whether its file is now cached; when not, it has answered:
// 409 without a game or without a stored map, 404 for a model the game lacks, else 500.
func (x *Host) buildWeaponModel(w http.ResponseWriter, r *http.Request, kind weaponModelKind, pair weapons.WeaponModelPair) bool {
	if x.game == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "no_game"})
		return false
	}
	// Read at each request: a data folder that was new at the open has a map once a match is stored.
	mapKey := weaponCatalogFor(x.h.root, "").Map
	if mapKey == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "no_map_module"})
		return false
	}
	_, err := x.weaponModels.wait(r.Context(), kind, mapKey, pair)
	switch {
	case errors.Is(err, weapons.ErrNoWeaponModel), errors.Is(err, firstperson.ErrNoWeaponModelRig):
		writeJSON(w, http.StatusNotFound, weaponModelNotFound(pair))
		return false
	case err == nil && !x.weaponModels.cached(kind, pair):
		// The generated route would build it again, from a game it looks for itself.
		err = errors.New("the weapon model build left no file")
	}
	if err != nil {
		slog.Error("build weapon model", "kind", kind.String(), "key", pair.Key(), "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return false
	}
	return true
}
