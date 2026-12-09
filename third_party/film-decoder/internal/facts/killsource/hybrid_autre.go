package killsource

// hybrid_autre.go — LOCAL-CHANGE (Installation 08, nit-reticles, 2026-12-01): deaths whose source
// belongs to ANOTHER player than the one the kill-feed credits.
//
// WHAT THE FILMS SAY. On 21 films of the 2026-12-01 store, 23 kill-feed lines were never published
// although the film writes the victim's death at the feed line's OWN packet (packet identity, not
// the 2.5 s window): the dead-state names the right victim, a catalogued damage tag at multiplicity
// 1, and a killer index that is NOT the feed's killer. In all 23 the dead-state's killer is a
// TEAMMATE of the victim (teams read from the match ledger): a teammate's frag grenade (11), Bandit
// (5), plasma grenade (3), rocket (2), Stalker Rifle (1), collision (1), and the feed credits the
// enemy instead. The
// strong criterion (exact pair) cannot match them, and the self-source time (time 3) only takes
// `victim == killer`. It is the same split of the two truths as time 3, one step wider: the feed
// keeps its credit, the dead-state gives the source, and `Diverges` says they differ.
//
// THE GUARD IS THE PACKET. This time takes only a dead-state found at the packet the kill-feed
// line itself carries; a line paired only by the window stays unpublished. It runs after the bot
// times, on instants nothing else published, and a dead-state that pairs EXACTLY with some feed
// line is never taken here (that line is its owner).

// OriginOtherSource : the source belongs to a player other than the one the feed credits (the
// dead-state names a third player as killer). Paired on the VICTIME at the feed line's packet.
const OriginOtherSource Origin = "source-autre-joueur"

// runOtherSource : time 3b, see the file header.
func (p *pass) runOtherSource() {
	for _, cd := range p.all {
		if cd.victim == cd.killer || p.ctx.isBotSide(cd.candidate) {
			continue
		}
		e, parLaFenetre := p.ctx.matchVictim(cd.candidate)
		if e == nil || parLaFenetre {
			continue
		}
		if _, seen := p.byTime[e.timeMS]; seen {
			continue
		}
		if multOf(p.mult, cd.candidate) >= p.ctx.opts.MultiplicityMax {
			continue
		}
		vic, kil := p.ctx.roster.nameOfA(cd.victim, cd.ms), p.ctx.roster.nameOfA(cd.killer, cd.ms)
		if estNomDeRemplissage(vic) || estNomDeRemplissage(kil) || kil == e.killer {
			continue
		}
		if ex, _ := p.ctx.matchExact(cd.candidate); ex != nil {
			continue
		}
		p.otherStats.Population++
		p.otherStats.Matched++
		p.otherStats.Published++
		p.noterLigne(e.timeMS, false, &p.appar.Fenetre)
		p.byTime[e.timeMS] = p.ctx.buildKill(killDraft{timeMS: e.timeMS, victim: e.victim,
			killer: e.killer, inFeed: true, origin: OriginOtherSource, diverges: true}, cd)
	}
}
