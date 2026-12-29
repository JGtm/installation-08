// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/displaylut"
)

// lutReads records the folders the display LUT is read from.
func lutReads(t *testing.T) *[]string {
	t.Helper()
	var roots []string
	old := readHDROutput
	readHDROutput = func(root string) (displaylut.Cube, error) {
		roots = append(roots, root)
		return displaylut.Cube{}, errors.New("no LUT in this test")
	}
	t.Cleanup(func() { readHDROutput = old })
	return &roots
}

func get(x *Host, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	x.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

// The game files the routes read on demand come from the host's game folder, and from nowhere when
// it gave none: the installed game is never looked for.
func TestOnDemandReadsUseTheHostsGameFolder(t *testing.T) {
	roots := lutReads(t)
	none := openWith(t, Options{DataDir: t.TempDir()})
	if rec := get(none, "/api/display-lut/hdr-output"); rec.Code != http.StatusNotFound {
		t.Errorf("display LUT without a game: %d", rec.Code)
	}
	if len(*roots) != 0 {
		t.Errorf("display LUT without a game read %q", *roots)
	}
	if none.h.nameplates.drawer != nil {
		t.Error("a host without a game draws nameplates from the game files")
	}
	none.Close(0)

	game := t.TempDir()
	x := openWith(t, Options{DataDir: t.TempDir(), Game: game})
	get(x, "/api/display-lut/hdr-output")
	if len(*roots) != 1 || (*roots)[0] != game {
		t.Errorf("display LUT read %q, want the host's game folder", *roots)
	}
	if d, ok := x.h.nameplates.drawer.(*lazyEmblemDrawer); !ok || d.game != game {
		t.Errorf("nameplate drawer %+v, want one over the host's game folder", x.h.nameplates.drawer)
	}
}
