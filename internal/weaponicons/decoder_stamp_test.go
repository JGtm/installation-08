// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// TestDecoderStamp — a set with no stamp or an older one is not current; a written one is,
// and the ready checks follow it.
func TestDecoderStamp(t *testing.T) {
	dataDir := t.TempDir()
	dir := OutDir(dataDir)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte("[]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if DecoderStampCurrent(dir) || SetReady(dataDir) {
		t.Fatal("a set without a stamp reads current")
	}
	if err := os.WriteFile(filepath.Join(dir, DecoderStampFile), []byte("1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if DecoderStampCurrent(dir) || SetReady(dataDir) {
		t.Fatal("a set stamped by an older decoder reads current")
	}
	if err := WriteDecoderStamp(dir); err != nil {
		t.Fatal(err)
	}
	if !DecoderStampCurrent(dir) || SetReady(dataDir) {
		t.Fatal("a stamped set without the HUD icon pairs reads ready")
	}
	if err := os.WriteFile(filepath.Join(dir, hudFillStyle+"-00.png"), []byte{}, 0o600); err != nil {
		t.Fatal(err)
	}
	// The pickup prompt's damage-type glyphs are part of a ready set too (since ea3bf4fc).
	if err := os.WriteFile(filepath.Join(dir, damageGlyphStyle+"-00.png"), []byte{}, 0o600); err != nil {
		t.Fatal(err)
	}
	if !SetReady(dataDir) {
		t.Fatal("a freshly stamped set with its HUD icon pairs is not ready")
	}
	if HudSetReady(dataDir) {
		t.Fatal("HudSetReady with no HUD set = true")
	}
}

// writeSet writes files into dir, all at the same time of day `at` seconds past an hour ago.
func writeSet(t *testing.T, dir string, at int, files map[string]string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(-time.Hour + time.Duration(at)*time.Second)
	for name, text := range files {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, when, when); err != nil {
			t.Fatal(err)
		}
	}
}

// TestHudDirPerRevision: a build reads its own HUD set once that is whole, else the newest other one, and never
// writes where another build's set lies.
func TestHudDirPerRevision(t *testing.T) {
	dataDir := t.TempDir()
	own := HudOutDir(dataDir)
	shared := filepath.Dir(own)
	if filepath.Base(shared) != "hud" || filepath.Base(own) != fmt.Sprintf("r%d-%d-%.8s", DecoderRevision, ReticleScreensVersion, himap.CuiLayoutSolverRevision) {
		t.Fatalf("written to %s", own)
	}
	if got := HudDir(dataDir); got != own {
		t.Fatalf("nothing built: read from %s", got)
	}
	writeSet(t, shared, 1, map[string]string{"index.json": "[]"})
	if got := HudDir(dataDir); got != shared {
		t.Fatalf("only the shared set: read from %s", got)
	}
	other := filepath.Join(shared, "r2-99-abcdef01")
	writeSet(t, other, 2, map[string]string{"index.json": "[]", DecoderStampFile: "2\n"})
	if got := HudDir(dataDir); got != other {
		t.Fatalf("a newer set beside the shared one: read from %s", got)
	}
	// Its own while it is being made: not whole yet, the other still draws.
	writeSet(t, own, 3, map[string]string{"index.json": "[]"})
	if got := HudDir(dataDir); got != other {
		t.Fatalf("a set still being made was read: %s", got)
	}
	if err := WriteDecoderStamp(own); err != nil {
		t.Fatal(err)
	}
	if got := HudDir(dataDir); got != own {
		t.Fatalf("its own whole set was not read: %s", got)
	}
	// The other build finishing later changes nothing here.
	writeSet(t, other, 3000, map[string]string{"index.json": "[]", DecoderStampFile: "2\n"})
	if got := HudDir(dataDir); got != own {
		t.Fatalf("another build's newer set was read: %s", got)
	}
}

// TestHudSharedSetStillReady: a whole set at this build's numbers in the folder all builds shared is not made again.
func TestHudSharedSetStillReady(t *testing.T) {
	dataDir := t.TempDir()
	files := map[string]string{"index.json": `[{"crop_w":1,"alt":"x"}]`, "pad-navpoint.json": `{"itemNames":{}}`, DecoderStampFile: fmt.Sprintf("%d\n", DecoderRevision),
		ReticleScreensName: fmt.Sprintf(`{"version":%d,"layout":{%q:{"solver":%q}}}`, ReticleScreensVersion, weaponCornerKey, himap.CuiLayoutSolverRevision)}
	for _, name := range hudSetFiles {
		if _, ok := files[name]; !ok {
			files[name] = ""
		}
	}
	for stem := range hudAltSources {
		files[hudAltFile(stem)] = ""
	}
	shared := filepath.Dir(HudOutDir(dataDir))
	writeSet(t, shared, 1, files)
	if !HudSetReady(dataDir) {
		t.Fatal("a whole shared set at this build's numbers is made again")
	}
	files[ReticleScreensName] = fmt.Sprintf(`{"version":%d,"layout":{%q:{"solver":%q}}}`, ReticleScreensVersion+3, weaponCornerKey, himap.CuiLayoutSolverRevision)
	writeSet(t, shared, 2, files)
	if HudSetReady(dataDir) {
		t.Fatal("another build's set reads ready")
	}
	files[ReticleScreensName] = fmt.Sprintf(`{"version":%d,"layout":{%q:{"solver":%q}}}`, ReticleScreensVersion, weaponCornerKey, himap.CuiLayoutSolverRevision)
	writeSet(t, HudOutDir(dataDir), 3, files)
	if !HudSetReady(dataDir) {
		t.Fatal("its own set beside another build's is not ready")
	}
}
