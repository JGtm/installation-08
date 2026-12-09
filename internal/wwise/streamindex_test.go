// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// writeTestPackage writes testPackage()'s bytes under root/folder/name.
func writeTestPackage(t *testing.T, root, folder, name string) {
	t.Helper()
	dir := filepath.Join(root, folder)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	raw, _ := testPackage()
	if err := os.WriteFile(filepath.Join(dir, name), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

// TestBuildStreamIndexReadsStreamedMedia — a package's two streamed media (ids 11 and 22) are
// readable by id once indexed; the external source (id 1<<40) is out of a uint32 id's range and
// is not carried.
func TestBuildStreamIndexReadsStreamedMedia(t *testing.T) {
	root := t.TempDir()
	writeTestPackage(t, root, StreamFolderSFX, "sfx_01.pck")
	idx, err := BuildStreamIndex(root)
	if err != nil {
		t.Fatal(err)
	}
	raw, ok, err := idx.Read(11)
	if err != nil || !ok || !bytes.Equal(raw, []byte("AAAA")) {
		t.Fatalf("media 11: ok=%v err=%v raw=%q", ok, err, raw)
	}
	if _, ok, err := idx.Read(999); ok || err != nil {
		t.Fatalf("unknown id: ok=%v err=%v", ok, err)
	}
}

// TestBuildStreamIndexPicksSFXOverEnglish — when two packages carry the same media id, SFX wins
// over English(US), which wins over a third, unranked folder.
func TestBuildStreamIndexPicksSFXOverEnglish(t *testing.T) {
	root := t.TempDir()
	writeTestPackage(t, root, "Other", "a.pck")
	writeTestPackage(t, root, StreamFolderEnglish, "b.pck")
	writeTestPackage(t, root, StreamFolderSFX, "c.pck")
	idx, err := BuildStreamIndex(root)
	if err != nil {
		t.Fatal(err)
	}
	raw, ok, err := idx.Read(11)
	if err != nil || !ok {
		t.Fatalf("media 11: ok=%v err=%v", ok, err)
	}
	if idx.entries[11].Package.Path != filepath.Join(root, StreamFolderSFX, "c.pck") {
		t.Fatalf("picked %s, want the SFX folder's copy", idx.entries[11].Package.Path)
	}
	_ = raw
}

// TestStreamIndexReadOnNil — a nil index (no Sound\win to read) answers every lookup as absent,
// never a panic: eventsounds falls back to "missing" the same way it does for an absent bank.
func TestStreamIndexReadOnNil(t *testing.T) {
	var idx *StreamIndex
	if raw, ok, err := idx.Read(1); ok || err != nil || raw != nil {
		t.Fatalf("nil index: raw=%v ok=%v err=%v", raw, ok, err)
	}
}
