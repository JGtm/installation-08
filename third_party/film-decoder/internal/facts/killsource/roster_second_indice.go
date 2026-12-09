package killsource

// roster_second_indice.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): a player the
// film's table seats at one index and the replication writes at another.
//
// WHAT THE FILM SAYS, MEASURED ON `27de812c` (8 humans, table seats 0..7). The table of `chunk_00`
// seats `Mikeyy AB` at index 2. The XUID motif reads his XUID at index 8 in every replication chunk
// that carries it (0 disagreements on the film). No dead-state of the film names index 2 (the
// kill-feed control counts it `Silent`), and the 16 kill-feed lines that involve him (13 deaths, 3
// kills) each have a catalogued dead-state at multiplicity 1, 0 to 3 ms from the feed line, with the
// feed's other player at the other end and index 8 at his end. Before this change the motif reading
// was refused as a duplicate name (`MotifDuplicate`), index 8 stayed outside the roster's bound
// (nPlay 8), and all 16 lines went unpublished. The film writes the index the game gives a player
// who joins again; the table keeps the seat he opened the match with.
//
// THE RULE. A unanimous motif reading (the film-wide refusal on any disagreement still applies
// first, [indexParMotif.refuserSiElleSeContredit]) that names a player the TABLE already seats,
// at an index nothing else holds, gives that player this second index. The table seat is kept:
// the table is not corrected, and the two readings no longer contradict each other once both
// indices carry the same name. Only a table seat qualifies; a bot's successor or another motif pin
// stays a refused duplicate, as before.

// copierLesXUID : a copy of the kill feed's gamertag -> XUID map for [Result.FeedXUIDs]
// (LOCAL-CHANGE, nit-reticles), so a consumer cannot write into the decode's own map.
func copierLesXUID(m map[string]uint64) map[string]uint64 {
	out := make(map[string]uint64, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// epinglerUnSecondIndice gives `idx` to the player at name position `pos` when that player holds a
// seat read from the film's table. It reports whether it did.
func (r *roster) epinglerUnSecondIndice(idx, pos int) bool {
	if _, pris := r.pin[idx]; pris || idx < 0 || idx >= 32 {
		return false
	}
	assis := false
	for i, p := range r.pin {
		if p == pos && r.seatPin[i] {
			assis = true
			break
		}
	}
	if !assis {
		return false
	}
	r.pin[idx] = pos
	r.motifPin[idx] = true
	r.table.MotifSecondIndex++
	if idx+1 > r.nPlay {
		r.nPlay = idx + 1
	}
	return true
}
