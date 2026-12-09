// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package replay

// LOCAL-CHANGE (infinite-theater-3d, onyx nit-shots): EVERY FIRE RECORD IS A SHOT.
//
// The shots layer is shown for tournament broadcast. Jordan, 2026-12-01: "THERE CAN BE ZERO RANDOM
// REQUIREMENTS FOR A SHOT TO REGISTER. NO WALKING SPEED OR POSITION OR ORIENTATION OR WHATEVER -
// NOTHING." A fire record names its shooter (index, unit), its weapon and its instant; it carries no
// position, and the film writes a biped's position only when it changes. Until this file, a record
// was published only when a position sample of the shooter fell within 120 ms of it (or, past that,
// when the samples on either side were equal), or when the vehicle gate placed it; every other
// record was dropped (`noSlot`, `ambiguous`, `outOfWindow`, `unpublished`, the vehicle gate's
// `noRide`, `ambiguous` and `unplaced`).
//
// THE TWO GATES KEEP THEIR ORDER, BECAUSE THE ORDER IS WHAT THE 120 MS WINDOW PROTECTED. A rider
// stops replicating his biped position: a shot with no biped sample near it may come from a
// vehicle, and placing it on the biped's path (interpolated between where he got in and where he got
// out) would be wrong when the vehicle gate can place it. So the foot gate places only what has a
// sample at the instant, the vehicle gate places the rides, and THIS FILL places everything left,
// from the best source that remains, and says which:
//
//	interp    between the shooter's two samples that bracket the shot, IN THE SAME LIFE (a life is
//	          bounded by what the film writes: a death, a body creation, a round end; lives.go).
//	          Never across a death or a respawn teleport.
//	held      the same, when the two samples are equal.
//	nearest   the shot is outside every life of the slot: the last sample of the life before it
//	          when that life did not end in a death, else the first sample of the life after it
//	          (the shooter spawned and fired before he first moved).
//	last      none of the shooter's slots can carry it: his last known position, from any life,
//	          at or before the shot (else his first one after it).
//	none      nothing places it: X, Y are 0, the shot keeps its instant, its weapon, its slot when
//	          the record names one, and its aim; the client draws nothing at 0, 0.
//
// AMBIGUITY IS A FLAG, NOT A DROP. Two slots of the shooter able to carry the shot (a bridge
// defect) gave `ambiguous` and no shot; the slot nearest in time now carries it, and
// `position.ambiguous` counts it. A shot whose slot has no published track is kept and counted under
// `position.noTrack`.

