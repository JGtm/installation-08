// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-29.
package himap

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// dsTree builds a temp deploy tree with the named empty files, creating their directories.
func dsTree(t *testing.T, root string, fichiers ...string) {
	t.Helper()
	for _, f := range fichiers {
		if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(f, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// TestJumeauDs — jumeauDs maps a `pc` module to its `ds` sibling when it exists, and reports
// false for a path outside `pc` and for a `pc` module with no `ds` sibling.
func TestJumeauDs(t *testing.T) {
	root := t.TempDir()
	modulePC := filepath.Join(root, "pc", "levels", "m", "m.module")
	moduleDS := filepath.Join(root, "ds", "levels", "m", "m.module")
	soloPC := filepath.Join(root, "pc", "solo", "solo.module")
	dsTree(t, root, modulePC, moduleDS, soloPC)

	// the sibling resolves to the `ds` path
	if got, ok := jumeauDs(root, modulePC); !ok || got != moduleDS {
		t.Errorf("jumeauDs(pc module) = %q, %v; want %q, true", got, ok, moduleDS)
	}
	// a path outside `pc` has no sibling
	if _, ok := jumeauDs(root, filepath.Join(root, "any", "x", "x.module")); ok {
		t.Error("jumeauDs(path outside pc) = ok, want false")
	}
	// a `pc` module with no `ds` sibling
	if _, ok := jumeauDs(root, soloPC); ok {
		t.Error("jumeauDs(missing sibling) = ok, want false")
	}
}

// TestGeometrySearchPathDs — GeometrySearchPath appends the `ds` sibling of the map module and
// of each globals module after every existing entry, each only when the `ds` file exists; a
// `moduleCarte` not under `deployRoot\pc` has no sibling.
func TestGeometrySearchPathDs(t *testing.T) {
	root := t.TempDir()
	mPC := filepath.Join(root, "pc", "levels", "m", "m.module")
	mDS := filepath.Join(root, "ds", "levels", "m", "m.module")
	aPC := filepath.Join(root, "pc", "globals", "a.module")
	bPC := filepath.Join(root, "pc", "globals", "b.module")
	bDS := filepath.Join(root, "ds", "globals", "b.module")
	dsTree(t, root, mPC, mDS, aPC, bPC, bDS) // no ds/globals/a.module

	got, err := GeometrySearchPath(root, mPC)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		mPC,
		aPC,
		bPC,
		mDS,
		bDS,
	}
	if len(got) != len(want) {
		t.Fatalf("GeometrySearchPath = %d entries %v, want %d %v", len(got), got, len(want), want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("entry %d = %q, want %q", i, got[i], want[i])
		}
	}

	// a moduleCarte not under deployRoot\pc has no `ds` sibling appended
	solo := filepath.Join(root, "elsewhere", "solo.module")
	dsTree(t, root, solo)
	got, err = GeometrySearchPath(root, solo)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range got {
		if filepath.Dir(p) == filepath.Join(root, "ds", "elsewhere") {
			t.Errorf("moduleCarte outside pc: unexpected ds sibling %q in %v", p, got)
		}
	}
}

// sousDs dit si un chemin est dans l'arbre `ds` du deploiement.
func sousDs(root, p string) bool {
	arbreDs := filepath.Join(root, "ds") + string(filepath.Separator)
	return strings.HasPrefix(p, arbreDs)
}

// TestGeometrySearchPathMondeDsLast — GeometrySearchPathMonde places every `ds` sibling after
// every non-`ds` entry (map module, globals, the Forge geometry module, the `any` material
// modules), so a `ds` stub can never win a first-wins lookup. CheminsMateriaux only walks
// `any\globals` and opens no module, so the exported function runs on the temp tree with an
// empty `any\globals` directory.
func TestGeometrySearchPathMondeDsLast(t *testing.T) {
	root := t.TempDir()
	mPC := filepath.Join(root, "pc", "levels", "m", "m.module")
	mDS := filepath.Join(root, "ds", "levels", "m", "m.module")
	aPC := filepath.Join(root, "pc", "globals", "a.module")
	bPC := filepath.Join(root, "pc", "globals", "b.module")
	bDS := filepath.Join(root, "ds", "globals", "b.module")
	forgePC := filepath.Join(root, "pc", "globals", "forge", "forge_objects-rtx-new.module")
	dsTree(t, root, mPC, mDS, aPC, bPC, bDS, forgePC) // no ds/globals/a.module
	if err := os.MkdirAll(filepath.Join(root, "any", "globals"), 0o755); err != nil {
		t.Fatal(err)
	}

	got, err := GeometrySearchPathMonde(root, mPC)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		mPC,
		aPC,
		bPC,
		forgePC,
		mDS,
		bDS,
	}
	if len(got) != len(want) {
		t.Fatalf("GeometrySearchPathMonde = %d entries %v, want %d %v", len(got), got, len(want), want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("entry %d = %q, want %q", i, got[i], want[i])
		}
	}
	// every `ds` path comes after every non-`ds` path
	dernierNonDs, premierDs := -1, len(got)
	for i, p := range got {
		if sousDs(root, p) {
			if i < premierDs {
				premierDs = i
			}
		} else if i > dernierNonDs {
			dernierNonDs = i
		}
	}
	if premierDs <= dernierNonDs {
		t.Errorf("a ds path at %d does not come after every non-ds path (last at %d): %v", premierDs, dernierNonDs, got)
	}
}

// TestDsEnDernier: paths under the deploy's ds tree move to the end, each half keeping its order.
func TestDsEnDernier(t *testing.T) {
	root := filepath.Join("r", "deploy")
	pc := filepath.Join(root, "pc", "a.module")
	ds1 := filepath.Join(root, "ds", "a.module")
	ds2 := filepath.Join(root, "ds", "g", "b.module")
	any := filepath.Join(root, "any", "a.module")
	carte := filepath.Join(root, "pc", "levels", "dsmap", "c.module")
	got := dsEnDernier(root, []string{pc, ds1, ds2, any, carte})
	want := []string{pc, any, carte, ds1, ds2}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("dsEnDernier = %v, want %v", got, want)
	}
}
