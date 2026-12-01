// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// host.go — the server as a host process mounts it: the routes the 3D scene reads and nothing
// else (no sign-in, match list, fetch, decode, export or update route), over a data folder the
// host chose, with the reads of the Halo API done by the host. The standalone app does not use
// it; see start.go for that composition.
//
// One Host per process: the early-match set, the Ekur stamp cache and the variant revision are
// package state, so OpenHost refuses a second Host until the first is closed.

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/build"
	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/refdata"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// The states a Host reports for a match's builds: the runner's own states
// (meshjobs.State) plus StateUnavailable.
const (
	StateAbsent      = string(meshjobs.StateAbsent)
	StateQueued      = string(meshjobs.StateQueued)
	StateBuilding    = string(meshjobs.StateBuilding)
	StateReady       = string(meshjobs.StateReady)
	StateOutdated    = string(meshjobs.StateOutdated)
	StateFailed      = string(meshjobs.StateFailed)
	StateUnavailable = "unavailable"
)

// ErrMapUnknown is Register's refusal of a match whose map no table or catalog recognises; it also
// stands in HostStatus.Err of such a match, which has no summary to build from.
var ErrMapUnknown = refdata.ErrMapUnknown

// ErrHostOpen is OpenHost's refusal while another Host of this process is open.
var ErrHostOpen = errors.New("a host is already open in this process")

// hostOpen is true while a Host is open.
var hostOpen atomic.Bool

// HostOptions is what OpenHost needs.
type HostOptions struct {
	// DataDir is the data folder the host chose: the match folders, the map and variant files
	// and the libraries live under it.
	DataDir string
	// Game is the game's deploy root. Empty means no game: nothing is built and every state
	// that is not already on disk reads unavailable.
	Game string
	// Source does the reads of the Halo API Register needs.
	Source ArtifactSource
	// AllowOrigin and BuildRevision are Options' fields of the same names.
	AllowOrigin   func(*http.Request) bool
	BuildRevision string
	// Gate, when set, is held around every build that writes into DataDir and tried (never
	// waited for) by every removal; see meshjobs.Gate. Nil: builds and removals run unguarded.
	Gate meshjobs.Gate
}

// HostMatch is a match to register.
type HostMatch struct {
	// ID is the match id.
	ID string
	// MapName and ModeName are the display names the host knows. The map name serves a map the
	// identity table does not hold; the mode name serves stats that carry none.
	MapName  string
	ModeName string
	// Chunk0 is the first chunk of the film, decompressed.
	Chunk0 []byte
}

// HostStatus is the state of a match's builds for one quality: the map's mesh and, when the
// match has a map variant, its variant layer.
type HostStatus struct {
	// State is one of the State constants. With several builds: building or queued while any
	// is, else failed, else outdated, else absent (unavailable when nothing can be built), and
	// ready only when every build is.
	State string
	// Progress is the mean fraction done of the builds, 0..1 (a ready build counts as done).
	Progress float64
	// Error is the failed build's error, or why the state is absent for a match not registered.
	Error string
	// Err is the typed cause of Error when there is one: ErrMapUnknown for a match whose last
	// Register was refused because its map is not recognised. Nil otherwise.
	Err error
}

// Host is the server mounted by a host process.
type Host struct {
	h      serverHandlers
	jobs   *meshjobs.Runner // nil without a game root
	source ArtifactSource
	game   string
	closed atomic.Bool
	// refused holds, by match id, the map-unknown refusal of the match's last Register, until the
	// match is registered again or removed: a refused match has no summary, and without this its
	// status would read like a match nobody registered.
	refused sync.Map
}

// OpenHost builds the host's server over its data folder and starts its build queue.
func OpenHost(o HostOptions) (*Host, error) {
	if o.DataDir == "" {
		return nil, errors.New("host: no data folder")
	}
	if !hostOpen.CompareAndSwap(false, true) {
		return nil, ErrHostOpen
	}
	x, err := openHost(o)
	if err != nil {
		hostOpen.Store(false)
		return nil, err
	}
	return x, nil
}

