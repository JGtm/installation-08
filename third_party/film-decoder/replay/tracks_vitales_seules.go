package replay

// tracks_vitales_seules.go — LOCAL-CHANGE (infinite-theater-3d, schema 147): the vitality of biped
// records WITHOUT position (`grammar.ScanBipedVitalsOnly`) merged into the published points.
//
// The game sends a biped's position (i0) only when it moved by more than 1e-4 on some axis, and not
// at all while the biped has a parent (CONFIRMED, Library film-format research: gather 0x142f0b490,
// gate 0x142f0b767..7a7, parent test +0x18 != -1 at 0x142f0b6dc). A player standing still keeps
// sending his shield (i5, also on change) in records without i0: on eb7f2f94 slot 512 the 4.9 s hole
// holds the 13 records that finish a recharge (q 58 to q 64). Each such record lands on its frame:
//
//   - a frame that already has a point takes it when it is later than the point's vitality (the
//     frame's last i5 wins, as `vitaliteDuDernierRecord`);
//   - a frame without a point gets a HELD point, the life's last position, when the biped did not
//     move: its next position equals its last one (within heldPositionTolerance) or the life has no
//     later position. A biped whose next position differs moved without sending i0, which the game
//     does only for a parented biped (a vehicle seat): no position is invented there, and the record
//     is logged as unplaced. INFERRED: the tolerance, and that a moved biped across such a hole was
//     parented.
//
// The life is never ended by a position gap: lives come from the registry (lives_decoupe.go).

