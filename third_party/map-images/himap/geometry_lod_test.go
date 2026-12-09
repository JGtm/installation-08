// LOCAL-CHANGE (infinite-theater-3d, onyx): choisitLOD, the level of detail a map mesh is built at.
package himap

import "testing"

// TestChoisitLOD: the finest LOD under the cap, else the finest of all (Live Fire's main structure
// has none under 40k), each by its triangle count whatever its place in the list; an unreadable
// LOD is never picked.
func TestChoisitLOD(t *testing.T) {
	for _, c := range []struct {
		nom       string
		triangles []int // -1: unreadable
		plafond   int
		attendu   int
		attenduOK bool
	}{
		{"finest under the cap", []int{50000, 30000, 12000}, 40000, 1, true},
		{"unordered list", []int{12000, 39000, 50000}, 40000, 1, true},
		{"none fits: the finest", []int{60165, 64643, 62531}, 40000, 1, true},
		{"unreadable finest skipped", []int{-1, 64643, 62531}, 40000, 1, true},
		{"none fits, finest unreadable", []int{70000, -1}, 40000, 0, true},
		{"nothing readable", []int{-1, -1}, 40000, 0, false},
	} {
		lods := make([]lodEntry, len(c.triangles))
		for i := range lods {
			lods[i].rang = i
		}
		l, ok := choisitLOD(lods, func(l lodEntry) (int, bool) {
			n := c.triangles[l.rang]
			return n, n >= 0
		}, c.plafond)
		if ok != c.attenduOK || (ok && l.rang != c.attendu) {
			t.Errorf("%s: got LOD %d (%v), want %d (%v)", c.nom, l.rang, ok, c.attendu, c.attenduOK)
		}
	}
}
