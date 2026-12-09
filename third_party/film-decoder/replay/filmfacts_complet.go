// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package replay

// filmfacts_complet.go — LOCAL-CHANGE (infinite-theater-3d, facts schema 29): every field a biped
// record's i1/i3 and i4/i5 readers decode, for positions and records without position alike. The
// facts file carried the shield value and quantum and the body value only; the recharging flag
// (+0x66), the recharge-delay countdown (+0x64), the regen pair, the other tail flags, the body
// quantum and flags, i1's raw R(96) path and i3's value were decoded and dropped (Jordan,
// 2026-12-05: "we literally cannot lose any of that information").

import "github.com/JGtm/halo-infinite-film-decoder/internal/grammar"

// The flags of the extra directions byte.
const (
	gxVelExact byte = 1 << 0
	gxAngVel   byte = 1 << 1
)

// The flags of the shield tail byte, and of the body tail byte.
const (
	gsRegenPresent byte = 1 << 0
	gsHasRegen0    byte = 1 << 1
	gsHasRegen1    byte = 1 << 2
	gsF66          byte = 1 << 3
	gsF67          byte = 1 << 4
	gsF68          byte = 1 << 5
	gsF69          byte = 1 << 6

	gbF5c byte = 1 << 0
	gbF5d byte = 1 << 1
	gbF5e byte = 1 << 2
)

func drapeaux(w *gwriter, bits ...bool) {
	var b byte
	for i, on := range bits {
		if on {
			b |= 1 << uint(i)
		}
	}
	w.byte8(b)
}

// encodeDirsCompletes writes i1's raw path and i3 (the rest of ComponentDirs goes through
// encodeDirectionsDePosition).
func encodeDirsCompletes(w *gwriter, d *grammar.ComponentDirs) {
	drapeaux(w, d.HasVelExact, d.HasAngVel)
	if d.HasVelExact {
		for _, x := range d.VelExact {
			w.u(uint64(x))
		}
	}
	if d.HasAngVel {
		w.u(uint64(d.AngVelRaw))
		w.u(uint64(d.AngVelScale))
	}
}

func decodeDirsCompletes(r *greader, d *grammar.ComponentDirs) {
	fx := r.byte8()
	if d.HasVelExact = fx&gxVelExact != 0; d.HasVelExact {
		for k := range d.VelExact {
			d.VelExact[k] = uint32(r.u())
		}
	}
	if d.HasAngVel = fx&gxAngVel != 0; d.HasAngVel {
		d.AngVelRaw, d.AngVelScale = uint32(r.u()), uint32(r.u())
	}
}

// encodeVitalitesCompletes writes, after the body value and the shield value and quantum the caller
// already wrote, the rest of each component that is present.
func encodeVitalitesCompletes(w *gwriter, v *grammar.ComponentVitals) {
	if v.HasBody {
		w.byte8(v.Body.Q)
		drapeaux(w, v.Body.F5c, v.Body.F5d, v.Body.F5e)
	}
	if v.HasShield {
		s := &v.Shield
		drapeaux(w, s.RegenPresent, s.HasRegen0, s.HasRegen1, s.F66, s.F67, s.F68, s.F69)
		if s.HasRegen0 {
			w.u(uint64(s.Regen0))
		}
		if s.HasRegen1 {
			w.u(uint64(s.Regen1))
		}
		w.u(uint64(s.Block64))
	}
}

func decodeVitalitesCompletes(r *greader, v *grammar.ComponentVitals) {
	if v.HasBody {
		v.Body.Q = r.byte8()
		fb := r.byte8()
		v.Body.F5c, v.Body.F5d, v.Body.F5e = fb&gbF5c != 0, fb&gbF5d != 0, fb&gbF5e != 0
	}
	if v.HasShield {
		s := &v.Shield
		fs := r.byte8()
		s.RegenPresent, s.HasRegen0, s.HasRegen1 = fs&gsRegenPresent != 0, fs&gsHasRegen0 != 0, fs&gsHasRegen1 != 0
		s.F66, s.F67, s.F68, s.F69 = fs&gsF66 != 0, fs&gsF67 != 0, fs&gsF68 != 0, fs&gsF69 != 0
		if s.HasRegen0 {
			s.Regen0 = uint16(r.u()) //nolint:gosec // R(12)
		}
		if s.HasRegen1 {
			s.Regen1 = uint16(r.u()) //nolint:gosec // R(12)
		}
		s.Block64 = uint16(r.u()) //nolint:gosec // R(16)
	}
}
