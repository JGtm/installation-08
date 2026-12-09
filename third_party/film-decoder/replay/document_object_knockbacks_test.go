package replay

// document_object_knockbacks_test.go — LOCAL-CHANGE (infinite-theater-3d, schema 146): the pushes of
// objects that are not players are published, counted, and carried by the facts file.

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// TestObjectKnockbacksArePublished: every object push after the origin is published with its
// object handle, author (when its track is published) and effect word; one before the origin is
// counted, never silently dropped.
func TestObjectKnockbacksArePublished(t *testing.T) {
	const origin, step = 1_000_000, 100_000
	tracks := []Track{{Slot: 513}}
	evts := []grammar.ObjectKnockback{
		{TimestampUS: 500_000, Object: types.LifeKey{Slot: 900, Gen: 1}},
		{TimestampUS: 2_000_000, Object: types.LifeKey{Slot: 900, Gen: 1}, Author: types.LifeKey{Slot: 513}, HasAuthor: true,
			Effect: 0x928b27b8, HasEffect: true},
		{TimestampUS: 3_000_000, Object: types.LifeKey{Slot: 901}, Author: types.LifeKey{Slot: 777}, HasAuthor: true},
	}
	var cov KnockbackCoverage
	out := buildObjectKnockbacks(evts, tracks, origin, step, &cov)
	if cov.Objects != 2 || cov.ObjectsBeforeOrigin != 1 {
		t.Fatalf("coverage %+v", cov)
	}
	if len(out) != 2 || out[0].T != 10 || out[0].Object != 900 || out[0].Gen != 1 || out[0].By == nil || *out[0].By != 513 ||
		out[0].Effect != "928b27b8" || out[1].By != nil || out[1].Effect != "" {
		t.Errorf("published %+v", out)
	}
}

// TestObjectKnockbacksFactsRoundTrip: the facts file carries the object pushes as written.
func TestObjectKnockbacksFactsRoundTrip(t *testing.T) {
	in := []grammar.ObjectKnockback{
		{TimestampUS: 2_000_000, Object: types.LifeKey{Slot: 900, Gen: 1}, Author: types.LifeKey{Slot: 513, Gen: 2}, HasAuthor: true,
			Effect: 0x928b27b8, HasEffect: true},
		{TimestampUS: 3_500_000, Object: types.LifeKey{Slot: 901}},
	}
	w := &gwriter{}
	encodePousseesDObjets(w, in)
	r := &greader{b: w.b}
	got := decodePousseesDObjets(r)
	if r.err != nil || !reflect.DeepEqual(in, got) {
		t.Fatalf("round trip: err %v, got %+v", r.err, got)
	}
	w = &gwriter{}
	encodePousseesDObjets(w, nil)
	if got := decodePousseesDObjets(&greader{b: w.b}); got != nil {
		t.Errorf("empty list reads %+v, want nil", got)
	}
}
