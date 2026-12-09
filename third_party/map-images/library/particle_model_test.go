// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
package library

import (
	"reflect"
	"testing"
)

// TestParticleFaces: a list takes three vertices a face; a strip (type 5, or 0) one face per vertex
// after the first two, every other one wound back, its restarts dropped.
func TestParticleFaces(t *testing.T) {
	never := func(i, j int) bool { return false }
	if got := particleFaces(3, 7, never); !reflect.DeepEqual(got, [][3]int{{0, 1, 2}, {3, 4, 5}}) {
		t.Errorf("list: %v", got)
	}
	for _, typ := range []byte{5, 0} {
		if got := particleFaces(typ, 5, never); !reflect.DeepEqual(got, [][3]int{{0, 1, 2}, {1, 3, 2}, {2, 3, 4}}) {
			t.Errorf("strip %d: %v", typ, got)
		}
	}
	pos := []int{0, 1, 2, 2, 4, 5, 6}
	same := func(i, j int) bool { return pos[i] == pos[j] }
	if got := particleFaces(5, 7, same); !reflect.DeepEqual(got, [][3]int{{0, 1, 2}, {3, 5, 4}, {4, 5, 6}}) {
		t.Errorf("strip with a restart: %v", got)
	}
}