func openHost(o HostOptions) (*Host, error) {
	setBuildRevision(o.BuildRevision)
	root, err := store.New(o.DataDir)
	if err != nil {
		return nil, err
	}
	labelCat, err := weapons.LoadLabelCatalog()
	if err != nil {
		return nil, err
	}
	weaponKeys := weaponCatalogFor(root, "")
	var jobs *meshjobs.Runner
	if o.Game != "" {
		if jobs, err = meshJobsFor(root, o.Game, weaponKeys, o.Gate); err != nil {
			return nil, err
		}
		jobs.Start()
	}
	h := serverHandlers{
		root: root, jobs: jobs, weapKeys: weaponKeys, labelCat: labelCat,
		coatingsSetup: &coatingsSetupJob{game: o.Game}, allowOrigin: o.AllowOrigin,
		gate:  o.Gate,
		poses: newPoseStore(root, hostPoseSource(o.Game)),
	}
	if o.Game != "" {
		// Without a game the callouts route answers callouts_unavailable instead of detecting
		// an installation the host did not name.
		h.callouts = newCalloutsSource(root.Dir())
		h.callouts.game = o.Game
	}
	h.mux = h.buildHostMux()
	return &Host{h: h, jobs: jobs, source: o.Source, game: o.Game}, nil
}

// hostPoseSource is the Spartan pose source of a host: the named game, or none.
func hostPoseSource(game string) poseSource {
	if game == "" {
		return noGamePoses{}
	}
	return &gamePoseSource{game: game}
}

// noGamePoses is the pose source of a host without a game: every request is the
// game_unavailable answer.
type noGamePoses struct{}

func (noGamePoses) List(context.Context) ([]mapmesh.Pose, error) { return nil, errGameUnavailable }
func (noGamePoses) GLB(context.Context, string) ([]byte, error)  { return nil, errGameUnavailable }

// Handler is the host's routes: the ones the 3D scene reads, bound to /api/... and /static/...
// paths. Any other path is a 404.
func (x *Host) Handler() http.Handler { return x.h.mux }

// buildHostMux binds the routes the 3D scene reads to h. The routes of the standalone app that
// the scene does not read (sign-in, match list, fetch, replay, context, ledger, camera scripts,
// exports, updates, the build routes of the libraries) are absent, so they answer 404.
func (h serverHandlers) buildHostMux() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/matches/{id}/mesh.glb", h.handleMesh)
	mux.HandleFunc("GET /api/matches/{id}/mesh/state", h.handleMeshState)
	mux.HandleFunc("POST /api/matches/{id}/mesh/build", h.handleMeshBuild)
	mux.HandleFunc("POST /api/matches/{id}/mesh/cancel", h.handleMeshCancel)
	mux.HandleFunc("GET /api/matches/{id}/mesh/bvh", h.handleMeshBVH)
	mux.HandleFunc("PUT /api/matches/{id}/mesh/bvh", h.handleMeshBVHPut)
	mux.HandleFunc("GET /api/matches/{id}/variant.glb", h.handleVariant)
	mux.HandleFunc("GET /api/matches/{id}/variant/state", h.handleVariantState)
	mux.HandleFunc("POST /api/matches/{id}/variant/build", h.handleVariantBuild)
	mux.HandleFunc("GET /api/matches/{id}/variant/bvh", h.handleVariantBVH)
	mux.HandleFunc("PUT /api/matches/{id}/variant/bvh", h.handleVariantBVHPut)
	mux.HandleFunc("GET /api/variant-textures/{file}", h.handleVariantTexture)
	mux.HandleFunc("POST /api/bundle", h.handleBundle)
	mux.HandleFunc("GET /api/weapons", h.handleWeaponIndex)
	mux.HandleFunc("GET /api/weapons/{file}", h.handleWeaponModel)
	mux.HandleFunc("GET /api/first-person/index.json", h.handleFirstPersonIndex)
	mux.HandleFunc("GET /api/first-person/bras.json", h.handleFirstPersonBras)
	mux.HandleFunc("GET /api/first-person/{file}", h.handleFirstPersonFile)
	mux.HandleFunc("GET /api/spartan-pieces/{file}", h.handleSpartanPiecesFile)
	mux.HandleFunc("GET /api/matches/{id}/spartans", h.handleMatchSpartans)
	mux.HandleFunc("GET /api/matches/{id}/callouts", h.handleCallouts)
	mux.HandleFunc("GET /api/spartan/poses/{id}", h.handleSpartanPose)
	mux.HandleFunc("GET /api/matches/{id}/ambience.json", h.ambienceLayout)
	mux.HandleFunc("GET /api/matches/{id}/ambience/{file}", h.ambienceTake)
	mux.HandleFunc("GET /static/weapons-assets/halo_infinite/hud/{file}", h.handleHudIconFile)
	mux.HandleFunc("GET /static/sounds/halo_infinite/{file}", h.handleSoundFile)
	mux.HandleFunc("GET /api/coatings/status", h.handleCoatingStatus)
	mux.HandleFunc("POST /api/client-log", handleClientLog)
	return mux
}

