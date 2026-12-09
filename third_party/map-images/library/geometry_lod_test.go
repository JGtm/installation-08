// LOCAL-CHANGE (infinite-theater-3d, onyx): pickLOD, the level of detail an object mesh is built at.
package library

import "testing"

// TestPickLOD: the finest LOD under the cap, else the finest of all, each by its triangle count
// whatever its place in the list; an unreadable LOD is never picked.
func TestPickLOD(t *testing.T) {
	for _, c := range []struct {
		name      string
		triangles []int // -1: unreadable
		limit     int
		want      int
		wantOK    bool
	}{
		{"finest under the cap", []int{50000, 30000, 12000}, 40000, 1, true},
		{"unordered list", []int{12000, 39000, 50000}, 40000, 1, true},
		{"none fits: the finest, not the last", []int{60165, 64643, 62531}, 40000, 1, true},
		{"unreadable finest skipped", []int{-1, 64643, 62531}, 40000, 1, true},
		{"none fits, last unreadable", []int{70000, -1}, 40000, 0, true},
		{"nothing readable", []int{-1, -1}, 40000, 0, false},
	} {
		lods := make([]lodEntry, len(c.triangles))
		for i := range lods {
			lods[i].index = i
		}
		l, ok := pickLOD(lods, func(l lodEntry) (int, bool) {
			n := c.triangles[l.index]
			return n, n >= 0
		}, c.limit)
		if ok != c.wantOK || (ok && l.index != c.want) {
			t.Errorf("%s: got LOD %d (%v), want %d (%v)", c.name, l.index, ok, c.want, c.wantOK)
		}
	}
}
