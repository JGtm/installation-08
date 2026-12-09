package killsource

// source_autre_test.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): witnesses for
// time 3b (hybrid_autre.go) and the self-source test at the feed line's packet (match_paquet.go).
//
// Mutations that must turn them red: drop `parLaFenetre` from the guard of [pass.runOtherSource]
// (the window case publishes), drop the `||` branch of [pass.runSelfSource] (the plasma grenade
// line stays unpublished), or give [decodeCtx.selfSourceAuPaquet] to the window case.

import "testing"

// passeAutreSource replays the times of the pass on one feed line, without a film: K credited by
// the feed, V the victim, T a third player.
func passeAutreSource(t *testing.T, walk []candidate, pairs []feedEvent) *pass {
	t.Helper()
	kf := &killFeed{names: []string{"K", "V", "T"}, xuidDe: map[string]uint64{}, pairs: pairs}
	r := buildRoster(kf, botMeta{}, true, FilmTable{}, indexParMotif{})
	r.perm = []int{0, 1, 2}
	c := &decodeCtx{roster: r, feed: kf, opts: DefaultOptions()}
	p := &pass{ctx: c, byTime: map[int]Kill{}, botUsed: map[[3]int]bool{}, fantomes: map[int]bool{}}
	p.population(walk, nil, 0)
	p.runStrong()
	p.runSelfSource()
	p.runBots()
	p.runBotKillers()
	p.runOtherSource()
	return p
}

// ligneDuFeed : the feed line `K -> V` at 1000 ms, written in packet (1, 5).
func ligneDuFeed() []feedEvent {
	return []feedEvent{{timeMS: 1000, killer: "K", victim: "V", paquet: paquetID{chunk: 1, pidx: 5, ok: true}}}
}

func TestSourceAutreJoueur_PublieeAuPaquetDeLaLigne(t *testing.T) {
	frag := candidate{chunk: 1, pidx: 5, bit: 10, ms: 1000, victim: 1, killer: 2, tag: 0xda3b5ba4}
	p := passeAutreSource(t, []candidate{frag}, ligneDuFeed())
	k, ok := p.byTime[1000]
	if !ok {
		t.Fatal("the feed line whose dead-state names a third player as the source is not published")
	}
	if k.Read.Origin != OriginOtherSource || !k.Diverges || k.Feed.Killer != "K" || k.Victim != "V" {
		t.Errorf("line = origin %q diverges %v killer %q victim %q, want %q true K V",
			k.Read.Origin, k.Diverges, k.Feed.Killer, k.Victim, OriginOtherSource)
	}
	if k.Source.Tag != 0xda3b5ba4 {
		t.Errorf("source tag = %08x, want the dead-state's da3b5ba4", k.Source.Tag)
	}
	if p.otherStats.Published != 1 {
		t.Errorf("OtherSource.Published = %d, want 1", p.otherStats.Published)
	}
}

func TestSourceAutreJoueur_LaFenetreSeuleNePubliePas(t *testing.T) {
	frag := candidate{chunk: 1, pidx: 6, bit: 10, ms: 1100, victim: 1, killer: 2, tag: 0xda3b5ba4}
	p := passeAutreSource(t, []candidate{frag}, ligneDuFeed())
	if k, ok := p.byTime[1000]; ok {
		t.Errorf("a dead-state paired by the window alone published %+v", k)
	}
}

func TestSourceAutreJoueur_LeCoupleExactGardeLaPriorite(t *testing.T) {
	exact := candidate{chunk: 1, pidx: 5, bit: 10, ms: 1000, victim: 1, killer: 0, tag: 0xf3c1f9a8}
	tiers := candidate{chunk: 1, pidx: 5, bit: 40, ms: 1000, victim: 1, killer: 2, tag: 0xda3b5ba4}
	p := passeAutreSource(t, []candidate{exact, tiers}, ligneDuFeed())
	if k := p.byTime[1000]; k.Read.Origin != OriginCredit || k.Source.Tag != 0xf3c1f9a8 {
		t.Errorf("line = origin %q tag %08x, want the exact pair (%q, f3c1f9a8)", k.Read.Origin, k.Source.Tag, OriginCredit)
	}
	if p.otherStats.Published != 0 {
		t.Errorf("OtherSource.Published = %d on an instant the exact pair covered", p.otherStats.Published)
	}
}

func TestSourceDeLaVictime_TagFaibleCatalogueAuPaquet(t *testing.T) {
	if !isCatalogued(0x0000d627) {
		t.Fatal("witness without value: 0000d627 (attached plasma grenade) is not in the damage catalogue")
	}
	for _, cas := range []struct {
		nom     string
		cd      candidate
		publiee bool
	}{
		{"at the feed line's packet", candidate{chunk: 1, pidx: 5, bit: 10, ms: 1000, victim: 1, killer: 1, tag: 0x0000d627}, true},
		{"by the window only", candidate{chunk: 1, pidx: 7, bit: 10, ms: 1200, victim: 1, killer: 1, tag: 0x0000d627}, false},
	} {
		t.Run(cas.nom, func(t *testing.T) {
			p := passeAutreSource(t, []candidate{cas.cd}, ligneDuFeed())
			k, ok := p.byTime[1000]
			if ok != cas.publiee {
				t.Fatalf("published = %v, want %v", ok, cas.publiee)
			}
			if ok && (k.Read.Origin != OriginSelfSource || !k.Diverges) {
				t.Errorf("line = origin %q diverges %v, want %q true", k.Read.Origin, k.Diverges, OriginSelfSource)
			}
		})
	}
}
