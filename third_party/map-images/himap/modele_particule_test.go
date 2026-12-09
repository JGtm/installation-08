// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"reflect"
	"testing"
)

// TestTrianglesSansIndices: a list takes three vertices a face; a strip (type 5, or 0) one face per
// vertex after the first two, every other one wound back, its restarts dropped.
func TestTrianglesSansIndices(t *testing.T) {
	never := func(i, j int) bool { return false }
	if got := trianglesSansIndices(3, 7, never); !reflect.DeepEqual(got, [][3]int{{0, 1, 2}, {3, 4, 5}}) {
		t.Errorf("list: %v", got)
	}
	want := [][3]int{{0, 1, 2}, {1, 3, 2}, {2, 3, 4}}
	for _, typ := range []byte{5, 0} {
		if got := trianglesSansIndices(typ, 5, never); !reflect.DeepEqual(got, want) {
			t.Errorf("strip %d: %v", typ, got)
		}
	}
	// Vertices 2 and 3 at one position (a restart): faces 1 and 2 hold both and are dropped; face 3
	// (odd) is wound back, face 4 (even) is not.
	pos := []int{0, 1, 2, 2, 4, 5, 6}
	same := func(i, j int) bool { return pos[i] == pos[j] }
	if got := trianglesSansIndices(5, 7, same); !reflect.DeepEqual(got, [][3]int{{0, 1, 2}, {3, 5, 4}, {4, 5, 6}}) {
		t.Errorf("strip with a restart: %v", got)
	}
}
