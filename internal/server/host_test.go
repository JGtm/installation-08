// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

func snap(state meshjobs.State, progress float64, err string) meshjobs.Snapshot {
	return meshjobs.Snapshot{State: state, Progress: progress, Error: err}
}

// TestAggregateStatus: building or queued win over a failure, a failure over an outdated build,
// and ready needs every build ready; nothing built without a runner reads unavailable.
func TestAggregateStatus(t *testing.T) {
	cases := []struct {
		name     string
		snaps    []meshjobs.Snapshot
		noRunner bool
		want     HostStatus
	}{
		{"all ready", []meshjobs.Snapshot{snap("ready", 1, ""), snap("ready", 1, "")}, false, HostStatus{State: StateReady, Progress: 1}},
		{"one building", []meshjobs.Snapshot{snap("ready", 1, ""), snap("building", 0.5, "")}, false, HostStatus{State: StateBuilding, Progress: 0.75}},
		{"queued over failed", []meshjobs.Snapshot{snap("failed", 0, "boom"), snap("queued", 0, "")}, false, HostStatus{State: StateQueued}},
		{"failed carries its error", []meshjobs.Snapshot{snap("ready", 1, ""), snap("failed", 0, "boom")}, false, HostStatus{State: StateFailed, Progress: 0.5, Error: "boom"}},
		{"outdated", []meshjobs.Snapshot{snap("outdated", 0, "")}, false, HostStatus{State: StateOutdated}},
		{"absent", []meshjobs.Snapshot{snap("absent", 0, ""), snap("ready", 1, "")}, false, HostStatus{State: StateAbsent, Progress: 0.5}},
		{"cancelled reads absent", []meshjobs.Snapshot{snap("cancelled", 0, "")}, false, HostStatus{State: StateAbsent}},
		{"nothing built without a runner", []meshjobs.Snapshot{snap("absent", 0, "")}, true, HostStatus{State: StateUnavailable}},
		{"ready without a runner", []meshjobs.Snapshot{snap("ready", 1, "")}, true, HostStatus{State: StateReady, Progress: 1}},
	}
	for _, c := range cases {
		if got := aggregateStatus(c.snaps, c.noRunner); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}

// TestHostPrepareAndStatus: Prepare queues the match's map at the quality asked, standard and
// high being separate builds, and Status follows it to ready; a match with a map variant file
// has its variant layer among the builds, so it is not ready before that is.
func TestHostPrepareAndStatus(t *testing.T) {
	root := meshTestStore(t)
	x := &Host{h: newTestHandlers(root, meshTestRunner(t, root))}
	x.jobs = x.h.jobs

	if st := x.Status("nomatch", meshjobs.QualityStandard); st.State != StateAbsent || st.Error == "" {
		t.Fatalf("an unregistered match: %+v", st)
	}
	if st := x.Prepare("abc", meshjobs.QualityHigh); st.State != StateQueued && st.State != StateBuilding {
		t.Fatalf("Prepare high: %+v, want queued or building", st)
	}
	deadline := time.Now().Add(3 * time.Second)
	for x.Status("abc", meshjobs.QualityHigh).State != StateReady {
		if time.Now().After(deadline) {
			t.Fatalf("high never became ready: %+v", x.Status("abc", meshjobs.QualityHigh))
		}
		time.Sleep(5 * time.Millisecond)
	}
	if st := x.Status("abc", meshjobs.QualityStandard); st.State != StateAbsent {
		t.Fatalf("standard after a high build: %+v, want absent (a separate build)", st)
	}

	// A variant file makes the layer part of the match's builds: the key list gains it.
	if err := root.WriteFile(variantPath(root, "def", "map.mvar"), []byte("mvar")); err != nil {
		t.Fatal(err)
	}
	keys, ok := x.builds("def", meshjobs.QualityStandard)
	if !ok || len(keys) != 2 || keys[1] != variantJobKey("def", meshjobs.QualityStandard) {
		t.Fatalf("builds of a match with a variant = %v, %v", keys, ok)
	}
}

// brokenSource fails the stats read.
type brokenSource struct{ ArtifactSource }

func (brokenSource) Stats(context.Context, string) ([]byte, error) {
	return nil, errors.New("no stats")
}

// TestHostRegisterFailureLeavesNoMatch: a registration that fails writes no summary, so the
// match is not served as if it were complete; and the host refuses a film chunk that names no
// map.
func TestHostRegisterFailureLeavesNoMatch(t *testing.T) {
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	x := &Host{h: serverHandlers{root: root}, source: brokenSource{}}
	err = x.Register(context.Background(), HostMatch{ID: "abc", Chunk0: []byte("chunk")})
	if err == nil {
		t.Fatal("a source failure was not reported")
	}
	if _, statErr := os.Stat(filepath.Join(root.MatchesDir(), "abc", "match.json")); statErr == nil {
		t.Fatal("a failed registration left a summary")
	}

	x.source = &fourMethodSource{}
	err = x.Register(context.Background(), HostMatch{ID: "abc", Chunk0: []byte("not a film")})
	if err == nil {
		t.Fatal("a chunk that names no map was registered")
	}
	if _, statErr := os.Stat(filepath.Join(root.MatchesDir(), "abc", "match.json")); statErr == nil {
		t.Fatal("a registration that could not name the map left a summary")
	}
}

// unnamedModeSource serves stats that carry no mode name.
type unnamedModeSource struct{ *fourMethodSource }

func (unnamedModeSource) Stats(context.Context, string) ([]byte, error) {
	return []byte(`{"MatchInfo":{"MapVariant":{"AssetId":"map","VersionId":"ver"}},"Players":[{"PlayerId":"xuid(123)","LastTeamId":1}]}`), nil
}

// TestHostRegisterWritesTheSummary: a real film chunk gives the summary the builds read (map
// module, game build, import time), and the mode name the host knows reaches the stored stats
// when the stats carry none.
func TestHostRegisterWritesTheSummary(t *testing.T) {
	chunk0, err := decfilm.ReadFilmChunk(decoderMinifilm(t), 0)
	if err != nil {
		t.Fatal(err)
	}
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	x := &Host{h: serverHandlers{root: root}, source: unnamedModeSource{&fourMethodSource{}}}
	if err := x.Register(context.Background(), HostMatch{ID: "abc", ModeName: "Host Mode", Chunk0: chunk0}); err != nil {
		t.Fatal(err)
	}
	meta, err := root.MatchMeta("abc")
	if err != nil {
		t.Fatal(err)
	}
	if meta.MatchID != "abc" || meta.MapModule == "" || meta.Build == "" || meta.MapAssetID == "" || meta.ImportedAt == "" {
		t.Fatalf("summary = %+v", meta)
	}
	stats, err := os.ReadFile(filepath.Join(root.MatchesDir(), "abc", "stats.json"))
	if err != nil || !strings.Contains(string(stats), `"Host Mode"`) {
		t.Fatalf("stored stats = %s, %v: want the host's mode name", stats, err)
	}
	if st := (&Host{h: serverHandlers{root: root}}).Status("abc", meshjobs.QualityStandard); st.State != StateUnavailable {
		t.Fatalf("a registered match without a runner or a build: %+v, want unavailable", st)
	}
}

// blockedRunner is a runner whose builds wait until release is closed, so queued builds stay
// queued and their order can be read.
func blockedRunner(t *testing.T, release chan struct{}) *meshjobs.Runner {
	t.Helper()
	build := func(ctx context.Context, module, game, out string) (meshjobs.BuildResult, error) {
		select {
		case <-ctx.Done():
			return meshjobs.BuildResult{}, ctx.Err()
		case <-release:
		}
		return meshjobs.BuildResult{}, errors.New("not built in this test")
	}
	r, err := meshjobs.New(build, "", func(string) bool { return false })
	if err != nil {
		t.Fatal(err)
	}
	r.Start()
	t.Cleanup(func() {
		close(release)
		r.Stop(2 * time.Second)
	})
	return r
}

// TestHostPrepareHighGoesAheadOfTheQueue: a High request is a player waiting, so it goes ahead of
// the builds already queued; a Standard request is the synchronisation's and queues behind them.
func TestHostPrepareHighGoesAheadOfTheQueue(t *testing.T) {
	root := meshTestStore(t) // "abc" -> moda, "def" -> modb
	jobs := blockedRunner(t, make(chan struct{}))
	x := &Host{h: newTestHandlers(root, jobs), jobs: jobs}

	jobs.Enqueue("running") // takes the runner
	for jobs.Snapshot("running").State != meshjobs.StateBuilding {
		time.Sleep(time.Millisecond)
	}
	jobs.Enqueue("first-in-line")
	jobs.Enqueue("second-in-line")

	// Standard: behind the two queued builds.
	x.Prepare("abc", meshjobs.QualityStandard)
	if pos := jobs.Snapshot("moda").QueuePosition; pos != 3 {
		t.Fatalf("standard queue position = %d, want 3 (behind the queued builds)", pos)
	}
	// High: ahead of them.
	x.Prepare("def", meshjobs.QualityHigh)
	if pos := jobs.Snapshot(meshjobs.JobKey("modb", meshjobs.QualityHigh)).QueuePosition; pos != 1 {
		t.Fatalf("high queue position = %d, want 1 (ahead of the queued builds)", pos)
	}
}
