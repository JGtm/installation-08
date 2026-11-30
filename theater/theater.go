// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package theater is the 3D scene's server, for a host process that mounts it.
//
// A host opens one Host over a data folder it chose, registers the matches it knows, asks for
// their maps and map objects to be built, and serves Host.Handler under a path prefix of its
// own. The handler answers the routes the scene's page reads (the match's map and object
// layers, the weapon, first-person and armor libraries, the sounds and the named areas) and no
// other: no sign-in, no match list, no download. The page and this server must come from the
// same version of the fork; the protocol between them is not a contract of this package.
//
// The host does the reads of the Halo API itself (Source) and the package never signs in. The
// film is not decoded here: Register reads the map's identity from the film's first chunk and
// stores the data the builds need, nothing else. The package never calls the decoder's
// build entry point, which stops the whole process when the decoder runs out of memory.
//
// One Host exists per process. The builds read the game files under Config.GameRoot; the Ekur
// export that the armor coatings come from is found through the IT3D_EKUR_DIR environment
// variable when set, else built under the data folder.
package theater

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/server"
)

// Config is what Open needs.
type Config struct {
	// DataDir is the folder the host chose for the scene's files: the registered matches, the
	// built maps and map objects, and the libraries. It is created when absent.
	DataDir string
	// GameRoot is the game's deploy folder. Empty means no game: nothing is built, a build
	// already on disk is served, and the state of any other reads StateUnavailable.
	GameRoot string
	// Source does the reads of the Halo API that Register needs, with the host's own sign-in.
	Source Source
	// AllowOrigin decides whether a state-changing request may come from the Origin it carries.
	// Nil keeps the rule of the standalone app: no Origin, or a loopback one.
	AllowOrigin func(*http.Request) bool
	// BuildRevision enters the cache key of the map object layers. Empty uses the fingerprint
	// of the running executable, which changes with every build of the host.
	BuildRevision string
	// BuildGate, when set, is held around every build that writes into DataDir and tried before
	// every removal, so that several processes can share the folder; see BuildGate. Nil: the
	// process owns the folder alone.
	BuildGate BuildGate
}

// Source is the host's reads of the Halo API.
type Source interface {
	// MatchStats returns the match's full stats document.
	MatchStats(ctx context.Context, matchID string) ([]byte, error)
	// MapVariant returns the map variant file of the match's map asset and version.
	MapVariant(ctx context.Context, assetID, versionID string) ([]byte, error)
	// Customization returns a player's customization document, as the service gives it.
	Customization(ctx context.Context, xuid string) ([]byte, error)
	// GameCMSFile returns one GameCMS file by its inventory path.
	GameCMSFile(ctx context.Context, path string) ([]byte, error)
}

// Match is a match to register.
type Match struct {
	// ID is the match id.
	ID string
	// MapName and ModeName are the display names the host knows. The map name names a map the
	// built-in table does not hold; the mode name is used when the stats carry none.
	MapName  string
	ModeName string
	// Chunk0 is the first chunk of the film, decompressed, read by the host from its archive.
	Chunk0 []byte
}

// Quality is the texture quality of a build.
type Quality string

// The qualities a build can be asked in.
const (
	QualityStandard Quality = "standard"
	QualityHigh     Quality = "high"
)

// The states of a match's builds.
const (
	// StateAbsent: not built and not queued, or the match is not registered.
	StateAbsent = server.StateAbsent
	// StateQueued: waiting behind other builds.
	StateQueued = server.StateQueued
	// StateBuilding: a build is running.
	StateBuilding = server.StateBuilding
	// StateReady: every build of the match is on disk and current.
	StateReady = server.StateReady
	// StateOutdated: built in an older format; asking again rebuilds it.
	StateOutdated = server.StateOutdated
	// StateFailed: a build failed; Status.Error says why.
	StateFailed = server.StateFailed
	// StateUnavailable: nothing is built and nothing can be, because Config.GameRoot is empty.
	StateUnavailable = server.StateUnavailable
)

// Status is the state of a match's builds at one quality: its map and, when it has one, its
// map object layer.
type Status struct {
	// State is one of the State constants.
	State string
	// Progress is the fraction done, 0 to 1.
	Progress float64
	// Error is why a build failed, or why the match reads absent although it was asked for.
	Error string
	// Err is the typed cause of Error when there is one, so a host need not read the text: it is
	// ErrMapUnknown (State StateFailed) for a match whose last Register was refused because its map
	// is not recognised, until the match is registered again or removed. Nil otherwise.
	Err error
}

