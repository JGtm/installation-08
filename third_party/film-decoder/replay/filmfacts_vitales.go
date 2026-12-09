package replay

// filmfacts_vitales.go — LOCAL-CHANGE (infinite-theater-3d, facts schema 28, widened at 29): what biped
// records without position carry besides their bare aim (`grammar.ScanBipedVitalsOnly`: i4/i5, i1,
// i2, i3, i21's tail), in the complement of section 1, after the object pushes. Each field is written
// the way a position writes it (filmfacts_codec.go, filmfacts_directions.go, filmfacts_complet.go).

import "github.com/JGtm/halo-infinite-film-decoder/internal/grammar"

func encodeVitalesSansPosition(w *gwriter, vs []grammar.BipedVital) {
	w.u(uint64(len(vs)))
	var last uint64
	for i := range vs {
		v := &vs[i]
		w.u(v.TimestampUS - last)
		last = v.TimestampUS
		w.u(uint64(v.Slot))
		var fl byte
		if v.HasBody {
			fl |= gpHasBody
		}
		if v.HasShield {
			fl |= gpHasShield
		}
		if v.HasYaw {
			fl |= gpHasYaw
		}
		w.byte8(fl)
		w.u(v.MaskBits) // the record's components, announced even when a gate leaves no value
		if v.HasYaw {
			w.u(uint64(v.YawRaw))
			w.u(uint64(v.PitchRaw))
		}
		encodeDirectionsDePosition(w, v.Dirs())
		encodeDirsCompletes(w, v.Dirs())
		if v.HasBody {
			w.f32(v.Body.Health)
		}
		if v.HasShield {
			w.f32(v.Shield.Shield)
			w.byte8(v.Shield.Q)
		}
		encodeVitalitesCompletes(w, v.Vitals())
	}
}

// decodeVitalesSansPosition reads what [encodeVitalesSansPosition] writes; an empty list reads nil.
func decodeVitalesSansPosition(r *greader) []grammar.BipedVital {
	n := r.compte(3)
	out := make([]grammar.BipedVital, 0, n)
	var last uint64
	for k := 0; k < n && r.err == nil; k++ {
		last += r.u()
		v := grammar.BipedVital{TimestampUS: last, Slot: uint32(r.u())}
		fl := r.byte8()
		v.MaskBits = r.u()
		if fl&gpHasYaw != 0 {
			v.HasYaw = true
			v.YawRaw, v.PitchRaw = uint32(r.u()), uint32(r.u())
		}
		decodeDirectionsDePosition(r, v.Dirs())
		decodeDirsCompletes(r, v.Dirs())
		if fl&gpHasBody != 0 {
			v.HasBody = true
			v.Body.Health = r.f32()
		}
		if fl&gpHasShield != 0 {
			v.HasShield = true
			v.Shield.Shield = r.f32()
			v.Shield.Q = r.byte8()
		}
		decodeVitalitesCompletes(r, v.Vitals())
		out = append(out, v)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