import (
	"cmp"
	"log/slog"
	"math"
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// heldPositionTolerance: the largest move (world units, per axis) still read as "did not move"
// across a hole. The game's own gate is 1e-4; positions are rounded to 0.01 when published.
const heldPositionTolerance = 0.01

// vitalesDUnSlot is the merge state of one slot: its position-less vitality records (by instant),
// the next one to place, and the raw position of its last position record.
type vitalesDUnSlot struct {
	recs     []grammar.BipedVital
	next     int
	derniere [3]float32
	tenuUS   uint64 // the instant of the slot's last HELD point (0: none)
}

type vitalesSeules struct {
	parSlot   map[uint32]*vitalesDUnSlot
	nonPlaces int
	// scoped is the scope level at an instant (Options.Scoped), nil when nobody asks for it.
	scoped func(slot uint32, tsUS uint64) int
	// seulementAuPleinDebit: records of a biped that moved without i0 (seated): no held point, but
	// published in the life's full-rate vitality columns.
	seulementAuPleinDebit int
}

func nouvellesVitalesSeules(vs []grammar.BipedVital, scoped func(uint32, uint64) int) *vitalesSeules {
	out := &vitalesSeules{parSlot: map[uint32]*vitalesDUnSlot{}, scoped: scoped}
	for _, v := range vs {
		if !v.HasBody && !v.HasShield {
			continue // its other components travel in the facts file only (velocity, forward, aim tail)
		}
		s := out.parSlot[v.Slot]
		if s == nil {
			s = &vitalesDUnSlot{}
			out.parSlot[v.Slot] = s
		}
		s.recs = append(s.recs, v)
	}
	for _, s := range out.parSlot {
		slices.SortStableFunc(s.recs, func(a, b grammar.BipedVital) int {
			return int(int64(a.TimestampUS) - int64(b.TimestampUS))
		})
	}
	return out
}

// avant places the slot's records before the position record `p` (p == nil: the end of the film),
// on the slot's current life `a`, then remembers p's position.
func (vs *vitalesSeules) avant(p *grammar.BipedPosition, slot uint32, a *accDeSlot, bornes []lifeSpan, origin, step uint64) {
	s := vs.parSlot[slot]
	if s == nil {
		return
	}
	immobile := p == nil || (math.Abs(float64(p.X-s.derniere[0])) <= heldPositionTolerance &&
		math.Abs(float64(p.Y-s.derniere[1])) <= heldPositionTolerance &&
		math.Abs(float64(p.Z-s.derniere[2])) <= heldPositionTolerance)
	for ; s.next < len(s.recs) && (p == nil || s.recs[s.next].TimestampUS < p.TimestampUS); s.next++ {
		v := s.recs[s.next]
		if a == nil || len(a.pts) == 0 || vieDuPoint(bornes, a.vie, v.TimestampUS) != a.vie {
			vs.nonPlaces++
			continue
		}
		// Every record of the life reaches its full-rate vitality columns, placed or not: a seated
		// biped's shield and health have no point to ride (schema 148, LOCAL-CHANGE).
		a.plein.vitales = append(a.plein.vitales, v)
		frame := int((v.TimestampUS - origin) / step)
		switch {
		case frame == a.lastFrame:
			vitaliteDuDernierRecord(&a.pts[len(a.pts)-1], v)
		case frame > a.lastFrame && immobile:
			pt := a.pts[len(a.pts)-1] // the life's last position, aim and shield, held
			pt.us, pt.T, pt.G = v.TimestampUS, frame, 0
			if vs.scoped != nil {
				pt.S = vs.scoped(slot, v.TimestampUS) // not held: a player standing still scopes in and out
			}
			vitaliteDuDernierRecord(&pt, v)
			a.pts = append(a.pts, pt)
			a.lastFrame, s.tenuUS = frame, v.TimestampUS
		default:
			vs.seulementAuPleinDebit++ // moved without i0 (parented): in the columns, on no point
			continue
		}
		a.lastUS = v.TimestampUS
	}
	if p != nil {
		s.derniere = [3]float32{p.X, p.Y, p.Z}
	}
}

// remplacerLeTenu: when position record `p` falls on the frame of a held point, the frame takes p's
// position and aim (the real record), and p's vitality when it has one (p is the later record).
func (vs *vitalesSeules) remplacerLeTenu(slot uint32, a *accDeSlot, compose func() Point) bool {
	s := vs.parSlot[slot]
	if s == nil || s.tenuUS == 0 || a.pts[len(a.pts)-1].us != s.tenuUS {
		return false
	}
	s.tenuUS = 0
	tenu, nouveau := &a.pts[len(a.pts)-1], compose()
	if nouveau.Sh == nil {
		nouveau.Sh = tenu.Sh
	}
	if nouveau.Hp == nil {
		nouveau.Hp = tenu.Hp
	}
	*tenu = nouveau
	return true
}

// aLaFin places what remains after each slot's last position, and logs what found no point.
func (vs *vitalesSeules) aLaFin(accs map[uint32]*accDeSlot, bornes map[uint32][]lifeSpan, origin, step uint64) {
	for slot := range vs.parSlot {
		vs.avant(nil, slot, accs[slot], bornes[slot], origin, step)
	}
	if vs.nonPlaces > 0 || vs.seulementAuPleinDebit > 0 {
		slog.Info("replay: position-less vitality records", "noLife", vs.nonPlaces,
			"fullRateOnly", vs.seulementAuPleinDebit)
	}
}

// ecrireLesVitalites writes the life's vitality records into the full-rate columns (FullRateTrack's
// vitT, sq, rc, dl, hp), sorted by instant: position records and position-less ones arrive in two
// passes. LOCAL-CHANGE (infinite-theater-3d, schema 148).
func ecrireLesVitalites(out *FullRateTrack, vs []grammar.BipedVital, origine uint64) {
	if len(vs) == 0 {
		return
	}
	slices.SortStableFunc(vs, func(a, b grammar.BipedVital) int { return cmp.Compare(a.TimestampUS, b.TimestampUS) })
	var dernier int64
	for _, v := range vs {
		t := int64((v.TimestampUS - origine) / fullRateTimeUnitUS)
		out.VitT = append(out.VitT, t-dernier)
		dernier = t
		sq, rc, dl, hp := int32(-1), int32(-1), int32(-1), int32(-1)
		if v.HasShield {
			sq, dl = int32(v.Shield.Q), int32(v.Shield.Block64)
			if rc = 0; v.Shield.F66 {
				rc = 1
			}
		}
		if h, ok := v.HealthAt(); ok {
			hp = int32(math.Round(float64(h) * 1000))
		}
		out.SQ, out.RC, out.DL, out.HP = append(out.SQ, sq), append(out.RC, rc), append(out.DL, dl), append(out.HP, hp)
	}
}
