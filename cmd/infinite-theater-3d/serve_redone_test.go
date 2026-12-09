// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"runtime/debug"
	"strings"
	"testing"
	"time"
)

// TestRedoLogSince: a report lists the events since the previous one, timed from its load's
// start (negative before it), and a nil log lists none.
func TestRedoLogSince(t *testing.T) {
	at := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	l := &redoLog{now: func() time.Time { return at }}
	l.note("variant layer built", "variant:abc", "absent")
	at = at.Add(10 * time.Second)
	l.note("match document re-decoded", "recode:abc", "stored schemaVersion 141, the decoder writes 142")
	got := l.since(at.Add(-5*time.Second), at.Add(-time.Second))
	if len(got) != 1 || got[0].Key != "recode:abc" || got[0].T != 5 {
		t.Fatalf("since = %+v", got)
	}
	if got := (*redoLog)(nil).since(at, at); got == nil || len(got) != 0 {
		t.Fatalf("nil log since = %#v, want an empty list", got)
	}
}

// TestRepeatedFetches: the shape of the 2026-12-04 Recharge repeat open (load report
// mx9qsby4-mc89zc): the 19.7 MB weapon index fetched 11 times and a 4.3 MB sprite twice are listed;
// a 72-byte poll fetched 7 times, a 404 and a single fetch are not.
func TestRepeatedFetches(t *testing.T) {
	var reqs []loadRequest
	for i := range 11 {
		reqs = append(reqs, loadRequest{T: 12.7 + float64(i)*0.6, Path: "/api/weapons", Status: 200, Bytes: 19713503})
	}
	for i := range 7 {
		reqs = append(reqs, loadRequest{T: 1.8 + float64(i)*5, Path: "/api/builds", Status: 200, Bytes: 72})
	}
	reqs = append(reqs,
		loadRequest{T: 18.1, Path: "/api/weapons/fx-fe7d996e.png", Status: 200, Bytes: 4328921},
		loadRequest{T: 18.1, Path: "/api/weapons/fx-fe7d996e.png", Status: 200, Bytes: 4328921},
		loadRequest{T: 0.9, Path: "/api/matches/x/variant.glb", Status: 200, Bytes: 112541844},
		loadRequest{T: 27.6, Path: "/api/matches/x/mesh/fx/a.png", Status: 404, Bytes: 200000},
		loadRequest{T: 27.7, Path: "/api/matches/x/mesh/fx/a.png", Status: 404, Bytes: 200000},
		// Two POST batches naming other files each (meshFetchBatcher): not a fetch of the same thing.
		loadRequest{T: 6.6, Method: "POST", Path: "/api/bundle", Status: 200, Bytes: 27139624},
		loadRequest{T: 7.3, Method: "POST", Path: "/api/bundle", Status: 200, Bytes: 1414796},
	)
	got := repeatedFetches(reqs)
	if len(got) != 2 {
		t.Fatalf("repeatedFetches = %+v, want the index and the sprite", got)
	}
	if got[0].Key != "/api/weapons" || !strings.HasPrefix(got[0].Reason, "11 times") {
		t.Errorf("first = %+v", got[0])
	}
	if got[1].Key != "/api/weapons/fx-fe7d996e.png" || !strings.HasPrefix(got[1].Reason, "2 times") {
		t.Errorf("second = %+v", got[1])
	}
}

// TestCommitOf: the package's commit wins; without it, Go's VCS stamp, marked dirty when the
// tree was modified, and named as the fallback it is.
func TestCommitOf(t *testing.T) {
	stamp := func() (*debug.BuildInfo, bool) {
		return &debug.BuildInfo{Settings: []debug.BuildSetting{{Key: "vcs.revision", Value: "3ea7b3e4"}, {Key: "vcs.modified", Value: "true"}}}, true
	}
	if c, from := commitOf("0144e545", stamp); c != "0144e545" || from != "package" {
		t.Errorf("package commit = %q %q", c, from)
	}
	if c, from := commitOf("", stamp); c != "3ea7b3e4-dirty" || from != "vcs" {
		t.Errorf("vcs commit = %q %q", c, from)
	}
	none := func() (*debug.BuildInfo, bool) { return nil, false }
	if c, from := commitOf("", none); c != "" || from != "" {
		t.Errorf("no commit = %q %q", c, from)
	}
}

// TestIT3DEnv: every IT3D_ switch is named with its value, sorted; a path value is not written.
func TestIT3DEnv(t *testing.T) {
	got := it3dEnv([]string{
		"PATH=C:\\Windows", "IT3D_LOD_CAP=min", "IT3D_DEVTOOLS_PORT=9333",
		`IT3D_MATCHES_DIR=X:\matches`, "IT3D_DATA_DIR=/tmp/x", "it3d_gpu_heartbeat=0",
	})
	want := "IT3D_DATA_DIR=(path) IT3D_DEVTOOLS_PORT=9333 IT3D_LOD_CAP=min IT3D_MATCHES_DIR=(path) it3d_gpu_heartbeat=0"
	if strings.Join(got, " ") != want {
		t.Errorf("it3dEnv =\n %s\nwant\n %s", strings.Join(got, " "), want)
	}
	if got := it3dEnv(nil); got == nil {
		t.Error("no switches must be an empty list, not null")
	}
}
