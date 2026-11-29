// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
)

// miniFilmDir is the published decoder's minifilm (three real chunks of one film), read from the
// module the build already fetched: the application keeps no copy of the decoder's test data.
func miniFilmDir(t *testing.T) string {
	t.Helper()
	out, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/JGtm/halo-infinite-film-decoder").Output()
	if err != nil {
		t.Fatalf("locate the film decoder module: %v", err)
	}
	dir := strings.TrimSpace(string(out))
	if dir == "" {
		t.Fatal("the film decoder module has no directory")
	}
	return filepath.Join(dir, "replay", "testdata", "minifilm_fb1a1a72")
}

// TestIdentityOfFilmDirMatchesTheDecodeReport: for one film, the identity read from chunk_00 alone
// is the identity the full decode reports (map name, asset id, module, game build), and a folder
// holding only chunk_00 is enough to read it.
func TestIdentityOfFilmDirMatchesTheDecodeReport(t *testing.T) {
	// The minifilm is cut short: the decode refuses it once the identity is read, and the report it
	// returns with that refusal carries the identity.
	_, report, err := Build(context.Background(), Input{ChunkDir: miniFilmDir(t)})
	if err == nil || !strings.Contains(err.Error(), "decode") {
		t.Fatalf("the cut-short minifilm should be refused by the decode, got %v", err)
	}
	want := report.Identity()
	if want.MapModule == "" || want.Build == "" || want.MapAssetID == "" || want.MapName == "" {
		t.Fatalf("the decode's identity is incomplete: %+v", want)
	}

	only := t.TempDir()
	raw, err := os.ReadFile(filepath.Join(miniFilmDir(t), "chunk_00.bin"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(only, "chunk_00.bin"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := IdentityOfFilmDir(Input{ChunkDir: only})
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("identity from chunk_00 = %+v, decode report = %+v", got, want)
	}
}

// TestIdentityOfFilmDirRefusesLikeTheDecode: a chunk_00 that names no map is the decode's refusal,
// with the same advice, and a folder without chunk_00 is an error naming it.
func TestIdentityOfFilmDirRefusesLikeTheDecode(t *testing.T) {
	dir := t.TempDir()
	if _, err := IdentityOfFilmDir(Input{ChunkDir: dir}); err == nil || !strings.Contains(err.Error(), "chunk_00") {
		t.Fatalf("empty folder: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "chunk_00.bin"), []byte("not a film"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := IdentityOfFilmDir(Input{ChunkDir: dir}); err == nil || !strings.Contains(err.Error(), "pass --map") {
		t.Fatalf("unreadable chunk_00: %v", err)
	}
}

// TestIdentityOfChunk0: the identity read from chunk_00's bytes is the one read from the same
// bytes in a folder, and a chunk_00 that names no map is refused with the folder reader's advice.
func TestIdentityOfChunk0(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(miniFilmDir(t), "chunk_00.bin"))
	if err != nil {
		t.Fatal(err)
	}
	only := t.TempDir()
	if err = os.WriteFile(filepath.Join(only, "chunk_00.bin"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	want, err := IdentityOfFilmDir(Input{ChunkDir: only})
	if err != nil {
		t.Fatal(err)
	}
	chunk0, err := decfilm.ReadFilmChunk(only, 0) // the decompressed bytes, as a caller's archive hands them
	if err != nil {
		t.Fatal(err)
	}
	got, err := IdentityOfChunk0(Input{}, chunk0)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("identity from bytes = %+v, from the folder = %+v", got, want)
	}
	if got.MapModule == "" || got.Build == "" || got.MapAssetID == "" || got.MapName == "" {
		t.Fatalf("identity incomplete: %+v", got)
	}
	if _, err := IdentityOfChunk0(Input{}, []byte("not a film")); err == nil || !strings.Contains(err.Error(), "pass --map") {
		t.Fatalf("unreadable chunk_00: %v", err)
	}
	if _, err := IdentityOfChunk0(Input{}, nil); err == nil {
		t.Fatal("no bytes: want an error")
	}
}
