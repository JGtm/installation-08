package grammar

// vitales_sans_position.go — LOCAL-CHANGE (infinite-theater-3d, grammar-2026-12-05.3): the vitality
// (i4 body, i5 shield) of biped delta records that carry NO position.
//
// The game sends i0 only when the biped moved by more than 1e-4 on some axis (gather 0x142f0b490,
// gate 0x142f0b767..7a7), and skips the whole block while the biped has a parent (+0x18 != -1 at
// 0x142f0b6dc). A player standing still therefore keeps replicating his aim (i21) and his shield
// (i5, also sent on change) in records without i0. CONFIRMED (Library film-format research, libtool
// filmrecords): eb7f2f94 slot 512 has 248 such records in a 4.9 s hole, 13 of them carrying the i5
// steps q 58 to q 64 that finish a recharge; the recharging flag clears at 670309.3 ms.
// `noterLaVisee` read these records for their aim and dropped the i5.

import (
	"cmp"
	"math/bits"
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// BipedVital is what a biped delta record without position carries besides its bare aim (the aim
// stream, [ScanBipedAimOnly], keeps yaw and pitch): its vitality (i4/i5), and since
// grammar-2026-12-05.4 its velocity (i1), forward and roll (i2), angular velocity (i3) and i21's tail
// (flags, second vector; yaw and pitch repeated). Same slot, same instant convention as BipedPosition,
// and the same accessors (`ShieldAt`, `HealthAt`).
type BipedVital struct {
	Slot        uint32
	TimestampUS uint64
	componentVitals
	componentDirs
}

// ComponentDirs / ComponentVitals name the two embedded groups for the facts codec, which writes
// every field of both for positions and for these records alike (facts schema 29).
type (
	ComponentDirs   = componentDirs
	ComponentVitals = componentVitals
)

// Dirs / Vitals: the record's two groups, to read and write in place.
func (v *BipedVital) Dirs() *ComponentDirs        { return &v.componentDirs }
func (v *BipedVital) Vitals() *ComponentVitals    { return &v.componentVitals }
func (p *BipedPosition) Dirs() *ComponentDirs     { return &p.componentDirs }
func (p *BipedPosition) Vitals() *ComponentVitals { return &p.componentVitals }

// Porte dit si le record porte autre chose que la visee nue (cap et elevation) : ce que l aim
// stream ne garde pas.
func (v BipedVital) Porte() bool {
	return v.HasBody || v.HasShield || v.HasVel || v.HasVelExact || v.HasAim || v.HasRoll || v.HasAngVel ||
		v.HasAimB || v.AimFlag1 || v.AimFlag2 || (v.HasYaw && !v.AimFlag0) ||
		v.MaskBits&(1<<1|1<<2|1<<3|1<<4|1<<5) != 0 // announced with no value (a gate set: e.g. i1 at rest)
}

// compterLesComposants counts the components of a delta record the walk read ([lecturesBipedes]).
func (c *canalDesLecturesBipedes) compterLesComposants(m uint64) {
	t := &c.lu.composantsSansI0
	if m&1 != 0 {
		t = &c.lu.composantsAvecI0
	}
	for ; m != 0; m &= m - 1 {
		t[bits.TrailingZeros64(m)]++
	}
}

// HealthAt / ShieldAt: as BipedPosition's.
func (v BipedVital) HealthAt() (float32, bool) {
	if !v.HasBody {
		return 0, false
	}
	return HealthFraction(v.Body.Health), true
}

// ShieldAt: the shield fraction [0, 1] of this record, and its validity.
func (v BipedVital) ShieldAt() (float32, bool) {
	if !v.HasShield {
		return 0, false
	}
	return ShieldFraction(v.Shield.Shield), true
}

// NewBipedVital builds a record for tests and the facts codec (the vitality fields are unexported).
func NewBipedVital(slot uint32, tsUS uint64, hasBody bool, body BodyVitality, hasShield bool, shield ShieldVitality) BipedVital {
	return BipedVital{Slot: slot, TimestampUS: tsUS,
		componentVitals: componentVitals{HasBody: hasBody, Body: body, HasShield: hasShield, Shield: shield}}
}

// vitaleLue is a BipedVital and the generation of its handle, judged at the walk's close.
type vitaleLue struct {
	BipedVital
	gen uint8
}

// composantsSansPosition : i1, i2, i3, i4, i5 et i21, les composants que [noterLaVitalite] lit.
const composantsSansPosition = 1<<1 | 1<<2 | 1<<3 | 1<<4 | 1<<5 | 1<<indexDeLaVisee

// noterLaVitalite keeps what record `r` carries besides its position when the walk read it without
// one: its mask does not announce i0 and announces one of i1, i2, i3, i4, i5 or i21. The walk proved
// the record's frame, so each component's start bit is its own (`r.Trace.Comps`): each is read where
// it starts, whatever precedes it; a component the walk did not port stops the read there (its start
// bit and every later one are unproven). Kept when it carries more than the bare aim ([BipedVital.Porte]).
func (c *canalDesLecturesBipedes) noterLaVitalite(p *lecture.Paquet, r *FrameRecord, vie types.LifeKey) {
	m := r.Trace.Mask
	if m&1 != 0 || m&composantsSansPosition == 0 || !c.bande.Has(r.Slot) {
		return
	}
	var v BipedVital
	total := len(p.Payload) * 8
	br := LecteurSur(p.Payload)
	for _, comp := range r.Trace.Comps {
		if comp.Index > indexDeLaVisee || !comp.Ported {
			break
		}
		at := comp.StartBit
		switch comp.Index {
		case 1:
			_, _ = readVelocityComponent(p.Payload, at, total, &v.componentDirs)
		case 2:
			_, _ = readForwardComponent(p.Payload, at, total, &v.componentDirs)
		case 3:
			_, _ = readAngularVelocityComponent(p.Payload, at, total, &v.componentDirs)
		case 4:
			_, _ = readBodyVitalityComponent(br, at, total, &v.componentVitals)
		case 5:
			_, _ = readShieldVitalityComponent(br, at, total, &v.componentVitals)
		case indexDeLaVisee:
			readAimingVectorComponent(p.Payload, at, total, &v.componentDirs)
		}
	}
	v.MaskBits = m
	if !v.Porte() {
		return
	}
	v.Slot, v.TimestampUS = r.Slot, p.TS
	c.lu.vitales = append(c.lu.vitales, vitaleLue{BipedVital: v, gen: uint8(vie.Gen)}) //nolint:gosec // generation sur 2 bits
}

// vitalesDesCorpsVivants keeps, in order, the records of `v` whose body is alive at its packet's
// instant under `gens` (the aim's guard, [viseesDesCorpsVivants]).
func vitalesDesCorpsVivants(v []vitaleLue, gens *GenerationsVivantes) []vitaleLue {
	out := v[:0]
	var a *GenerationsVivantes
	var instant uint64
	for i := range v {
		if a == nil || v[i].TimestampUS != instant {
			a, instant = gens.A(v[i].TimestampUS), v[i].TimestampUS
		}
		if a.Accepte(types.LifeKey{Slot: v[i].Slot, Gen: uint32(v[i].gen)}) {
			out = append(out, v[i])
		}
	}
	return out
}

// ScanBipedVitalsOnly returns, by instant, the vitality of the biped records without position: those
// the frame walk read, then those the bit scan finds behind it (frames the walk did not prove) when
// the record passes the aim check, the same gate as their aim ([ScanBipedAimOnly]; grammar-2026-12-05.4).
// A record without i21 behind the walk stays unread: nothing bounds its false positives (the
// unconditional relaxation was refuted, equipment_recovery.go, R2 section 5). Empty when the walk did
// not run (a film without biped band).
func ScanBipedVitalsOnly(fc *FilmContext) []BipedVital {
	lu, err := fc.lecturesBipedes()
	if err != nil {
		return nil
	}
	var out []BipedVital
	for i := range lu.vitales {
		out = append(out, lu.vitales[i].BipedVital)
	}
	derriere, _ := viseesDerriereLaMarche(fc, lu.trames, finSelonLesTrames(lu.trames), nil)
	for _, a := range derriere {
		if v := (BipedVital{Slot: a.Slot, TimestampUS: a.TimestampUS, componentVitals: a.vit,
			componentDirs: a.dirs}); v.Porte() {
			out = append(out, v)
		}
	}
	slices.SortStableFunc(out, func(a, b BipedVital) int { return cmp.Compare(a.TimestampUS, b.TimestampUS) })
	return out
}
