package replay

// tracks_vitales_seules_test.go — LOCAL-CHANGE (infinite-theater-3d, schema 147): the shield of
// records without position reaches the published points.

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/facts/fallback"
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

func vitale(ts uint64, q uint8) grammar.BipedVital {
	return grammar.NewBipedVital(512, ts, false, grammar.BodyVitality{}, true,
		grammar.ShieldVitality{Q: q, Shield: float32(q) / 64})
}

func decimerAvecVitales(pos []grammar.BipedPosition, vs []grammar.BipedVital) []Track {
	const origin, step = 1_000_000, 33_333
	tracks, _ := decimateTracks(pos, decoupeDesTraces{
		origin: origin, step: step, minPoints: 1, vitales: vs,
		vies: []lifeSpan{{slot: 512, from: origin, to: origin + 100*step, xuid: 1}},
		fb:   fallback.NouveauCompteur(),
	})
	return tracks
}

// TestVitalesSansPositionTenuesEntreDeuxPositions: eb7f2f94's shape. A player standing still stops
// sending i0; the i5 records that finish his recharge arrive without position between two position
// records at the same place. Each lands on a held point at its frame, the frame's last i5 wins, and
// the position record that resumes on a held point's frame takes that frame's position.
func TestVitalesSansPositionTenuesEntreDeuxPositions(t *testing.T) {
	const origin, step = 1_000_000, 33_333
	a := grammar.BipedPosition{Slot: 512, TimestampUS: origin, X: 5, Y: 6, Z: 7, HasWorld: true}
	a.HasShield, a.Shield = true, grammar.ShieldVitality{Q: 57, Shield: 57.0 / 64}
	b := grammar.BipedPosition{Slot: 512, TimestampUS: origin + 10*step + 20_000, X: 5, Y: 6, Z: 7, HasWorld: true}
	vs := []grammar.BipedVital{
		vitale(origin+3*step, 60),
		vitale(origin+6*step, 63), vitale(origin+6*step+16_667, 64), // two in frame 6: the last wins
		vitale(origin+10*step, 64), // frame 10, before b in the same frame
	}
	tracks := decimerAvecVitales([]grammar.BipedPosition{a, b}, vs)
	if len(tracks) != 1 {
		t.Fatalf("%d tracks, want 1", len(tracks))
	}
	pts := tracks[0].Points
	var frames []int
	for _, p := range pts {
		frames = append(frames, p.T)
	}
	if !reflect.DeepEqual(frames, []int{0, 3, 6, 10}) {
		t.Fatalf("frames %v, want [0 3 6 10]: one held point per position-less frame", frames)
	}
	if *pts[1].Sh != 0.938 || *pts[2].Sh != 1 || pts[2].X != 5 || pts[2].Z != 7 {
		t.Errorf("held points %+v %+v: want q 60 then 1.0 at the held position", pts[1], pts[2])
	}
	if pts[3].us != b.TimestampUS || pts[3].Sh == nil || *pts[3].Sh != 1 {
		t.Errorf("frame 10 %+v: want b's record with the held point's shield 1.0", pts[3])
	}
}

// TestAHeldPointReadsTheScopeAtItsOwnInstant: a player who stands still leaves the scope, and scopes in
// again, between two position records; the points held in between say so.
func TestAHeldPointReadsTheScopeAtItsOwnInstant(t *testing.T) {
	const origin, step = 1_000_000, 33_333
	at := func(frame uint64) grammar.BipedPosition {
		return grammar.BipedPosition{Slot: 512, TimestampUS: origin + frame*step, X: 5, Y: 6, Z: 7, HasWorld: true}
	}
	tracks, _ := decimateTracks([]grammar.BipedPosition{at(0), at(10)}, decoupeDesTraces{
		origin: origin, step: step, minPoints: 1,
		vitales: []grammar.BipedVital{vitale(origin+2*step, 60), vitale(origin+5*step, 62), vitale(origin+8*step, 64)},
		vies:    []lifeSpan{{slot: 512, from: origin, to: origin + 100*step, xuid: 1}},
		fb:      fallback.NouveauCompteur(),
		scoped: func(_ uint32, ts uint64) int { // out from frame 4 to frame 7
			if ts >= origin+4*step && ts < origin+7*step {
				return 0
			}
			return 1
		},
	})
	var got []int
	for _, p := range tracks[0].Points {
		got = append(got, p.S)
	}
	if want := []int{1, 1, 0, 1, 1}; !reflect.DeepEqual(got, want) { // frames 0, 2, 5, 8, 10
		t.Errorf("scope levels %v, want %v", got, want)
	}
}

// TestVitalesSansPositionNInventePasDePositionSiLeBipedeABouge: a biped whose next position differs
// moved without sending i0 (a parented biped): no point is invented in the hole.
func TestVitalesSansPositionNInventePasDePositionSiLeBipedeABouge(t *testing.T) {
	const origin, step = 1_000_000, 33_333
	a := grammar.BipedPosition{Slot: 512, TimestampUS: origin, X: 5, Y: 6, Z: 7, HasWorld: true}
	b := grammar.BipedPosition{Slot: 512, TimestampUS: origin + 10*step, X: 50, Y: 6, Z: 7, HasWorld: true}
	tracks := decimerAvecVitales([]grammar.BipedPosition{a, b}, []grammar.BipedVital{vitale(origin+3*step, 60)})
	if n := len(tracks[0].Points); n != 2 {
		t.Errorf("%d points, want 2: a moved biped gets no held point", n)
	}
}

func TestVitalesSansPositionFactsRoundTrip(t *testing.T) {
	plein := grammar.NewBipedVital(514, 2_600_000, true, grammar.BodyVitality{Health: 0.25, Q: 40, F5d: true}, true,
		grammar.ShieldVitality{Shield: 0.5, Q: 32, RegenPresent: true, HasRegen1: true, Regen1: 77, Block64: 300,
			F66: true, F69: true})
	d := plein.Dirs()
	d.HasYaw, d.YawRaw, d.PitchRaw, d.HasAimB, d.YawRawB, d.PitchRawB, d.AimFlag1 = true, 1000, 1024, true, 1100, 990, true
	d.HasVel, d.VelRaw, d.VelScale, d.HasAim, d.AimRaw, d.HasRoll, d.RollRaw = true, 123, 45, true, 6789, true, 200
	d.MaskBits = 1<<1 | 1<<4 | 1<<5 | 1<<21 | 1<<25
	d.HasVelExact, d.VelExact, d.HasAngVel, d.AngVelRaw, d.AngVelScale = true, [3]uint32{1, 2, 3}, true, 999, 7
	in := []grammar.BipedVital{vitale(2_000_000, 58),
		grammar.NewBipedVital(513, 2_500_000, true, grammar.BodyVitality{Health: 0.5}, false, grammar.ShieldVitality{}),
		plein}
	w := &gwriter{}
	encodeVitalesSansPosition(w, in)
	r := &greader{b: w.b}
	if got := decodeVitalesSansPosition(r); r.err != nil || !reflect.DeepEqual(in, got) {
		t.Fatalf("round trip: err %v, got %+v", r.err, got)
	}
}
