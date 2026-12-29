// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/buildlock"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

var testPair = weapons.WeaponModelPair{Weapon: 0xabcd, WeaponModel: 0x1234}

func pairURL(prefix string) string { return prefix + testPair.Key() + ".glb" }

func registerModule(t *testing.T, dataDir, module string) {
	t.Helper()
	root, err := store.New(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if err := root.SaveMatchMeta(storeMatchA, store.Match{MatchID: storeMatchA, MapName: module, MapModule: module}); err != nil {
		t.Fatal(err)
	}
}

// fakeThirdPerson replaces the third-person builder of x: it counts its calls, records the map key,
// waits on hold (when not nil) and writes the pair's model.
func fakeThirdPerson(x *Host, dataDir string, hold <-chan struct{}) (calls *atomic.Int32, key *atomic.Value) {
	calls, key = &atomic.Int32{}, &atomic.Value{}
	x.weaponModels.build[weaponModelThirdPerson] = x.guardedWeaponModelBuild(weaponModelThirdPerson,
		func(_ context.Context, mapKey string, pairs []weapons.WeaponModelPair) ([]string, []error, error) {
			calls.Add(1)
			key.Store(mapKey)
			if hold != nil {
				<-hold
			}
			path := filepath.Join(weapons.WeaponModelDir(dataDir), weapons.FileOf(pairs[0].Key()))
			err := os.MkdirAll(filepath.Dir(path), 0o755)
			if err == nil {
				err = os.WriteFile(path, []byte("model"), 0o644)
			}
			return []string{path}, []error{nil}, err
		})
	return calls, key
}

// Without a game folder a weapon model asked for on demand is refused: nothing is built, with or
// without a stored map.
func TestWeaponModelOnDemandRefusedWithoutAGame(t *testing.T) {
	data := t.TempDir()
	x := openWith(t, Options{DataDir: data})
	for _, stored := range []bool{false, true} {
		if stored {
			registerModule(t, data, "moda")
		}
		for _, url := range []string{pairURL("/api/weapons/"), pairURL("/api/first-person/")} {
			rec := get(x, url)
			if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"no_game"`) {
				t.Errorf("%s (map stored %v): %d %s, want 409 no_game", url, stored, rec.Code, rec.Body)
			}
		}
	}
}

// The map key is read when the model is asked for: a data folder that was empty at the open builds
// once a match is registered, and two requests at once build once.
func TestWeaponModelOnDemandBuildsOnce(t *testing.T) {
	data := t.TempDir()
	x := openWith(t, Options{DataDir: data, Game: t.TempDir()})
	hold := make(chan struct{})
	calls, key := fakeThirdPerson(x, data, hold)
	if rec := get(x, pairURL("/api/weapons/")); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "no_map_module") {
		t.Fatalf("no map stored: %d %s", rec.Code, rec.Body)
	}
	registerModule(t, data, "moda")
	var wg sync.WaitGroup
	answers := make([]*httptest.ResponseRecorder, 2)
	for i := range answers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			answers[i] = get(x, pairURL("/api/weapons/"))
		}()
	}
	time.Sleep(100 * time.Millisecond)
	close(hold)
	wg.Wait()
	for _, rec := range answers {
		if rec.Code != http.StatusOK || rec.Body.String() != "model" {
			t.Errorf("answer %d %q", rec.Code, rec.Body)
		}
	}
	if calls.Load() != 1 || key.Load() != "moda" {
		t.Errorf("builds %d over map %v, want one over moda", calls.Load(), key.Load())
	}
}

// The build waits for the cross-process lock of the weapons library, and a host that closes gives
// the wait up.
func TestWeaponModelOnDemandHoldsTheBuildLock(t *testing.T) {
	data := t.TempDir()
	x := openWith(t, Options{DataDir: data, Game: t.TempDir()})
	calls, _ := fakeThirdPerson(x, data, nil)
	registerModule(t, data, "moda")
	release, _, err := buildlock.Acquire(context.Background(), buildLocksDir(x.h.root), buildLockKey(meshjobs.JobWeapons))
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	answered := make(chan int, 1)
	go func() { answered <- get(x, pairURL("/api/weapons/")).Code }()
	select {
	case code := <-answered:
		t.Fatalf("answered %d while another process holds the lock", code)
	case <-time.After(300 * time.Millisecond):
	}
	x.Close(5 * time.Second)
	select {
	case code := <-answered:
		if code != http.StatusInternalServerError || calls.Load() != 0 {
			t.Errorf("after the close: %d, builds %d", code, calls.Load())
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the request still waits after the close")
	}
}

// The real builders open the host's game folder: over an empty one they fail, whatever game is
// installed.
func TestWeaponModelBuildersReadTheHostsGame(t *testing.T) {
	data := t.TempDir()
	x := openWith(t, Options{DataDir: data, Game: t.TempDir()})
	registerModule(t, data, "ctf_bazaar")
	for _, url := range []string{pairURL("/api/weapons/"), pairURL("/api/first-person/")} {
		if rec := get(x, url); rec.Code != http.StatusInternalServerError {
			t.Errorf("%s over an empty game folder: %d %s", url, rec.Code, rec.Body)
		} else {
			t.Log(rec.Body.String())
		}
	}
}
