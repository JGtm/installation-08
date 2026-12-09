package grammar

// fil_des_kills.go — LE FIL DES KILLS DE KILLSOURCE : les evenements du chunk de temps forts qui
// porte le plus de kills (lot 2.7.c1 de la representation intermediaire : la lecture descend de
// `facts/killsource/feed.go`, a l identique).
//
// Le chunk se reconnait a son CONTENU, sans borne de numero : un BTB porte ses temps forts au chunk
// 62. C est l une des deux regles du depot ; la cuisson designe ce chunk par le type de son
// manifeste ([ScanDeaths]).

import (
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/highlightevent"
	"github.com/JGtm/halo-infinite-film-decoder/internal/source"
)

// FilDesKills rend les evenements du chunk de `f` qui porte le plus de kills, lus sous la version
// majeure `version` du film ([ParseHighlightEvents]) ; nil quand aucun chunk n en porte. Un chunk qui
// ne se lit pas comme des temps forts (un chunk de replication) est ecarte : ce n est pas une
// erreur.
func FilDesKills(f *source.Film, version int) []highlightevent.HighlightEvent {
	var meilleurs []highlightevent.HighlightEvent
	plus := 0
	for pos := range f.NumChunks() {
		evs, err := highlightsOfChunk(f, pos, version)
		if err != nil {
			continue
		}
		if n := compterLesKills(evs); n > plus {
			plus, meilleurs = n, evs
		}
	}
	return slices.Clone(meilleurs) // LOCAL-CHANGE (infinite-theater-3d): the cache keeps its own
}

// LOCAL-CHANGE (infinite-theater-3d): ParseHighlightEvents of one chunk, kept per chunk content
// and version (source.ChunkCache): the live follower's rebuilds parse each closed chunk once.
type highlightsKey struct {
	chunk   source.ChunkKey
	version int
}

type highlightsRead struct {
	evs []highlightevent.HighlightEvent
	err error
}

var highlightsCache = source.NewChunkCache[highlightsKey, highlightsRead](1024)

func highlightsOfChunk(f *source.Film, pos, version int) ([]highlightevent.HighlightEvent, error) {
	key := highlightsKey{chunk: f.ChunkKey(pos), version: version}
	if key.chunk == (source.ChunkKey{}) {
		return ParseHighlightEvents(f.Chunk(pos), version)
	}
	if r, ok := highlightsCache.Get(key); ok {
		return r.evs, r.err
	}
	evs, err := ParseHighlightEvents(f.Chunk(pos), version)
	highlightsCache.Put(key, highlightsRead{evs: evs, err: err})
	return evs, err
}

// compterLesKills rend le nombre d evenements `kill` de `evs`.
func compterLesKills(evs []highlightevent.HighlightEvent) int {
	n := 0
	for _, e := range evs {
		if e.EventType == highlightevent.EventTypeKill {
			n++
		}
	}
	return n
}