// ErrMapUnknown is Register's error, matched with errors.Is, when the map of the match is not
// recognised: the film's map is in no table the scene holds and the host's Match.MapName names none
// that is, or the film names no map. Nothing of the match is stored. The match's Status then reads
// StateFailed with Status.Err set to it.
var ErrMapUnknown = server.ErrMapUnknown

// ErrAlreadyOpen is Open's error while another Host of this process is open.
var ErrAlreadyOpen = errors.New("theater: a host is already open in this process")

// Host is the scene's server for a host process.
type Host struct {
	s *server.Host
}

// Open builds the server over cfg.DataDir and starts its build queue. Only one Host may be open
// in a process: Open returns ErrAlreadyOpen while another is, until it is closed.
func Open(cfg Config) (*Host, error) {
	opts := server.HostOptions{
		DataDir:       cfg.DataDir,
		Game:          cfg.GameRoot,
		AllowOrigin:   cfg.AllowOrigin,
		BuildRevision: cfg.BuildRevision,
		Gate:          cfg.BuildGate,
	}
	if cfg.Source != nil {
		opts.Source = sourceAdapter{cfg.Source}
	}
	s, err := server.OpenHost(opts)
	if errors.Is(err, server.ErrHostOpen) {
		return nil, ErrAlreadyOpen
	}
	if err != nil {
		return nil, err
	}
	return &Host{s: s}, nil
}

// Handler serves the routes the scene's page reads, at /api/... and /static/... paths. The host
// mounts it under its own prefix with http.StripPrefix, behind its own session. Any other path
// answers 404.
func (h *Host) Handler() http.Handler { return h.s.Handler() }

// Register stores a match the host knows so that its map and map objects can be built: the
// stats, the map variant, each player's customization and the definitions they read, through
// Config.Source, then a summary named after the map the film's first chunk identifies. It copies
// no part of the film and decodes nothing. Registering a match again stores it again.
func (h *Host) Register(ctx context.Context, m Match) error {
	return h.s.Register(ctx, server.HostMatch{ID: m.ID, MapName: m.MapName, ModeName: m.ModeName, Chunk0: m.Chunk0})
}

// Prepare queues the match's builds at quality q and returns the state at once. QualityStandard
// is the host's synchronisation and queues behind the builds already queued; QualityHigh is a
// player waiting and goes ahead of them. Builds run one at a time. An unknown quality is
// StateFailed.
func (h *Host) Prepare(matchID string, q Quality) Status {
	quality, ok := parseQuality(q)
	if !ok {
		return unknownQuality(q)
	}
	return status(h.s.Prepare(matchID, quality))
}

// Status returns the state of the match's builds at quality q. An unknown quality is
// StateFailed.
func (h *Host) Status(matchID string, q Quality) Status {
	quality, ok := parseQuality(q)
	if !ok {
		return unknownQuality(q)
	}
	return status(h.s.Status(matchID, quality))
}

// PrepareLibraries queues the one-time libraries the scene reads, those not already built, and
// returns at once. It does nothing without a game.
func (h *Host) PrepareLibraries() { h.s.PrepareLibraries() }

// Close stops the build queue, giving a running build grace to stop, and lets another Host be
// opened. The handler must no longer be served.
func (h *Host) Close(grace time.Duration) { h.s.Close(grace) }

func parseQuality(q Quality) (meshjobs.Quality, bool) {
	switch q {
	case QualityStandard:
		return meshjobs.QualityStandard, true
	case QualityHigh:
		return meshjobs.QualityHigh, true
	}
	return "", false
}

func unknownQuality(q Quality) Status {
	return Status{State: StateFailed, Error: "unknown quality " + string(q)}
}

func status(s server.HostStatus) Status {
	return Status{State: s.State, Progress: s.Progress, Error: s.Error, Err: s.Err}
}

// sourceAdapter gives the host's Source the names the server's artifact reads use.
type sourceAdapter struct{ Source }

func (a sourceAdapter) Stats(ctx context.Context, id string) ([]byte, error) {
	return a.MatchStats(ctx, id)
}

func (a sourceAdapter) Mvar(ctx context.Context, id, version string) ([]byte, error) {
	return a.MapVariant(ctx, id, version)
}

func (a sourceAdapter) ProgressionFile(ctx context.Context, path string) ([]byte, error) {
	return a.GameCMSFile(ctx, path)
}
