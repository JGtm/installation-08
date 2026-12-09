// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package main

import (
	"context"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// TestMeshJobBuildKeepsTheQuality: a High job key reaches the map and variant builders as High,
// and a standard key as standard. From 2026-11-21 the key lost its suffix before the quality was
// read, and every High map was built at the standard texture sizes into its .high file.
func TestMeshJobBuildKeepsTheQuality(t *testing.T) {
	root := newFakeStore(t)
	type call struct {
		module  string
		quality meshjobs.Quality
	}
	var calls []call
	oldMap, oldVariant := mapMeshBuild, variantBuild
	t.Cleanup(func() { mapMeshBuild, variantBuild = oldMap, oldVariant })
	mapMeshBuild = func(_ context.Context, _ *store.Root, key, _, _ string, q meshjobs.Quality) (meshjobs.BuildResult, error) {
		calls = append(calls, call{key, q})
		return meshjobs.BuildResult{}, nil
	}
	variantBuild = func(_ context.Context, _ *store.Root, id, _, _ string, q meshjobs.Quality) (meshjobs.BuildResult, error) {
		calls = append(calls, call{"variant:" + id, q})
		return meshjobs.BuildResult{}, nil
	}
	build := meshJobBuild(root, weapons.Catalog{}, meshJobDest(root))
	const id = "deb8c6b1-4886-4781-bf37-f328478a8880"
	for _, key := range []string{
		meshjobs.JobKey("sgh_interlock", meshjobs.QualityHigh),
		"sgh_interlock",
		variantJobKey(id, meshjobs.QualityHigh),
		variantJobKey(id, meshjobs.QualityStandard),
	} {
		if _, err := build(context.Background(), key, "", t.TempDir()+"/out.glb"); err != nil {
			t.Fatalf("%s: %v", key, err)
		}
	}
	want := []call{
		{"sgh_interlock", meshjobs.QualityHigh},
		{"sgh_interlock", meshjobs.QualityStandard},
		{"variant:" + id, meshjobs.QualityHigh},
		{"variant:" + id, meshjobs.QualityStandard},
	}
	if len(calls) != len(want) {
		t.Fatalf("calls = %v, want %v", calls, want)
	}
	for i := range want {
		if calls[i] != want[i] {
			t.Errorf("call %d = %v, want %v", i, calls[i], want[i])
		}
	}
}