import (
	"cmp"
	"context"
	"log/slog"
	"slices"
	"sort"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// The position sources of a shot ([Shot.Pos], [ShotPositionCoverage]).
const (
	// SourceEchantillon: a sample of the shooter within [shotPosToleranceUS]. Published absent.
	SourceEchantillon = "sample"
	// SourceTenue: the samples bracketing the shot are equal ([slotTrack.posee]).
	SourceTenue = "held"
	// SourceInterpolee: interpolated between the bracketing samples of the same life.
	SourceInterpolee = "interp"
	// SourceVoisine: the nearest sample of the same life, the shot being outside its samples.
	SourceVoisine = "nearest"
	// SourceDerniere: the shooter's last known position, in another life.
	SourceDerniere = "last"
	// SourceAucune: no position at all.
	SourceAucune = "none"
)

// sourcePubliee rend la forme publiee d une source : absente pour l echantillon, le cas nominal (la
// forme du document ne change pas pour un tir pose comme avant).
func sourcePubliee(source string) string {
	if source == SourceEchantillon {
		return ""
	}
	return source
}

// ShotPositionCoverage says where the position of each published shot comes from. The sources sum
// to `available`: every fire record is a shot. Ambiguous and NoTrack are flags on top.
type ShotPositionCoverage struct {
	Sample       int `json:"sample"`
	Held         int `json:"held"`
	Vehicle      int `json:"vehicle"`
	Interpolated int `json:"interp"`
	Nearest      int `json:"nearest"`
	LastKnown    int `json:"last"`
	None         int `json:"none"`
	// Ambiguous: shots whose shooter had two slots able to carry them; the nearest in time did.
	Ambiguous int `json:"ambiguous"`
	// NoTrack: shots whose slot has no published track (too short, or no slot at all).
	NoTrack int `json:"noTrack"`
}

// compter range un tir sous sa source publiee ([Shot.Pos]). Nil ne compte rien.
func (c *ShotPositionCoverage) compter(pos string) {
	if c == nil {
		return
	}
	switch pos {
	case "", SourceEchantillon:
		c.Sample++
	case SourceTenue:
		c.Held++
	case SourceInterpolee:
		c.Interpolated++
	case SourceVoisine:
		c.Nearest++
	case SourceDerniere:
		c.LastKnown++
	default:
		c.None++
	}
}

// Total rend la somme des sources : le nombre de tirs publies.
func (c ShotPositionCoverage) Total() int {
	return c.Sample + c.Held + c.Vehicle + c.Interpolated + c.Nearest + c.LastKnown + c.None
}

// instant rend la frame et le decalage en millisecondes d un instant du film sur la grille du
// document. Un tir anterieur a l origine tombe sur la frame 0 ; une grille bornee borne la frame.
func (b poseurDeTirs) instant(tUS uint64) (t, o int) {
	if tUS < b.origin || b.step == 0 {
		return 0, 0
	}
	delta := tUS - b.origin
	t, o = int(delta/b.step), int(delta%b.step/1000)
	if b.frames > 0 && t >= b.frames {
		return b.frames - 1, o
	}
	return t, o
}

// remplissage est ce que le remplissage consulte : les positions par slot, le pont slot -> joueur a
// l instant, les vies (bornees par ce que le film ecrit) et le poseur.
type remplissage struct {
	tracks map[uint32]slotTrack
	occ    occupantsDesSlots
	vies   []lifeSpan
	pose   poseurDeTirs
	// parSlot : les vies de chaque slot, triees par debut (construit a la premiere demande).
	parSlot map[uint32][]lifeSpan
}

// remplirLesTirs publie, dans `doc.Shots`, chaque orphelin que les deux portes ont laisse, et met la
// couverture a jour : chaque orphelin quitte son compteur de rejet pour `attached`.
func remplirLesTirs(ctx context.Context, doc *ReplayDocument, restants []orphanShot, r remplissage) {
	if r.pose.viseur == nil {
		r.pose.viseur = nouveauViseur(nil, nil, nil)
	}
	var cov *LayerCoverage
	if doc.Coverage != nil {
		cov = &doc.Coverage.Shots
	}
	for _, o := range restants {
		s, ambigu := r.placer(o.ev)
		doc.Shots = append(doc.Shots, s)
		if cov == nil {
			continue
		}
		vehicleShotMove(cov, o.reason, true)
		cov.Position.compter(s.Pos)
		if ambigu && cov.Position != nil {
			cov.Position.Ambiguous++
		}
	}
	trierTirs(doc.Shots)
	if cov == nil {
		return
	}
	if cov.Position != nil {
		published := publishedSlots(doc.Tracks)
		cov.Position.NoTrack = 0
		for _, s := range doc.Shots {
			if !published[s.Slot] {
				cov.Position.NoTrack++
			}
		}
	}
	if doc.Coverage.Verdict != nil {
		doc.Coverage.Verdict["shots"] = verdictOf(*cov)
	}
	if len(restants) > 0 {
		attrs := []any{"filled", len(restants), "available", cov.Available}
		if p := cov.Position; p != nil {
			attrs = append(attrs, "interp", p.Interpolated, "nearest", p.Nearest, "last", p.LastKnown,
				"none", p.None, "ambiguous", p.Ambiguous, "noTrack", p.NoTrack)
		}
		slog.InfoContext(ctx, "replay: shots placed by the fill", attrs...)
	}
}

// placer pose UN orphelin : le slot de son unite, puis les slots de son tireur a l instant, puis sa
// derniere position connue, puis rien. Le second retour dit que plusieurs slots du tireur pouvaient
// le porter.
func (r *remplissage) placer(e grammar.FireEvent) (Shot, bool) {
	t := e.TimestampUS
	if e.Unit.Present {
		if p, source, ok := r.dansUneVie(e.Unit.Slot, t); ok {
			return r.tir(e, e.Unit.Slot, p, source), false
		}
	}
	// The shooter index as the foot gate reads it ([slotFor]): -1 when the record has none, or when
	// the index is not the seat in this film (sansIndexDeTireur).
	pi := max(e.FilmIndex, -1)
	var slots []uint32
	if pi >= 0 {
		slots = r.occ.slotsDe(pi, int64(t)) //nolint:gosec // horloge du film, bien sous 2^63
	}
	type candidat struct {
		slot   uint32
		p      grammar.BipedPosition
		source string
		ecart  uint64
	}
	var cands []candidat
	for _, slot := range slots {
		if e.Unit.Present && slot == e.Unit.Slot {
			continue
		}
		if p, source, ok := r.dansUneVie(slot, t); ok {
			cands = append(cands, candidat{slot: slot, p: p, source: source, ecart: absDiffU64(p.TimestampUS, t)})
		}
	}
	if len(cands) > 0 {
		// Une position ENTRE deux echantillons de la vie bat une position voisine ; puis la plus
		// proche dans le temps ; puis le plus petit slot (slotsDe les rend tries).
		rang := func(s string) int {
			if s == SourceVoisine {
				return 1
			}
			return 0
		}
		best := slices.MinFunc(cands, func(a, b candidat) int {
			return cmp.Or(cmp.Compare(rang(a.source), rang(b.source)), cmp.Compare(a.ecart, b.ecart),
				cmp.Compare(a.slot, b.slot))
		})
		return r.tir(e, best.slot, best.p, best.source), len(cands) > 1
	}
	if pi >= 0 {
		if slot, p, ok := r.derniereConnue(pi, t); ok {
			return r.tir(e, slot, p, SourceDerniere), false
		}
	}
	slot := uint32(0)
	switch {
	case e.Unit.Present:
		slot = e.Unit.Slot
	case len(slots) > 0:
		slot = slots[0]
	}
	s := r.pose.tir(e, slot, grammar.BipedPosition{})
	s.X, s.Y, s.Pos = 0, 0, SourceAucune
	return s, false
}

// tir construit le tir publie sur `slot` a la position `p`, avec sa source.
func (r *remplissage) tir(e grammar.FireEvent, slot uint32, p grammar.BipedPosition, source string) Shot {
	s := r.pose.tir(e, slot, p)
	s.Pos = sourcePubliee(source)
	return s
}

// viesDe rend les vies du slot, triees par debut. Sans vie connue (aucune vie au registre pour ce
// slot), la piste entiere est une seule vie, qu aucune mort ne ferme.
func (r *remplissage) viesDe(slot uint32) []lifeSpan {
	if r.parSlot == nil {
		r.parSlot = map[uint32][]lifeSpan{}
		for _, l := range r.vies {
			r.parSlot[l.slot] = append(r.parSlot[l.slot], l)
		}
		for s, ls := range r.parSlot {
			slices.SortStableFunc(ls, func(a, b lifeSpan) int { return cmp.Compare(a.from, b.from) })
			r.parSlot[s] = ls
		}
	}
	if ls := r.parSlot[slot]; len(ls) > 0 {
		return ls
	}
	tr := r.tracks[slot]
	if len(tr.pts) == 0 {
		return nil
	}
	return []lifeSpan{{slot: slot, from: int64(tr.pts[0].TimestampUS), //nolint:gosec // horloge du film
		to: int64(tr.pts[len(tr.pts)-1].TimestampUS)}} //nolint:gosec // horloge du film
}

// dansUneVie pose l instant `tUS` sur les echantillons du slot, sans jamais franchir une mort ni une
// reapparition : entre les deux echantillons de la vie qui couvre l instant, sinon sur l echantillon
// voisin de la vie que l instant prolonge.
func (r *remplissage) dansUneVie(slot uint32, tUS uint64) (grammar.BipedPosition, string, bool) {
	tr := r.tracks[slot]
	if len(tr.pts) == 0 {
		return grammar.BipedPosition{}, "", false
	}
	t := int64(tUS) //nolint:gosec // horloge du film
	vies := r.viesDe(slot)
	var avant, apres *lifeSpan
	for i := range vies {
		l := &vies[i]
		switch {
		case l.from <= t && t <= l.to:
			return entreLesEchantillons(tr, *l, tUS)
		case l.to < t:
			avant = l
		case l.from > t && apres == nil:
			apres = l
		}
	}
	// L instant est hors de toute vie du slot. La vie d avant le porte si elle ne finit pas sur une
	// mort (le corps est encore la, immobile) ; la vie d apres le porte si celle d avant est morte ou
	// absente (le joueur est reapparu et a tire avant de bouger). Entre deux vies vivantes (un slot
	// recycle), la plus proche dans le temps.
	switch {
	case avant != nil && avant.cause != CauseVieMort && (apres == nil || t-avant.to <= apres.from-t):
		return echantillonA(tr, uint64(avant.to)) //nolint:gosec // horloge du film
	case apres != nil:
		return echantillonA(tr, uint64(apres.from)) //nolint:gosec // horloge du film
	}
	return grammar.BipedPosition{}, "", false
}

// entreLesEchantillons interpole, dans la vie `l`, entre les deux echantillons du slot qui encadrent
// `tUS` : tenue quand ils sont egaux, interpolee sinon. Un echantillon sans coordonnees monde ne
// compte pas.
func entreLesEchantillons(tr slotTrack, l lifeSpan, tUS uint64) (grammar.BipedPosition, string, bool) {
	i := sort.Search(len(tr.pts), func(i int) bool { return tr.pts[i].TimestampUS >= tUS })
	var a, b *grammar.BipedPosition
	for j := i - 1; j >= 0 && int64(tr.pts[j].TimestampUS) >= l.from; j-- { //nolint:gosec // horloge du film
		if tr.pts[j].HasWorld {
			a = &tr.pts[j]
			break
		}
	}
	for j := i; j < len(tr.pts) && int64(tr.pts[j].TimestampUS) <= l.to; j++ { //nolint:gosec // horloge du film
		if tr.pts[j].HasWorld {
			b = &tr.pts[j]
			break
		}
	}
	switch {
	case a == nil && b == nil:
		return grammar.BipedPosition{}, "", false
	case a == nil:
		return *b, SourceVoisine, true
	case b == nil:
		return *a, SourceVoisine, true
	case a.Q == b.Q || a.TimestampUS == b.TimestampUS:
		return *a, SourceTenue, true
	}
	f := float32(float64(tUS-a.TimestampUS) / float64(b.TimestampUS-a.TimestampUS))
	p := *a
	p.TimestampUS = tUS
	p.X, p.Y, p.Z = a.X+(b.X-a.X)*f, a.Y+(b.Y-a.Y)*f, a.Z+(b.Z-a.Z)*f
	return p, SourceInterpolee, true
}

// echantillonA rend l echantillon du slot a l instant `tUS` (la borne d une vie), le plus proche qui
// porte des coordonnees monde.
func echantillonA(tr slotTrack, tUS uint64) (grammar.BipedPosition, string, bool) {
	p, _ := tr.at(tUS)
	if !p.HasWorld {
		return grammar.BipedPosition{}, "", false
	}
	return p, SourceVoisine, true
}

// derniereConnue rend la derniere position connue du joueur `pi` au plus tard a `tUS`, sur n importe
// laquelle de ses vies ; a defaut sa premiere apres. Le joueur d une vie est celui qui tient son slot
// a son debut.
func (r *remplissage) derniereConnue(pi int, tUS uint64) (uint32, grammar.BipedPosition, bool) {
	t := int64(tUS) //nolint:gosec // horloge du film
	var avant, apres *lifeSpan
	slots := make([]uint32, 0, len(r.tracks))
	for s := range r.tracks {
		slots = append(slots, s)
	}
	slices.Sort(slots) // l ordre des maps ne decide rien
	for _, s := range slots {
		vies := r.viesDe(s)
		for i := range vies {
			l := &vies[i]
			if idx, ok := r.occ.indexA(s, l.from); !ok || idx != pi {
				continue
			}
			if l.to <= t && (avant == nil || l.to > avant.to) {
				avant = l
			}
			if l.from > t && (apres == nil || l.from < apres.from) {
				apres = l
			}
		}
	}
	for _, l := range []*lifeSpan{avant, apres} {
		if l == nil {
			continue
		}
		borne := l.to
		if l == apres {
			borne = l.from
		}
		if p, _, ok := echantillonA(r.tracks[l.slot], uint64(borne)); ok { //nolint:gosec // horloge du film
			return l.slot, p, true
		}
	}
	return 0, grammar.BipedPosition{}, false
}
