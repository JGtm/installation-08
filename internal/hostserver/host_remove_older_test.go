// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"context"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/buildlock"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// An older revision's mesh is another server's current one: it goes only under its own lock, and
// stays while that lock is held. The rest of the map goes.
func TestRemoveMapLeavesAnOlderMeshWhoseLockIsHeld(t *testing.T) {
	x, root := storeHost(t)
	register(t, root, storeMatchA, himap.CanevasSpace, "mvar-a")
	meta, err := root.MatchMeta(storeMatchA)
	if err != nil {
		t.Fatal(err)
	}
	key, old := meshKeyOf(meta), olderMeshKeys(meta)[0]
	mesh := func(k string) string {
		p, err := root.MeshPath(k, meshjobs.QualityStandard)
		if err != nil {
			t.Fatal(err)
		}
		writeBytes(t, p, 10)
		return p
	}
	current, older := mesh(key), mesh(old)
	release, _, err := buildlock.Acquire(context.Background(), buildLocksDir(root), meshjobs.JobKey(old, meshjobs.QualityStandard))
	if err != nil {
		t.Fatal(err)
	}
	freed, err := x.RemoveMap(key)
	release()
	if err != nil || freed != 10 {
		t.Fatalf("RemoveMap = %d, %v, want the current mesh's 10 bytes", freed, err)
	}
	if exists(current) || !exists(older) {
		t.Fatalf("current mesh left: %v; older mesh under a held lock left: %v", exists(current), exists(older))
	}
	if freed, err := x.RemoveMap(key); err != nil || freed != 10 || exists(older) {
		t.Fatalf("RemoveMap once the lock is free = %d, %v, older left: %v", freed, err, exists(older))
	}
}
