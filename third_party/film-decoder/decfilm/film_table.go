package decfilm

// film_table.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): the film's player table
// (`chunk_00`), each seat with its xuid and gamertag, exposed so that Installation 08 names the xuid
// of a killer who never died (the death feed does not carry him). Kept out of decfilm.go, which sits
// at the repository's 500-line cap (internal/depottest).

import "github.com/JGtm/halo-infinite-film-decoder/internal/grammar"

// FilmPlayerTable is the grammar's reading of the film's player table.
type FilmPlayerTable = grammar.FilmPlayerTable

// ScanFilmPlayerTable reads the film's player table.
func ScanFilmPlayerTable(film *Film) (FilmPlayerTable, error) {
	return grammar.ScanFilmPlayerTable(film)
}
