// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
)

// The texture encode cache is told apart inside Other, and belongs to no map and no match: a
// removal leaves it.
func TestUsageAndRemovalsWithTheEncodeCache(t *testing.T) {
	x, root := storeHost(t)
	entry := filepath.Join(texcompress.EncodeCacheDir(root.Dir()), "ab", "cd.bin")
	writeBytes(t, entry, 600)
	writeBytes(t, filepath.Join(root.Dir(), "cache", "other.json"), 4)
	writeBytes(t, filepath.Join(root.Dir(), "maps", "moda.glb"), 100)
	register(t, root, storeMatchA, "moda", "mvar-a")
	writeBytes(t, sharedOf(root, storeMatchA, meshjobs.QualityStandard), 400)

	u, err := x.Usage()
	if err != nil {
		t.Fatal(err)
	}
	if u.EncodeCache != 600 || u.Other < 604 {
		t.Errorf("encode cache %d, other %d, want 600 and at least 604", u.EncodeCache, u.Other)
	}
	if len(u.Maps) != 1 || u.Maps[0].MapBytes != 100 {
		t.Errorf("maps = %+v", u.Maps)
	}
	if _, err := x.RemoveMap("moda"); err != nil {
		t.Fatal(err)
	}
	if _, err := x.RemoveMatch(storeMatchA); err != nil {
		t.Fatal(err)
	}
	if !exists(entry) {
		t.Error("a removal took an encode cache entry")
	}
}