// hostMatchSource gives the host's source the names the host knows: it is the ArtifactSource
// fetchArtifacts reads, plus the optional naming reads answered from the registered match.
type hostMatchSource struct {
	ArtifactSource
	mode, mapName string
}

func (s hostMatchSource) ModeName(context.Context, []byte) string { return s.mode }
func (s hostMatchSource) MapName(context.Context, []byte) string  { return s.mapName }

// Register stores a match the host knows: its stats, map variant, players' customization and the
// definitions they read, all through the host's source, then the summary the builds read. It
// names the map from the film's first chunk with the same rule as a decode and writes nothing of
// the film: no chunk is copied and nothing is decoded. A match already registered is stored
// again. The summary is written last, so a failed registration leaves no match behind.
func (x *Host) Register(ctx context.Context, m HostMatch) error {
	if !store.MatchIDValid(m.ID) {
		return fmt.Errorf("register: invalid match id %q", m.ID)
	}
	if len(m.Chunk0) == 0 {
		return fmt.Errorf("register %s: no film chunk", m.ID)
	}
	if x.source == nil {
		return fmt.Errorf("register %s: no source", m.ID)
	}
	root := x.h.root
	src := hostMatchSource{ArtifactSource: x.source, mode: m.ModeName, mapName: m.MapName}
	if err := fetchArtifacts(ctx, root, src, m.ID); err != nil {
		return fmt.Errorf("register %s: match data: %w", m.ID, err)
	}
	in := mapIdentityInput(root, m.ID, "", "")
	ident, err := build.IdentityOfChunk0(in, m.Chunk0)
	if err != nil && m.MapName != "" {
		// The map is not in the identity table: the host's own name for it is the override.
		in.MapName = m.MapName
		var named error
		if ident, named = build.IdentityOfChunk0(in, m.Chunk0); named == nil {
			err = nil
		}
	}
	if err != nil {
		err = fmt.Errorf("register %s: map identity: %w", m.ID, err)
		x.noteRefusal(m.ID, err)
		return err
	}
	if ident.MapModule == "" {
		err = fmt.Errorf("register %s: the film names no map module: %w", m.ID, ErrMapUnknown)
		x.noteRefusal(m.ID, err)
		return err
	}
	meta := completeSummary(root, matchOfIdentity(m.ID, ident))
	meta.ImportedAt = time.Now().UTC().Format(time.RFC3339)
	if err := root.SaveMatchMeta(m.ID, meta); err != nil {
		return fmt.Errorf("register %s: summary: %w", m.ID, err)
	}
	x.refused.Delete(m.ID)
	return nil
}

// noteRefusal remembers a map-unknown refusal of match id (any other failure is not remembered: it
// says nothing of the match, and the host may simply ask again).
func (x *Host) noteRefusal(id string, err error) {
	if errors.Is(err, ErrMapUnknown) {
		x.refused.Store(id, err)
	}
}

// builds are the runner keys a match's status reads at quality q: the map's mesh and, for a
// match that has a map variant, its variant layer. ok is false for a match not registered.
func (x *Host) builds(id string, q meshjobs.Quality) (keys []string, ok bool) {
	if !store.MatchIDValid(id) {
		return nil, false
	}
	meta, err := x.h.root.MatchMeta(id)
	if err != nil || meta.MapModule == "" {
		return nil, false
	}
	keys = []string{meshjobs.JobKey(meshKeyOf(meta), q)}
	if hasMatchMvar(x.h.root, id) {
		keys = append(keys, variantJobKey(id, q))
	}
	return keys, true
}

