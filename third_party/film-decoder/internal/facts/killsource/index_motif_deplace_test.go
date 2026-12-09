package killsource

// index_motif_deplace_test.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): witness of
// index_motif_deplace.go. Mutation that must turn it red: accept an index that comes back
// (drop the `vus[suite[i]]` test), or keep the first index instead of the last.

import "testing"

func TestUnDeplacementGardeLIndexFinal(t *testing.T) {
	for _, cas := range []struct {
		nom   string
		suite []int
		final int
		ok    bool
	}{
		// ef9b4d99, AnticWolf535240: 26 in chunk 3, 4 in chunks 4 to 6, 28 to the end.
		{"two moves, one run each", []int{26, 4, 4, 4, 28, 28, 28}, 28, true},
		// ef9b4d99, THE NEW ANDOBAS: 4 in chunk 3, 27 to the end.
		{"one move", []int{4, 27, 27, 27}, 27, true},
		{"one index", []int{9, 9}, 9, true},
		{"an index that comes back is a disagreement", []int{4, 27, 4}, 0, false},
		{"no reading", nil, 0, false},
	} {
		t.Run(cas.nom, func(t *testing.T) {
			final, ok := indexFinalDUnDeplacement(cas.suite)
			if ok != cas.ok || (ok && final != cas.final) {
				t.Errorf("indexFinalDUnDeplacement(%v) = %d, %v; want %d, %v", cas.suite, final, ok, cas.final, cas.ok)
			}
		})
	}
}
