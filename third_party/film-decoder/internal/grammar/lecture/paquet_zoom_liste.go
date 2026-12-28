package lecture

// paquet_zoom_liste.go — LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): a genre 21 `unit_zoom`
// message read by the view-A LIST reader at a position other than the head of its tick (the head is
// already published by the separate head-of-tick scan, zoom_events.go `canalDeLaLunette`).

// MessageDeZoomListe is one mid-tick `unit_zoom`: its first reference (the unit that zooms, domain 4,
// slot = index + 512, as the head-of-tick scan reads it) and the zoom level after the change.
type MessageDeZoomListe struct {
	// Debut is the message's first bit in the payload.
	Debut uint32
	// Ref0 is the unit's index; Ref0Presente says it was read.
	Ref0         uint16
	Ref0Presente bool
	// Niveau is the R(2) payload: 0 out of the scope, 1 and above the zoom level.
	Niveau uint8
}