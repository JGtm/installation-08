package killsource

// index_motif_deplace.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): a player the
// replication moves from one index to another during the film is a MOVE, not a misreading.
//
// WHAT THE FILM SAYS, MEASURED ON `ef9b4d99` (Big Team, 21 table seats, 4 bots, 6 joiners). The motif
// of each XUID, read chunk by chunk (35 chunks), gives one index for 24 of the 26 named XUIDs. The
// other two change index ONCE OR TWICE and never come back: `THE NEW ANDOBAS` reads 4 in chunk 3, then
// 27 from chunk 4 to the end; `AnticWolf535240` reads 26 in chunk 3, 4 in chunks 4 to 6, then 28 from
// chunk 7 to the end. Index 4 is the seat of `D0n VReNgEn4`, read in chunks 1 and 2 only and named by
// no kill-feed line: the game reused the seat of a player who left. No chunk reads two XUIDs at the
// same index. Both players' first kill-feed lines come after their last move (117 s and 233 s).
// [indexParMotif.refuserSiElleSeContredit] counted the two as disagreements and dropped EVERY motif
// reading of the film, which left one free index for six joiners' names: the bijection margin fell to
// 0 and the 181 kills of the match were not publishable line by line.
//
// THE RULE. A XUID read at several indices whose readings, in chunk order, form ONE contiguous run per
// index (the index never returns after it changed) has moved: it keeps the index of its LAST run, the
// one it holds at the end of the film, and the move is counted (`deplaces`) instead of a disagreement.
// A XUID whose readings interleave (A, B, A) is still a disagreement, and the film-wide refusal still
// applies to it, as does the collision rule of [indexParMotif.retenir] (a349fea8: every XUID at 0).

import (
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/weaponv3"
)

// garderLIndexFinalDesDeplaces rewrites, in `vus`, each moved XUID's readings to its final index
// alone. It reports how many XUIDs moved.
func garderLIndexFinalDesDeplaces(f *film, vus map[uint64]map[int]int) int {
	var plusieurs []uint64
	for x, par := range vus {
		if len(par) > 1 {
			plusieurs = append(plusieurs, x)
		}
	}
	if len(plusieurs) == 0 {
		return 0
	}
	suites := lecturesParChunk(f, plusieurs)
	deplaces := 0
	for _, x := range plusieurs {
		final, ok := indexFinalDUnDeplacement(suites[x])
		if !ok {
			continue
		}
		vus[x] = map[int]int{final: vus[x][final]}
		deplaces++
	}
	return deplaces
}

// lecturesParChunk : the index each replication chunk gives each XUID, in chunk order — the same
// chunks and the same resolver as [grammar.LecturesDuMotifDesXUID] (the first and last chunks are
// left out there and here).
func lecturesParChunk(f *film, xuids []uint64) map[uint64][]int {
	out := make(map[uint64][]int, len(xuids))
	nums := grammar.FilmChunkNumbers(f.src)
	if len(nums) < 2 {
		return out
	}
	for _, n := range nums[:len(nums)-1] {
		raw, _, ok := grammar.FilmChunkAt(f.src, n)
		if !ok {
			continue
		}
		got := weaponv3.ResolveXuidToPI(xuids, raw)
		for _, x := range xuids {
			if pi, ok := got[x]; ok {
				out[x] = append(out[x], pi)
			}
		}
	}
	return out
}

// indexFinalDUnDeplacement : the last index of a reading sequence whose indices each form one
// contiguous run. False when an index comes back after another one (interleaved readings).
func indexFinalDUnDeplacement(suite []int) (int, bool) {
	if len(suite) == 0 {
		return 0, false
	}
	vus := map[int]bool{suite[0]: true}
	for i := 1; i < len(suite); i++ {
		if suite[i] == suite[i-1] {
			continue
		}
		if vus[suite[i]] {
			return 0, false
		}
		vus[suite[i]] = true
	}
	return suite[len(suite)-1], true
}
