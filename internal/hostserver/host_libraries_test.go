// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

// A game root that is not a folder cannot build the libraries: LibrariesStatus says so, with an
// error that names the missing game, instead of reading as a preparation not started yet.
func TestLibrariesStatusGameNotFound(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "no-game-here")
	x := openWith(t, Options{DataDir: t.TempDir(), Game: missing})
	if st := x.LibrariesStatus(); st.State != StateAbsent {
		t.Fatalf("before PrepareLibraries: %+v, want absent", st)
	}
	x.PrepareLibraries()
	st := x.LibrariesStatus()
	if st.State != StateFailed || !strings.Contains(st.Error, "game") || !strings.Contains(st.Error, missing) {
		t.Fatalf("after PrepareLibraries on a missing game: %+v, want failed naming the game", st)
	}
	if !errors.Is(st.Err, ErrGameNotFound) {
		t.Errorf("Err = %v, want ErrGameNotFound", st.Err)
	}
}

// A game Steam has not finished downloading builds nothing yet: LibrariesStatus says so, typed, and
// a preparation asked again once the download is over no longer does.
func TestLibrariesStatusGameDownloading(t *testing.T) {
	apps := filepath.Join(t.TempDir(), "steamapps")
	game := filepath.Join(apps, "common", "Halo Infinite", "deploy")
	if err := os.MkdirAll(game, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := func(flags string) {
		body := "\"AppState\"\n{\n\t\"StateFlags\"\t\t\"" + flags + "\"\n}\n"
		if err := os.WriteFile(filepath.Join(apps, "appmanifest_1240440.acf"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	manifest("1026")
	x := openWith(t, Options{DataDir: t.TempDir(), Game: game})
	x.PrepareLibraries()
	st := x.LibrariesStatus()
	if st.State != StateFailed || !errors.Is(st.Err, ErrGameDownloading) || !strings.Contains(st.Error, game) {
		t.Fatalf("while downloading: %+v (%v), want failed with ErrGameDownloading naming the game", st, st.Err)
	}
	// The queue is stopped first: the second preparation must build nothing from this empty game.
	x.jobs.Stop(time.Second)
	manifest("4")
	x.PrepareLibraries()
	if st := x.LibrariesStatus(); errors.Is(st.Err, ErrGameDownloading) {
		t.Fatalf("after the download: %+v", st)
	}
}

// A library whose rebuild waits for its running build to end is not ready yet.
func TestLibrariesStatusAwaitedRebuild(t *testing.T) {
	x, _ := queueHost(t)
	x.h.coatingsSetup = &coatingsSetupJob{}
	x.h.coatingsSetup.markRebuild(meshjobs.JobWeapons, true)
	if st := x.LibrariesStatus(); st.State != StateBuilding {
		t.Fatalf("a rebuild still to queue: %+v, want building", st)
	}
	x.h.coatingsSetup.markRebuild(meshjobs.JobWeapons, false)
	if st := x.LibrariesStatus(); st.State != StateAbsent {
		t.Fatalf("the rebuild queued or given up: %+v, want the queue's own state", st)
	}
}
