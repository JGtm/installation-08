// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// start.go — the composition of the standalone app's server: the store, the mesh build
// queue, the label tables and the routes, started in the order `serve` always used.

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// Version is the build version, reported by /api/health and the update check. The command
// package sets it from its own Version, which the packaging build fills with
// -ldflags "-X main.Version=<version>".
var Version = "0.1.0-dev"

// Options is what Start needs to build the server.
type Options struct {
	// DataDir is the data folder the store lives in.
	DataDir string
	// Web is a directory of static files that answers the non-API paths; empty serves the
	// embedded viewer.
	Web string
	// Game is the game deploy root map and weapon builds read; empty auto-detects.
	Game string
	// MapKey is the installed map whose module index weapon builds open; empty takes the
	// first map of the data store.
	MapKey string
	// ReadOnly refuses every state-changing request.
	ReadOnly bool
	// AllowOrigin decides whether a state-changing request may come from the Origin it
	// carries. Nil keeps the standalone rule: no Origin, or a loopback one.
	AllowOrigin func(*http.Request) bool
	// BuildRevision enters the cache key of the map variant layers in place of the running
	// executable's fingerprint. Empty keeps the fingerprint.
	BuildRevision string
}

// App is a started server: the handler to serve and the background work to stop.
type App struct {
	h    serverHandlers
	jobs *meshjobs.Runner
}

// Start builds the server over the data folder and starts its background work: the mesh
// build queue, the startup builds and the one update check. Close stops them.
func Start(o Options) (*App, error) {
	setBuildRevision(o.BuildRevision)
	root, err := store.New(o.DataDir)
	if err != nil {
		return nil, err
	}
	weaponKeys := weaponCatalogFor(root, o.MapKey)
	jobs, err := meshJobsFor(root, o.Game, weaponKeys, nil)
	if err != nil {
		return nil, err
	}
	jobs.Start()
	labelCat, err := weapons.LoadLabelCatalog()
	if err != nil {
		jobs.Stop(5 * time.Second)
		return nil, err
	}
	h := newServerHandlers(root, o.Web, jobs, weaponKeys, labelCat)
	h.readOnly = o.ReadOnly
	if o.AllowOrigin != nil {
		// The routes of the mux are bound to the handler as it was when the mux was built.
		h.allowOrigin = o.AllowOrigin
		h.mux = h.buildMux()
	}
	// The job is shared by pointer, so the routes the mux already bound see the game root.
	h.coatingsSetup.game = o.Game
	h.callouts.game = o.Game
	h.callouts.cache.Persist = !o.ReadOnly
	// The startup starts the coatings setup through the same job the POST route uses, so a
	// run is single-flight whichever way it is started.
	runServeStartup(h.jobs, func(module string) bool { return jobModuleReady(root, module) }, root, o.Game, nil, func() { h.startCoatingsSetup() })
	// The startup update check runs once in the background (15 s after startup); a
	// -dev build skips it inside.
	startUpdateCheck()
	if o.ReadOnly {
		slog.Info("read-only mode: state-changing requests are refused")
	}
	return &App{h: h, jobs: jobs}, nil
}

// Handler is the server's top-level handler, wrapped in the read-only refusal when the
// server was started read-only.
func (a *App) Handler() http.Handler { return a.h.readOnlyHandler() }

// Close stops the server's background work: a pending device-code login dies with it (its
// wait fires, the session ends failed; no goroutine is left polling Microsoft), then the
// build queue stops, giving a running build five seconds.
func (a *App) Close() {
	a.h.stopPendingLogin()
	a.jobs.Stop(5 * time.Second)
}
