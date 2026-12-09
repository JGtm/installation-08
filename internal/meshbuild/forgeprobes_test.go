// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshbuild

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestForgeProbesPaths(t *testing.T) {
	d := filepath.Join("store", "variants")
	if got, want := forgeProbesPaths(filepath.Join(d, "4a5e5612.mvar")), []string{filepath.Join(d, "4a5e5612.lightprobes.blob")}; !slices.Equal(got, want) {
		t.Fatalf("keyed variant: %v, want %v", got, want)
	}
	a := filepath.Join("asset", "4a5e5612")
	want := []string{filepath.Join(a, "Map.lightprobes.blob"), filepath.Join(a, "lightprobes.blob")}
	if got := forgeProbesPaths(filepath.Join(a, "Map.mvar")); !slices.Equal(got, want) {
		t.Fatalf("asset folder: %v, want %v", got, want)
	}
}

// TestForgeProbesFallback: no probes file, or an undecodable one, leaves the canvas's probes.
func TestForgeProbesFallback(t *testing.T) {
	ctx := context.Background()
	d := t.TempDir()
	mvar := filepath.Join(d, "k.mvar")
	if s := forgeProbes(ctx, "k", mvar); s != nil {
		t.Fatalf("no probes file: %v", s)
	}
	if err := os.WriteFile(filepath.Join(d, "k.lightprobes.blob"), []byte("not a blob"), 0o644); err != nil {
		t.Fatal(err)
	}
	if s := forgeProbes(ctx, "k", mvar); s != nil {
		t.Fatalf("garbage probes file: %v", s)
	}
}
