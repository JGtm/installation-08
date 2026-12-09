// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// storeWith makes a store folder with n matches of a few files each (one in a subfolder).
func storeWith(t *testing.T, n int) (string, []string) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "old")
	var ids []string
	for i := 0; i < n; i++ {
		id := strings.Repeat(string(rune('a'+i)), 8)
		ids = append(ids, id)
		for name, data := range map[string]string{
			"match.json":          `{"matchId":"` + id + `"}`,
			"chunks/chunk_00.bin": strings.Repeat("x", 1000*(i+1)),
			"stats.json":          "{}",
		} {
			p := filepath.Join(dir, id, filepath.FromSlash(name))
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte(data), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	return dir, ids
}

func emptyDir(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "new")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func folders(t *testing.T, dir string) []string {
	t.Helper()
	ids, err := MatchFolders(dir)
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

// TestMoveMatchesSuccess — every match ends in the new store, whole, and out of the old one;
// progress ends at total for matches and bytes.
func TestMoveMatchesSuccess(t *testing.T) {
	from, ids := storeWith(t, 3)
	to := emptyDir(t)
	var last MoveProgress
	p, err := MoveMatches(context.Background(), from, to, func(m MoveProgress) { last = m })
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(folders(t, to), ids) || len(folders(t, from)) != 0 {
		t.Fatalf("new %v old %v", folders(t, to), folders(t, from))
	}
	if p.Done != 3 || p.Total != 3 || p.BytesDone != p.BytesTotal || last.Done != 3 {
		t.Fatalf("progress %+v last %+v", p, last)
	}
	if got, _ := os.ReadFile(filepath.Join(to, ids[2], "chunks", "chunk_00.bin")); len(got) != 3000 {
		t.Fatalf("copied chunk is %d bytes", len(got))
	}
	// The old store holds only the originals set aside, never deleted.
	entries, _ := os.ReadDir(from)
	for _, e := range entries {
		if e.Name() != HeldDirName {
			t.Errorf("left in the old store: %s", e.Name())
		}
	}
	if held := folders(t, filepath.Join(from, HeldDirName)); !reflect.DeepEqual(held, ids) {
		t.Fatalf("held originals %v", held)
	}
}

// TestMoveMatchesFailureMidway — a copy that fails on the second match stops the move: the
// first match is whole in the new store and gone from the old one, the second and third are
// whole in the old store, and the new store holds no partial copy.
func TestMoveMatchesFailureMidway(t *testing.T) {
	from, ids := storeWith(t, 3)
	to := emptyDir(t)
	orig := moveCopyFile
	t.Cleanup(func() { moveCopyFile = orig })
	moveCopyFile = func(src, dst string) (int64, error) {
		if strings.Contains(src, ids[1]) && strings.HasSuffix(src, "stats.json") {
			return 0, errors.New("disk full")
		}
		return orig(src, dst)
	}
	_, err := MoveMatches(context.Background(), from, to, nil)
	if err == nil || !strings.Contains(err.Error(), "disk full") {
		t.Fatalf("err = %v", err)
	}
	if !reflect.DeepEqual(folders(t, to), ids[:1]) || !reflect.DeepEqual(folders(t, from), ids[1:]) {
		t.Fatalf("new %v old %v", folders(t, to), folders(t, from))
	}
	entries, _ := os.ReadDir(to)
	if len(entries) != 1 {
		t.Fatalf("new store holds %d entries (a partial copy left?)", len(entries))
	}
	for _, id := range ids[1:] {
		if same, err := sameFiles(filepath.Join(from, id), filepath.Join(from, id)); !same || err != nil {
			t.Fatalf("old match %s damaged", id)
		}
		if _, err := os.Stat(filepath.Join(from, id, "chunks", "chunk_00.bin")); err != nil {
			t.Fatalf("old match %s lost a file: %v", id, err)
		}
	}
	// Running the move again finishes it (a resume).
	moveCopyFile = orig
	if _, err := MoveMatches(context.Background(), from, to, nil); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(folders(t, to), ids) || len(folders(t, from)) != 0 {
		t.Fatalf("after resume: new %v old %v", folders(t, to), folders(t, from))
	}
}

// TestMoveMatchesCancel — a cancel between matches stops the move with both stores whole.
func TestMoveMatchesCancel(t *testing.T) {
	from, ids := storeWith(t, 3)
	to := emptyDir(t)
	ctx, cancel := context.WithCancel(context.Background())
	_, err := MoveMatches(ctx, from, to, func(m MoveProgress) {
		if m.Done == 1 {
			cancel()
		}
	})
	if !errors.Is(err, ErrMoveCancelled) {
		t.Fatalf("err = %v", err)
	}
	if !reflect.DeepEqual(folders(t, to), ids[:1]) || !reflect.DeepEqual(folders(t, from), ids[1:]) {
		t.Fatalf("new %v old %v", folders(t, to), folders(t, from))
	}
}

// TestMoveMatchesRefusesNested — a new folder inside the store (or the store inside it) is
// refused before anything is copied.
func TestMoveMatchesRefusesNested(t *testing.T) {
	from, _ := storeWith(t, 1)
	inside := filepath.Join(from, "sub")
	if err := os.MkdirAll(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := MoveMatches(context.Background(), from, inside, nil); err == nil {
		t.Fatal("nested move accepted")
	}
	if _, err := MoveMatches(context.Background(), from, filepath.Dir(from), nil); err == nil {
		t.Fatal("move into the parent accepted")
	}
}

// TestMoveMatchesKeepsConflict — a match already in the new store with different files is kept
// in both and named; one with the same files is taken out of the old store.
func TestMoveMatchesKeepsConflict(t *testing.T) {
	from, ids := storeWith(t, 2)
	to := emptyDir(t)
	if err := os.CopyFS(filepath.Join(to, ids[0]), os.DirFS(filepath.Join(from, ids[0]))); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(to, ids[1]), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(to, ids[1], "match.json"), []byte("other"), 0o644); err != nil {
		t.Fatal(err)
	}
	p, err := MoveMatches(context.Background(), from, to, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(folders(t, from), ids[1:]) || len(p.Kept) != 1 || !strings.Contains(p.Kept[0], ids[1]) {
		t.Fatalf("old %v kept %v", folders(t, from), p.Kept)
	}
}

// TestLocateMatchesDirPrecedence — the flag, then the variable, then the saved setting, then the
// default; a saved folder that is gone is unavailable, never created.
func TestLocateMatchesDirPrecedence(t *testing.T) {
	data := t.TempDir()
	saved := filepath.Join(t.TempDir(), "saved")
	if err := os.MkdirAll(saved, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := WriteSettings(data, Settings{MatchesDir: saved}); err != nil {
		t.Fatal(err)
	}
	env := filepath.Join(t.TempDir(), "env")
	flag := filepath.Join(t.TempDir(), "flag")
	t.Setenv(MatchesDirEnv, env)
	if loc, err := LocateMatchesDir(flag, data); err != nil || loc.Dir != flag || loc.Source != SourceFlag || !loc.Fixed() {
		t.Fatalf("flag: %+v %v", loc, err)
	}
	if loc, err := LocateMatchesDir("", data); err != nil || loc.Dir != env || loc.Source != SourceEnv || !loc.Fixed() {
		t.Fatalf("env: %+v %v", loc, err)
	}
	t.Setenv(MatchesDirEnv, "")
	if loc, err := LocateMatchesDir("", data); err != nil || loc.Dir != saved || loc.Source != SourceSetting || loc.Fixed() || loc.Unavailable {
		t.Fatalf("setting: %+v %v", loc, err)
	}
	if err := WriteSettings(data, Settings{}); err != nil {
		t.Fatal(err)
	}
	if loc, err := LocateMatchesDir("", data); err != nil || loc.Dir != DefaultMatchesDir(data) || loc.Source != SourceDefault {
		t.Fatalf("default: %+v %v", loc, err)
	}
	gone := filepath.Join(t.TempDir(), "unplugged", "matches")
	if err := WriteSettings(data, Settings{MatchesDir: gone}); err != nil {
		t.Fatal(err)
	}
	loc, err := LocateMatchesDir("", data)
	if err != nil || !loc.Unavailable || loc.Dir != gone {
		t.Fatalf("unavailable: %+v %v", loc, err)
	}
	if _, err := ResolveMatchesDir("", data); err == nil || !strings.Contains(err.Error(), gone) {
		t.Fatalf("a command must fail naming the folder: %v", err)
	}
	if _, err := os.Stat(filepath.Dir(gone)); !os.IsNotExist(err) {
		t.Fatal("the unavailable folder's parent was created")
	}
}

// TestUnavailableStore — a store opened on a missing saved folder lists nothing, refuses writes
// under it (creating nothing), and becomes available once the folder is back (Retry).
func TestUnavailableStore(t *testing.T) {
	gone := filepath.Join(t.TempDir(), "drive", "matches")
	r, err := OpenUnavailable(t.TempDir(), gone)
	if err != nil {
		t.Fatal(err)
	}
	if r.Available() {
		t.Fatal("missing folder reported available")
	}
	if ms, err := r.ListMatches(); err != nil || len(ms) != 0 {
		t.Fatalf("%v %v", ms, err)
	}
	if err := r.SaveMatchMeta("abc", Match{MatchID: "abc"}); !errors.Is(err, ErrStoreUnavailable) {
		t.Fatalf("write err = %v", err)
	}
	if _, err := os.Stat(filepath.Dir(gone)); !os.IsNotExist(err) {
		t.Fatal("a refused write created folders")
	}
	if err := r.WriteFile(filepath.Join(r.Dir(), "cache", "x.json"), []byte("{}")); err != nil {
		t.Fatalf("a data directory write was refused: %v", err)
	}
	if err := os.MkdirAll(gone, 0o755); err != nil {
		t.Fatal(err)
	}
	if !r.Available() {
		t.Fatal("folder back, still unavailable")
	}
	if err := r.SaveMatchMeta("abc", Match{MatchID: "abc"}); err != nil {
		t.Fatal(err)
	}
}