// Prepare queues the match's builds at quality q and answers the state at once. A Standard
// request is the host's synchronisation: it queues behind the builds already queued. A High
// request is a player waiting: it goes ahead of them (the map, then its variant layer), and a
// running background build it joins becomes one someone waits on. It queues nothing for a match
// not registered or without a game.
func (x *Host) Prepare(id string, q meshjobs.Quality) HostStatus {
	if keys, ok := x.builds(id, q); ok && x.jobs != nil {
		for _, key := range keys {
			if q == meshjobs.QualityHigh {
				x.jobs.EnqueueFirst(key)
			} else {
				x.jobs.Enqueue(key)
			}
		}
	}
	return x.Status(id, q)
}

// Status is the state of the match's builds at quality q.
func (x *Host) Status(id string, q meshjobs.Quality) HostStatus {
	keys, ok := x.builds(id, q)
	if !ok {
		if err, refused := x.refused.Load(id); refused {
			return HostStatus{State: StateFailed, Error: err.(error).Error(), Err: ErrMapUnknown}
		}
		return HostStatus{State: StateAbsent, Error: "match not registered"}
	}
	var snaps []meshjobs.Snapshot
	for _, key := range keys {
		if x.jobs != nil {
			snaps = append(snaps, x.jobs.Snapshot(key))
			continue
		}
		// No runner: a build already on disk still reads ready.
		state := meshjobs.StateAbsent
		if jobModuleReady(x.h.root, key) {
			state = meshjobs.StateReady
		}
		snaps = append(snaps, meshjobs.Snapshot{ModuleKey: key, State: state})
	}
	return aggregateStatus(snaps, x.jobs == nil)
}

// aggregateStatus folds the builds of one match into one status (see HostStatus.State).
func aggregateStatus(snaps []meshjobs.Snapshot, noRunner bool) HostStatus {
	has := map[meshjobs.State]bool{}
	var progress float64
	var failure string
	for _, s := range snaps {
		has[s.State] = true
		if s.State == meshjobs.StateReady {
			progress++
		} else {
			progress += s.Progress
		}
		if s.State == meshjobs.StateFailed && failure == "" {
			failure = s.Error
		}
	}
	out := HostStatus{Progress: progress / float64(len(snaps))}
	switch {
	case has[meshjobs.StateBuilding]:
		out.State = StateBuilding
	case has[meshjobs.StateQueued]:
		out.State = StateQueued
	case has[meshjobs.StateFailed]:
		out.State, out.Error = StateFailed, failure
	case has[meshjobs.StateOutdated]:
		out.State = StateOutdated
	case has[meshjobs.StateAbsent] || has[meshjobs.StateCancelled]:
		out.State = StateAbsent
		if noRunner {
			out.State = StateUnavailable
		}
	default:
		out.State = StateReady
	}
	return out
}

// PrepareLibraries queues the one-time libraries the scene reads (weapon, first-person and
// armor-piece models, icons, sounds, the coatings setup when no export is present), those not
// already built. It never blocks and does nothing without a game.
func (x *Host) PrepareLibraries() {
	if x.jobs == nil {
		slog.Info("host: no game root, libraries not prepared")
		return
	}
	root := x.h.root
	runServeStartup(x.jobs, func(module string) bool { return jobModuleReady(root, module) }, root, x.game, x.h.gate, func() { x.h.startCoatingsSetup() })
}

// Close stops the build queue, giving a running build grace to stop, and lets another Host be
// opened. A second Close of the same Host does nothing, so it cannot free the place of a Host
// opened since.
func (x *Host) Close(grace time.Duration) {
	if !x.closed.CompareAndSwap(false, true) {
		return
	}
	if x.jobs != nil {
		x.jobs.Stop(grace)
	}
	setBuildRevision("")
	hostOpen.Store(false)
}
