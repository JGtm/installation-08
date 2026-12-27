// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve_announcer.go — the extracted sound library (the announcer's voice lines, the weapons'
// reload sounds, the Spartan's foot and movement sounds, the interface sounds and the maps'
// ambient beds): the build job's body (the same extractions build-sounds runs), its readiness,
// and the state/build route pair. The job shares the mesh build runner's queue with the other
// one-time builds; the Origin loopback check and the state JSON are the mesh routes' own.

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"

	"github.com/llampwall/infinite-theater-3d/internal/ambience"
	"github.com/llampwall/infinite-theater-3d/internal/announcer"
	"github.com/llampwall/infinite-theater-3d/internal/audiomix"
	"github.com/llampwall/infinite-theater-3d/internal/endmatchvoice"
	"github.com/llampwall/infinite-theater-3d/internal/eventsounds"
	"github.com/llampwall/infinite-theater-3d/internal/footstepsounds"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/internal/reloadsounds"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/uisounds"
	"github.com/llampwall/infinite-theater-3d/internal/vehiclesounds"
)

// announcerJobLanguage is the language the server's announcer job extracts: the CLI default,
// which falls back to English anyway when the install has no other announcer.
const announcerJobLanguage = "en"

// announcerReady is the sound library's readiness: the announcer's, the reloads' and the
// interface sounds' and the ambience's manifests are all in the sound folder and none is stale (a
// manifest of an older format version, or one missing, has the job run again).
func announcerReady(dataDir string) bool {
	built, stale := soundLibraryStatus(soundsDir(dataDir))
	return built && !stale
}

// soundLibraryStatus is built when every manifest of the sound library is there, stale when any is old.
func soundLibraryStatus(dir string) (built, stale bool) {
	built, stale = true, false
	for _, status := range []func(string) (bool, bool){announcer.ManifestStatus, reloadsounds.ManifestStatus, footstepsounds.ManifestStatus, uisounds.ManifestStatus, ambience.ManifestStatus, eventsounds.ManifestStatus, endmatchvoice.ManifestStatus, vehiclesounds.ManifestStatus, audiomix.ManifestStatus} {
		b, s := status(dir)
		built = built && b
		stale = stale || s
	}
	return built, stale
}

// soundWorkers caps how many of the sound job's extractions run at once: each opens an index over
// the game's global modules, and the ambience one reads several maps at once of its own.
const soundWorkers = 3

// buildAnnouncer runs the announcer, reload, foot step, interface and ambience extractions into
// the store's sound folder. It is the announcer job's body in the mesh build runner. The
// extractions run side by side: each writes, and removes, only files of its own name pattern.
func buildAnnouncer(ctx context.Context, root *store.Root, gameRoot string) (meshjobs.BuildResult, error) {
	dir := root.Dir()
	done := soundProgress(meshjobs.ProgressFromContext(ctx))
	steps := []func(ctx context.Context) (int64, error){
		// The longest first: the maps' ambience.
		func(ctx context.Context) (int64, error) {
			beds, err := ambienceSounds(ctx, gameRoot, dir, done.maps)
			if err != nil {
				return 0, err
			}
			return beds.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			res, folder, err := buildAnnouncerSounds(ctx, gameRoot, dir, announcerJobLanguage)
			if err != nil {
				return 0, err
			}
			slog.InfoContext(ctx, "announcer sounds built", "language", folder, "lines", len(res.Manifest.Lines), "files", res.Files, "bytes", res.Bytes, "skipped", len(res.Skipped), "skippedLines", res.Skipped)
			return res.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			footsteps, err := buildFootstepSounds(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return footsteps.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			reloads, err := buildReloadSounds(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return reloads.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			events, err := buildEventSounds(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return events.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			vehicles, err := buildVehicleSounds(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return vehicles.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			ui, err := buildUISounds(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return ui.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			voice, err := buildEndMatchVoice(ctx, gameRoot, dir)
			if err != nil {
				return 0, err
			}
			return voice.Bytes, nil
		},
		func(ctx context.Context) (int64, error) {
			_, err := buildAudioMix(ctx, gameRoot, dir)
			return 0, err
		},
	}
	var bytes atomic.Int64
	err := parallel.Run(ctx, parallel.Sequence(len(steps)), min(parallel.WorkersFor(ctx), soundWorkers),
		func(n int) { done.steps(n, len(steps)) },
		func(ctx context.Context, i int) error {
			n, err := steps[i](ctx)
			bytes.Add(n)
			return err
		})
	if err != nil {
		return meshjobs.BuildResult{}, err
	}
	// Every extraction above has written its files and removed its stale takes: the folder is final.
	logSoundSetCheck(ctx, soundsBuildDir(dir))
	return meshjobs.BuildResult{Bytes: bytes.Load(), Triangles: 0}, nil
}

// soundProgress turns the counts of the sound job's two pools into its bar (none outside the
// runner): the maps' ambience is the larger share.
func soundProgress(to meshjobs.ProgressReporter) soundCounts {
	const mapShare = 0.6
	var mu sync.Mutex
	var maps, steps float64
	report := func(share *float64, v float64, stage string) {
		mu.Lock()
		defer mu.Unlock()
		*share = max(*share, v)
		if to != nil {
			to.Report(mapShare*maps+(1-mapShare)*steps, stage)
		}
	}
	return soundCounts{
		maps: func(done, total int) {
			report(&maps, float64(done)/float64(total), fmt.Sprintf("Map sounds %d / %d", done, total))
		},
		steps: func(done, total int) { report(&steps, float64(done)/float64(total), "") },
	}
}

// soundCounts are soundProgress's two counters.
type soundCounts struct{ maps, steps func(done, total int) }

// handleAnnouncerState answers GET /api/announcer/state with the sound library's build state,
// plus whether its manifests are all built and whether any is stale.
func (h serverHandlers) handleAnnouncerState(w http.ResponseWriter, r *http.Request) {
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	out := meshStateJSON(h.jobs.Snapshot(meshjobs.JobAnnouncer))
	out["built"], out["stale"] = soundLibraryStatus(soundsDir(h.root.Dir()))
	writeJSON(w, http.StatusOK, out)
}

// handleAnnouncerBuild answers POST /api/announcer/build: it starts or joins the announcer
// library build and answers 202 with the state JSON (200 when it is already ready). A
// non-loopback Origin is refused with 403; the read-only mode refuses the POST before it gets here.
func (h serverHandlers) handleAnnouncerBuild(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin_not_allowed"})
		return
	}
	if h.jobs == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "builds_unavailable"})
		return
	}
	snap := h.jobs.Enqueue(meshjobs.JobAnnouncer)
	status := http.StatusAccepted
	if snap.Ready() {
		status = http.StatusOK
	}
	writeJSON(w, status, meshStateJSON(snap))
}
