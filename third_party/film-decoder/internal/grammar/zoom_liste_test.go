package grammar

// LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): a `unit_zoom` after the head of the list is published.

import (
	"slices"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
)

// zoomDe writes a `unit_zoom` (type 21) whose first reference names the unit `idx`, at `level`; no
// reference at all when idx is negative.
func zoomDe(w *bitWriter, idx int, level uint64) {
	w.bit(1)
	w.bits(zoomEventType, 7)
	if idx < 0 {
		w.bit(0)
	} else {
		w.bit(1)
		w.bits(uint64(idx), int(refDomWidth(zoomRefDomains[0])))
		w.bits(1, 2)
	}
	w.bits(0, 2) // the two other references, absent
	w.bits(level, 2)
}

func TestEveryScopeMessageOfAListIsPublished(t *testing.T) {
	cfg, g := cadreDeCarte(), grammaireDeScript(vueAEgale, GenresVueA)
	read := func(vueA func(*bitWriter)) []ZoomEvent {
		pay, _ := paquetVueA(1, vueA, vueBFermee)
		p := &lecture.Paquet{Payload: pay, TS: 77}
		a := lireLaVueA(pay, 1, cfg.Profil, g)
		rangerLaVueA(p, &a)
		c := &canalDeLaLunette{}
		c.Tete(p)
		return c.out
	}
	got := read(func(w *bitWriter) { zoomDe(w, 3, 1); zoomDe(w, 5, 0); zoomDe(w, -1, 1); zoomDe(w, 6, 2) })
	want := []ZoomEvent{{77, 515, 1}, {77, 517, 0}, {77, 518, 2}}
	if !slices.Equal(got, want) {
		t.Errorf("a list of scope messages: %v, want %v", got, want)
	}
	got = read(func(w *bitWriter) { scriptPortantUneSignature(w); zoomDe(w, 5, 1) })
	if want = []ZoomEvent{{77, 517, 1}}; !slices.Equal(got, want) {
		t.Errorf("a scope message behind another type: %v, want %v", got, want)
	}
}
