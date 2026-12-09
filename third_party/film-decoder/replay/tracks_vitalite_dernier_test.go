package replay

// tracks_vitalite_dernier_test.go — LOCAL-CHANGE (infinite-theater-3d, schema 147): a point's shield
// and health come from the frame's LAST vitality record, its position from the first.

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/facts/fallback"
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// TestVitaliteDuDernierRecordDeLaFrame: a recharge whose closing q 64 record is the frame's second
// record publishes 1.0 on that frame, not the first record's q 63 (0.984).
func TestVitaliteDuDernierRecordDeLaFrame(t *testing.T) {
	const origin, step = 1_000_000, 33_333
	rec := func(t uint64, x float32) grammar.BipedPosition {
		return grammar.BipedPosition{Slot: 512, TimestampUS: t, X: x, Y: 1, Z: 0, HasWorld: true}
	}
	// Frame 0: q 63 then q 64 (the recharge ends on the frame's second record).
	a := rec(origin, 1)
	a.HasShield, a.Shield = true, grammar.ShieldVitality{Q: 63, Shield: 63.0 / 64}
	b := rec(origin+16_667, 2)
	b.HasShield, b.Shield = true, grammar.ShieldVitality{Q: 64, Shield: 1}
	b.HasBody, b.Body = true, grammar.BodyVitality{Health: 0.5}
	// Frame 1: the first record carries the shield, the second carries none and must not erase it.
	c := rec(origin+step, 3)
	c.HasShield, c.Shield = true, grammar.ShieldVitality{Q: 32, Shield: 0.5}
	d := rec(origin+step+16_667, 4)
	tracks, _ := decimateTracks([]grammar.BipedPosition{a, b, c, d}, decoupeDesTraces{
		origin: origin, step: step, minPoints: 1,
		vies: []lifeSpan{{slot: 512, from: origin, to: origin + 10*step, xuid: 1}},
		fb:   fallback.NouveauCompteur(),
	})
	if len(tracks) != 1 || len(tracks[0].Points) != 2 {
		t.Fatalf("got %d tracks, want 1 track of 2 points", len(tracks))
	}
	p0, p1 := tracks[0].Points[0], tracks[0].Points[1]
	if p0.Sh == nil || *p0.Sh != 1 {
		t.Errorf("frame 0 shield %v, want 1 (the frame's last record, q 64)", p0.Sh)
	}
	if p0.Hp == nil || *p0.Hp != 0.5 {
		t.Errorf("frame 0 health %v, want 0.5 from the frame's second record", p0.Hp)
	}
	if p0.X != 1 {
		t.Errorf("frame 0 x %v, want 1: the position stays the frame's first record", p0.X)
	}
	if p1.Sh == nil || *p1.Sh != 0.5 || p1.X != 3 {
		t.Errorf("frame 1 shield %v x %v, want 0.5 and 3: a record without vitality keeps the earlier value", p1.Sh, p1.X)
	}
}
